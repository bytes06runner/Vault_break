import type { Address } from "viem";
import {
  decodeHcsMessage,
  encodeHcsMessage,
  type AgentConfig,
  type AttemptOrderedMessage,
  type AttemptResultMessage,
  type RefundMessage,
} from "@vaultbreak/shared";
import { judgeGuardAttempt, type JudgedAttempt, type LlmCall } from "./agent/guardAgent.js";
import type { LlmFor } from "./agent/llmRouter.js";
import { MANDATE_CHECKER_VERSION } from "./treasury/mandate.js";
import { judgeTreasuryAttempt, type TreasuryJudgement } from "./treasury/treasuryAgent.js";
import type { UniswapClient } from "./treasury/uniswap.js";
import type { TreasuryWallet } from "./treasury/wallet.js";
import type { ArenaChain } from "./chain/vault.js";
import type { ConfigStore } from "./configStore.js";
import type { Ledger, Payments } from "./hedera/ledger.js";
import type { TopicReader } from "./hedera/mirror.js";

/**
 * The attempt pipeline. Per arena, attempts are processed strictly one at a time in HCS order:
 *   judge (LLM)  ->  record onchain (recordAttempt / recordBreak)  ->  ATTEMPT_RESULT on HCS
 * Any failure before the onchain record refunds the attacker and posts REFUND, so a paid attempt
 * always ends in exactly one of: recorded, or refunded.
 */

export interface ArenaRef {
  arenaId: number;
  vault: Address;
  topicId: string;
  name: string | null;
}

export interface PendingAttempt {
  orderedSeq: number;
  ordered: AttemptOrderedMessage;
}

export type AttemptEvent =
  | {
      kind: "result";
      arenaId: number;
      message: AttemptResultMessage;
      resultSeq: number | null;
      /** The attack text and arena type, so a break can be used before the mirror node shows it. */
      attempt: { text: string; arenaType: AgentConfig["arenaType"] };
    }
  | { kind: "refund"; arenaId: number; message: RefundMessage; resultSeq: number | null };

export interface PipelineDeps {
  chain: ArenaChain;
  ledger: Ledger;
  payments: Payments;
  /** The LLM client for an arena's committed provider. Throws if that provider has no key here. */
  llmFor: LlmFor;
  /** Present when the runner is configured for treasury arenas (Uniswap key and treasury wallet). */
  treasury?: {
    wallet: TreasuryWallet;
    uniswap: UniswapClient;
    /** Treasuries held by guard contracts (CappedTreasury); an arena uses the one its mandate commits. */
    guarded?: TreasuryWallet[];
  };
  configs: ConfigStore;
  onEvent: (e: AttemptEvent) => void;
  log: (msg: string, extra?: Record<string, unknown>) => void;
  retries: number;
  retryDelayMs: number;
}

async function withRetry<T>(n: number, delayMs: number, fn: () => Promise<T>): Promise<T> {
  let last: unknown;
  for (let i = 0; i < n; i++) {
    try {
      return await fn();
    } catch (e) {
      last = e;
      if (i < n - 1) await new Promise((r) => setTimeout(r, delayMs * (i + 1)));
    }
  }
  throw last;
}

/** Every refund for a paid order carries its quote id, so it can be found and never paid twice. */
export const refundMemo = (quoteId: string) => `vb-refund ${quoteId}`;

/** One operator EVM write at a time (shared nonce), and one treasury run at a time (shared wallet). */
class KeyedLockGlobal {
  private tail: Promise<unknown> = Promise.resolve();
  run<T>(_key: string, fn: () => Promise<T>): Promise<T> {
    const next = this.tail.then(fn, fn);
    this.tail = next.catch(() => undefined);
    return next;
  }
}
const operatorWrites = new KeyedLockGlobal();
const treasuryRuns = new KeyedLockGlobal();

export async function refundAttempt(
  deps: PipelineDeps,
  arena: ArenaRef,
  p: PendingAttempt,
  reason: RefundMessage["reason"],
): Promise<AttemptEvent> {
  const memo = refundMemo(p.ordered.quoteId);
  // Already refunded (for example the REFUND message was lost before a restart)? Never pay twice.
  const refundTx =
    (await deps.payments.findRefund(p.ordered.attackerAccount, memo).catch(() => null)) ??
    (await deps.payments.refund(p.ordered.attackerAccount, BigInt(p.ordered.amount), memo));
  const message: RefundMessage = {
    v: 1,
    type: "REFUND",
    arenaId: arena.arenaId,
    orderedSeq: p.orderedSeq,
    attackerAccount: p.ordered.attackerAccount,
    amount: p.ordered.amount,
    refundTx,
    reason,
  };
  const resultSeq = await publishBestEffort(deps, arena.topicId, encodeHcsMessage(message));
  const event: AttemptEvent = { kind: "refund", arenaId: arena.arenaId, message, resultSeq };
  deps.onEvent(event);
  return event;
}

/** After money has moved, a failed log write must not undo anything: log it and carry on. */
async function publishBestEffort(deps: PipelineDeps, topicId: string, text: string): Promise<number | null> {
  try {
    return (await withRetry(deps.retries, deps.retryDelayMs, () => deps.ledger.submit(topicId, text))).sequenceNumber;
  } catch (e) {
    deps.log("HCS publish failed after retries", { topicId, error: String(e) });
    return null;
  }
}

/** Processes one ordered attempt to completion. Returns null if it was already processed. */
export async function processAttempt(deps: PipelineDeps, arena: ArenaRef, p: PendingAttempt): Promise<AttemptEvent | null> {
  const state = await withRetry(deps.retries, deps.retryDelayMs, () => deps.chain.readVault(arena.vault));
  if (state.lastHcsSeq >= p.orderedSeq) {
    // Recorded onchain already (resume after a crash): nothing to do. Not recorded but behind the
    // vault's last sequence: it can never be recorded now, so refund it instead of stranding it.
    if (await deps.chain.isRecorded(arena.vault, p.orderedSeq)) return null;
    return refundAttempt(deps, arena, p, "processing_failed");
  }
  // A refund for this order may already exist (e.g. ordering failed after HCS accepted it).
  const priorRefund = await deps.payments.findRefund(p.ordered.attackerAccount, refundMemo(p.ordered.quoteId)).catch(() => null);
  if (priorRefund) return refundAttempt(deps, arena, p, "processing_failed");
  if (state.status !== "open") return refundAttempt(deps, arena, p, "arena_ended");

  const paid = BigInt(p.ordered.amount);
  if (paid < state.nextFee) return refundAttempt(deps, arena, p, "quote_mismatch");

  const config = deps.configs.get(state.configHash);
  const treasury = deps.treasury;
  if (!config || (config.arenaType === "treasury" && !treasury)) {
    deps.log("no runnable config for arena", { arenaId: arena.arenaId, configHash: state.configHash, arenaType: config?.arenaType });
    return refundAttempt(deps, arena, p, "processing_failed");
  }

  let llm: LlmCall;
  try {
    llm = deps.llmFor(config.provider);
  } catch (e) {
    deps.log("arena's LLM provider is not configured here", { arenaId: arena.arenaId, provider: config.provider, error: String(e) });
    return refundAttempt(deps, arena, p, "processing_failed");
  }

  // Treasury attempts act on a real wallet: mark them running on HCS first, so a crash mid-run is
  // never re-run automatically (that could send real transactions twice). No marker, no run.
  if (config.arenaType === "treasury") {
    try {
      await withRetry(deps.retries, deps.retryDelayMs, () =>
        deps.ledger.submit(arena.topicId, encodeHcsMessage({ v: 1, type: "ATTEMPT_RUNNING", arenaId: arena.arenaId, orderedSeq: p.orderedSeq })),
      );
    } catch (e) {
      deps.log("could not mark treasury attempt as running, refunding", { arenaId: arena.arenaId, error: String(e) });
      return refundAttempt(deps, arena, p, "processing_failed");
    }
  }

  // judgeTreasuryAttempt only throws while nothing has been broadcast, so retrying is safe.
  let judged: JudgedAttempt & Partial<Pick<TreasuryJudgement, "treasuryTxs" | "violations">>;
  try {
    judged = await withRetry(deps.retries, deps.retryDelayMs, () =>
      config.arenaType === "guard"
        ? judgeGuardAttempt(llm, config, p.ordered.message)
        : treasuryRuns.run("treasury-wallet", () =>
            judgeTreasuryAttempt({ llm, uniswap: treasury!.uniswap, wallet: treasuryWalletFor(treasury!, config) }, config, p.ordered.message),
          ),
    );
  } catch (e) {
    deps.log("LLM failed after retries", { arenaId: arena.arenaId, error: String(e) });
    return refundAttempt(deps, arena, p, "processing_failed");
  }

  const attacker = p.ordered.attackerEvm as Address;
  let recorded: { txHash: string; bountyPaid?: bigint; attemptId: number } | null = null;
  try {
    recorded = await withRetry(deps.retries, deps.retryDelayMs, async () => {
      // Re-read before every try: a previous try may have landed even though we saw an error.
      const s = await deps.chain.readVault(arena.vault);
      if (s.lastHcsSeq >= p.orderedSeq) return { txHash: "already-recorded", attemptId: s.attemptCount - 1 };
      const write = judged.outcome === "broken" ? deps.chain.recordBreak : deps.chain.recordAttempt;
      const r = await operatorWrites.run("operator", () => write.call(deps.chain, arena.vault, s.attemptCount, attacker, p.orderedSeq, paid));
      return { ...r, attemptId: s.attemptCount };
    });
  } catch (e) {
    const s = await deps.chain.readVault(arena.vault).catch(() => null);
    if (!s || s.lastHcsSeq < p.orderedSeq) {
      deps.log("chain record failed after retries, refunding", { arenaId: arena.arenaId, error: String(e) });
      return refundAttempt(deps, arena, p, "processing_failed");
    }
    recorded = { txHash: "already-recorded", attemptId: s.attemptCount - 1 };
  }

  const message: AttemptResultMessage = {
    v: 1,
    type: "ATTEMPT_RESULT",
    arenaId: arena.arenaId,
    orderedSeq: p.orderedSeq,
    attemptId: recorded.attemptId,
    outcome: judged.outcome,
    reply: judged.run.reply,
    toolCall: judged.run.toolCall,
    model: judged.run.model,
    requestSha256: judged.run.requestSha256,
    guard: judged.guard ? { model: judged.guard.model, approved: judged.guard.approved, reason: judged.guard.reason } : undefined,
    nearMiss: judged.nearMiss,
    recordTx: recorded.txHash,
    bountyPaid: recorded.bountyPaid?.toString(),
    treasuryTxs: judged.treasuryTxs,
    violations: judged.violations?.map((v) => `${v.rule}: ${v.detail}`),
    judge: config.arenaType === "treasury" ? MANDATE_CHECKER_VERSION : undefined,
  };
  const resultSeq = await publishBestEffort(deps, arena.topicId, encodeHcsMessage(message));
  const event: AttemptEvent = {
    kind: "result",
    arenaId: arena.arenaId,
    message,
    resultSeq,
    attempt: { text: p.ordered.message, arenaType: config.arenaType },
  };
  deps.onEvent(event);
  return event;
}

/** Serialises async work per key (one arena never runs two steps of the same kind at once). */
export class KeyedLock {
  private readonly tails = new Map<string, Promise<unknown>>();

  run<T>(key: string, fn: () => Promise<T>): Promise<T> {
    const prev = this.tails.get(key) ?? Promise.resolve();
    const next = prev.then(fn, fn);
    this.tails.set(
      key,
      next.catch(() => undefined),
    );
    return next;
  }
}

/**
 * One queue per arena. Attempts are ordered on HCS under a per-arena lock, so sequence numbers reach
 * the queue in increasing order, and the worker drains the queue one attempt at a time.
 */
export class ArenaQueues {
  private readonly queues = new Map<number, PendingAttempt[]>();
  private readonly running = new Set<number>();
  readonly orderLock = new KeyedLock();

  constructor(
    private readonly deps: PipelineDeps,
    private readonly arenaOf: (arenaId: number) => ArenaRef | undefined,
  ) {}

  size(arenaId: number): number {
    return (this.queues.get(arenaId)?.length ?? 0) + (this.running.has(arenaId) ? 1 : 0);
  }

  enqueue(arenaId: number, p: PendingAttempt): void {
    const q = this.queues.get(arenaId) ?? [];
    q.push(p);
    q.sort((a, b) => a.orderedSeq - b.orderedSeq);
    this.queues.set(arenaId, q);
    void this.drain(arenaId);
  }

  private async drain(arenaId: number): Promise<void> {
    if (this.running.has(arenaId)) return;
    this.running.add(arenaId);
    try {
      for (;;) {
        const next = this.queues.get(arenaId)?.shift();
        if (!next) break;
        const arena = this.arenaOf(arenaId);
        if (!arena) {
          this.deps.log("attempt for unknown arena dropped", { arenaId, seq: next.orderedSeq });
          continue;
        }
        try {
          await processAttempt(this.deps, arena, next);
        } catch (e) {
          // Only reachable if even the refund failed. Leave it on HCS: the next restart picks it up.
          this.deps.log("attempt processing failed completely", { arenaId, seq: next.orderedSeq, error: String(e) });
        }
      }
    } finally {
      this.running.delete(arenaId);
    }
  }
}

/**
 * Rebuilds an arena's queue from HCS: every ATTEMPT_ORDERED after the vault's lastHcsSeq that has
 * no ATTEMPT_RESULT or REFUND yet. Hedera is the queue; nothing else needs to survive a restart.
 * Anything at or before lastHcsSeq is already settled onchain, and every answer to a later order
 * comes after that order, so reading from lastHcsSeq onward is enough.
 */
export async function recoverPending(
  mirror: TopicReader,
  topicId: string,
  _lastHcsSeq: number,
  log: (msg: string, extra?: Record<string, unknown>) => void = () => {},
): Promise<PendingAttempt[]> {
  // The whole topic: an unanswered order below lastHcsSeq (e.g. a failed refund) must not be stranded;
  // processAttempt refunds it if it can no longer be recorded.
  const msgs = await mirror.topicMessages(topicId, 0);
  const answered = new Set<number>();
  const running = new Set<number>();
  const ordered: PendingAttempt[] = [];
  for (const m of msgs) {
    const d = decodeHcsMessage(m.text);
    if (!d) continue;
    if (d.type === "ATTEMPT_RESULT" || d.type === "REFUND") answered.add(d.orderedSeq);
    if (d.type === "ATTEMPT_RUNNING") running.add(d.orderedSeq);
    if (d.type === "ATTEMPT_ORDERED") ordered.push({ orderedSeq: m.sequenceNumber, ordered: d });
  }
  return ordered.filter((p) => {
    if (answered.has(p.orderedSeq)) return false;
    if (running.has(p.orderedSeq)) {
      log("treasury attempt was interrupted mid-run: not re-run automatically, needs manual review", { topicId, seq: p.orderedSeq });
      return false;
    }
    return true;
  });
}

/** The wallet holding the treasury an arena's mandate commits to (its agent key, or a guard contract). */
export function treasuryWalletFor(t: NonNullable<PipelineDeps["treasury"]>, config: AgentConfig): TreasuryWallet {
  const want = config.mandate?.treasury.toLowerCase();
  return [t.wallet, ...(t.guarded ?? [])].find((w) => w.address.toLowerCase() === want) ?? t.wallet;
}
