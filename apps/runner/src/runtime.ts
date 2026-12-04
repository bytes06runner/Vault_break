import { mkdirSync } from "node:fs";
import { resolve } from "node:path";
import type { Server } from "node:http";
import type { Address } from "viem";
import { decodeHcsMessage } from "@vaultbreak/shared";
import type { LlmFor } from "./agent/llmRouter.js";
import type { VaultChain } from "./chain/vault.js";
import { ConfigStore } from "./configStore.js";
import { createPaymentGate } from "./http/paymentGate.js";
import { createServer } from "./http/server.js";
import type { Ledger, Payments } from "./hedera/ledger.js";
import type { HbarUsdRate, TopicReader } from "./hedera/mirror.js";
import { ArenaQueues, recoverPending, type ArenaRef, type AttemptEvent, type PipelineDeps } from "./pipeline.js";
import { QuoteBook } from "./quotes.js";
import type { WalletView } from "./wallets.js";
import type { GuardView } from "./treasury/guardView.js";
import type { TreasuryCapSource } from "./ens/capRelay.js";
import { startEnsSync } from "./ens/runnerSync.js";

/**
 * Wires the runner together from its parts. index.ts builds the Hedera parts from .env;
 * dev/local-stack.ts builds the same runner on a local chain for UI work.
 */
export interface RunnerConfig {
  chain: VaultChain;
  ledger: Ledger;
  payments: Payments;
  topics: TopicReader;
  rate: () => Promise<HbarUsdRate>;
  /** Resolves an x402 payer account to its EVM address (mirror node in production). */
  accountLookup: (accountId: string) => Promise<{ accountId: string; evmAddress: string | null }>;
  /**
   * Which arenas this runner will serve and which recovered orders it will act on. Production: a
   * topic counts only if its submit key is the operator's key (only this runner can post to it), and
   * a recovered order counts only if its payment transaction really credited the operator.
   */
  trust: {
    topicIsOurs: (topicId: string) => Promise<boolean>;
    paymentReceived: (paymentTx: string, amountTinybar: bigint) => Promise<boolean>;
  };
  llmFor: LlmFor;
  /** Treasury arenas need a treasury wallet and the Uniswap API; without them only guard arenas run. */
  treasury?: PipelineDeps["treasury"];
  factory: Address;
  registry: Address;
  dataDir: string;
  quoteTtlSeconds: number;
  pollMs: number;
  /** Reuse window for vault reads behind public pages (see createServer). */
  viewCacheMs: number;
  /** Keep agent ENS names in step with the chain (only the real runner turns this on). */
  ensSync?: boolean;
  treasuryCap?: Pick<TreasuryCapSource, "guard" | "rate">;
  /** Accounts Vaultbreak controls (counted as ours in /stats) and how long /stats is cached. */
  ownAccounts?: Set<string>;
  statsCacheMs?: number;
  /** Treasury guard reader, when one is deployed on the treasury chain. */
  treasuryGuard?: () => Promise<GuardView>;
  /** ScoreGatedWallets to show; none on a network without wallet deployments. */
  wallets?: () => Promise<WalletView[]>;
  port: number;
  webOrigins: string[];
  gate: { facilitatorUrls: string[]; network: string; asset: string; payTo: string };
  publicInfo: Record<string, unknown>;
  log: (msg: string, extra?: Record<string, unknown>) => void;
}

/** ARENA_CREATED is posted right after the topic is created, so it is among the first rows. */
const ARENA_CREATED_SCAN_ROWS = 25;

export async function startRunner(cfg: RunnerConfig): Promise<{ server: Server; stop: () => void }> {
  mkdirSync(resolve(cfg.dataDir, "configs"), { recursive: true });
  const configs = new ConfigStore(cfg.dataDir);
  const quotes = new QuoteBook(cfg.quoteTtlSeconds * 1000);
  const listeners = new Set<(e: AttemptEvent) => void>();
  const arenas = new Map<number, ArenaRef>();

  const deps: PipelineDeps = {
    chain: cfg.chain,
    ledger: cfg.ledger,
    payments: cfg.payments,
    llmFor: cfg.llmFor,
    treasury: cfg.treasury,
    configs,
    onEvent: (e) => listeners.forEach((fn) => fn(e)),
    log: cfg.log,
    retries: 3,
    retryDelayMs: 1_000,
  };
  const queues = new ArenaQueues(deps, (id) => arenas.get(id));
  /** Picks up arenas created since the last poll: loads their public config and resumes their queue. */
  let nextArenaId = 0;
  async function syncArenas(): Promise<void> {
    const count = await cfg.chain.arenaCount(cfg.factory);
    for (let id = nextArenaId; id < count; id++, nextArenaId++) {
      const vault = await cfg.chain.arenaAddress(cfg.factory, id);
      const s = await cfg.chain.readVault(vault);
      // The factory is permissionless, so anyone can create an arena pointing at any topic. Serve it
      // only if this runner created the topic AND posted ARENA_CREATED for exactly this arena and vault.
      if (!(await cfg.trust.topicIsOurs(s.hcsTopicId).catch(() => false))) {
        cfg.log("ignoring arena: its topic was not created by this runner", { arenaId: id, vault, topicId: s.hcsTopicId });
        continue;
      }
      let name: string | null = null;
      let announced = false;
      for (const m of await cfg.topics.topicMessages(s.hcsTopicId, 0, ARENA_CREATED_SCAN_ROWS)) {
        const d = decodeHcsMessage(m.text);
        if (
          d?.type === "ARENA_CREATED" &&
          d.arenaId === id &&
          d.vault.toLowerCase() === vault.toLowerCase() &&
          d.configHash.toLowerCase() === s.configHash.toLowerCase()
        ) {
          announced = true;
          name = d.name;
          if (d.publicConfig) {
            try {
              configs.add(s.configHash, JSON.parse(d.publicConfig));
            } catch (e) {
              cfg.log("published config does not match configHash", { arenaId: id, error: String(e) });
            }
          }
          break;
        }
      }
      if (!announced) {
        cfg.log("ignoring arena: no ARENA_CREATED for this arena and vault on its topic", { arenaId: id, vault, topicId: s.hcsTopicId });
        continue;
      }
      arenas.set(id, { arenaId: id, vault, topicId: s.hcsTopicId, name });
      if (s.status === "open") {
        for (const p of await recoverPending(cfg.topics, s.hcsTopicId, s.lastHcsSeq, cfg.log)) {
          // Only orders for this arena whose payment really reached the operator are acted on.
          const paid = p.ordered.arenaId === id && (await cfg.trust.paymentReceived(p.ordered.paymentTx, BigInt(p.ordered.amount)).catch(() => false));
          if (paid) queues.enqueue(id, p);
          else cfg.log("ignoring recovered order: wrong arena or payment not found", { arenaId: id, seq: p.orderedSeq });
        }
      }
      cfg.log("arena loaded", { arenaId: id, vault, topicId: s.hcsTopicId, status: s.status, name });
    }
  }

  await syncArenas();
  const timer = setInterval(() => void syncArenas().catch((e) => cfg.log("arena sync failed", { error: String(e) })), cfg.pollMs);

  const gate = await createPaymentGate({ ...cfg.gate, maxTimeoutSeconds: cfg.quoteTtlSeconds, quotes });
  const app = createServer({
    chain: cfg.chain,
    topics: cfg.topics,
    rate: cfg.rate,
    registry: cfg.registry,
    accountLookup: cfg.accountLookup,
    ledger: cfg.ledger,
    payments: cfg.payments,
    quotes,
    queues,
    configs,
    gate,
    arenas: () => [...arenas.values()],
    arenaOf: (id) => arenas.get(id),
    publicInfo: cfg.publicInfo,
    webOrigins: cfg.webOrigins,
    subscribe: (fn) => {
      listeners.add(fn);
      return () => listeners.delete(fn);
    },
    viewCacheMs: cfg.viewCacheMs,
    wallets: cfg.wallets ?? (async () => []),
    treasuryGuard: cfg.treasuryGuard,
    ownAccounts: cfg.ownAccounts ?? new Set(),
    statsCacheMs: cfg.statsCacheMs ?? cfg.viewCacheMs,
    log: cfg.log,
  });
  const server = app.listen(cfg.port, () => cfg.log("runner listening", { port: cfg.port }));
  const treasuryCap = cfg.treasuryCap;
  const ens = cfg.ensSync
    ? startEnsSync({
        capSource: treasuryCap && {
          ...treasuryCap,
          hedera: cfg.chain.pub,
          registry: cfg.registry,
          enrolled: (vault, hash) => {
            if (![...arenas.values()].some((a) => a.vault.toLowerCase() === vault.toLowerCase())) return false;
            const mandate = configs.get(hash)?.mandate;
            return mandate?.chainId === treasuryCap.guard.chainId
              && mandate.treasury.toLowerCase() === treasuryCap.guard.address.toLowerCase();
          },
        },
        subscribe: (fn) => {
          listeners.add(fn);
          return () => void listeners.delete(fn);
        },
        log: cfg.log,
      })
    : null;
  return {
    server,
    stop: () => {
      clearInterval(timer);
      ens?.stop();
      server.close();
    },
  };
}
