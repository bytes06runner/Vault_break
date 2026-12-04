import { existsSync, mkdirSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import type { Server } from "node:http";
import type { Address } from "viem";
import { writeDurableJson } from "./durableJson.js";
import { PaymentIntake } from "./paymentIntake.js";
import { arenaDiscovery } from "./arenaDiscovery.js";
import type { LlmFor } from "./agent/llmRouter.js";
import type { VaultChain } from "./chain/vault.js";
import { ConfigStore } from "./configStore.js";
import { createPaymentGate } from "./http/paymentGate.js";
import { createServer } from "./http/server.js";
import type { Ledger, Payments } from "./hedera/ledger.js";
import type { HbarUsdRate, TopicReader } from "./hedera/mirror.js";
import { ArenaQueues, recoverPending, type ArenaRef, type AttemptEvent, type PipelineDeps } from "./pipeline.js";
import { QuoteBook, type QuoteLimits } from "./quotes.js";
import type { WalletView } from "./wallets.js";
import type { treasuryMonitor } from "./treasury/monitor.js";
import type { TreasuryCapSource } from "./ens/capRelay.js";
import { startEnsSync } from "./ens/runnerSync.js";
import type { RunnerState } from "./postgresState.js";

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
    paymentReceived: (paymentTx: string, amountTinybar: bigint, payer: string) => Promise<boolean>;
  };
  llmFor: LlmFor;
  /** Treasury arenas need a treasury wallet and the Uniswap API; without them only guard arenas run. */
  treasury?: PipelineDeps["treasury"];
  factory: Address;
  registry: Address;
  dataDir: string;
  journal?: RunnerState;
  quoteTtlSeconds: number;
  quoteLimits?: QuoteLimits;
  trustLocalProxy?: boolean;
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
  treasuryGuard?: ReturnType<typeof treasuryMonitor>;
  /** ScoreGatedWallets to show; none on a network without wallet deployments. */
  wallets?: () => Promise<WalletView[]>;
  port: number;
  host?: string;
  webOrigins: string[];
  gate: { facilitatorUrls: string[]; network: string; asset: string; payTo: string; publicBaseUrl?: string };
  publicInfo: Record<string, unknown>;
  log: (msg: string, extra?: Record<string, unknown>) => void;
}

export async function startRunner(cfg: RunnerConfig): Promise<{ server: Server; stop: (onClosed?: () => void) => void }> {
  mkdirSync(resolve(cfg.dataDir, "configs"), { recursive: true });
  const scopePath = join(cfg.dataDir, "deployment.json");
  const scope = [cfg.chain.chain.id, cfg.factory.toLowerCase(), cfg.registry.toLowerCase(), cfg.gate.payTo];
  if (!cfg.journal && existsSync(scopePath)) {
    const previous = JSON.parse(readFileSync(scopePath, "utf8"));
    if (JSON.stringify(previous) !== JSON.stringify(scope)) throw new Error("RUNNER_DATA_DIR belongs to another deployment");
  } else if (!cfg.journal) {
    writeDurableJson(scopePath, scope);
  }
  const configs = new ConfigStore(cfg.dataDir);
  for (const { key, value } of await cfg.journal?.list("configs") ?? []) configs.add(key, value);
  const quotes = new QuoteBook(cfg.quoteTtlSeconds * 1000, Date.now, cfg.quoteLimits);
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
  const intake = new PaymentIntake({
    dataDir: cfg.dataDir,
    state: cfg.journal,
    ledger: cfg.ledger,
    topics: cfg.topics,
    queues,
    arenaOf: (id) => arenas.get(id),
    received: (p) => cfg.trust.paymentReceived(p.paymentTx, BigInt(p.amount), p.attackerAccount),
    log: cfg.log,
  });
  await intake.restore();
  const syncArenas = arenaDiscovery({
    chain: cfg.chain,
    factory: cfg.factory,
    topics: cfg.topics,
    configs,
    topicIsOurs: cfg.trust.topicIsOurs,
    log: cfg.log,
    enroll: async (arena) => {
      const orders = await recoverPending(cfg.topics, arena.topicId, cfg.log);
      const confirmed: typeof orders = [];
      for (const p of orders) {
        if (p.ordered.arenaId !== arena.arenaId) continue;
        if (!await cfg.trust.paymentReceived(p.ordered.paymentTx, BigInt(p.ordered.amount), p.ordered.attackerAccount)) {
          throw new Error("pending HCS payment is not visible on the mirror");
        }
        confirmed.push(p);
      }
      const recovered: typeof confirmed = [];
      for (const p of confirmed) if (await intake.adopt(p.ordered, p.orderedSeq)) recovered.push(p);
      arenas.set(arena.arenaId, arena);
      for (const p of recovered) queues.enqueue(arena.arenaId, p);
    },
  });

  await syncArenas();
  let maintenance: Promise<void> | undefined;
  const timer = setInterval(() => {
    maintenance ??= (async () => {
      try {
        await syncArenas();
      } catch {
        cfg.log("arena discovery deferred");
      }
      await intake.reconcile();
    })().finally(() => { maintenance = undefined; });
  }, cfg.pollMs);

  const gate = await createPaymentGate({ ...cfg.gate, maxTimeoutSeconds: cfg.quoteTtlSeconds, quotes });
  let readiness: { checkedAt: number; result: Promise<Record<string, boolean>> } | undefined;
  function checkReadiness() {
    if (!readiness || Date.now() - readiness.checkedAt >= cfg.pollMs) {
      const result = Promise.allSettled([cfg.chain.arenaCount(cfg.factory), cfg.rate()]).then(([factory, rate]) => ({
        arenaFactory: factory.status === "fulfilled",
        hederaExchangeRate: rate.status === "fulfilled",
      }));
      readiness = { checkedAt: Date.now(), result };
    }
    return readiness.result;
  }
  const shutdown = new AbortController();
  const app = createServer({
    shutdown: shutdown.signal,
    chain: cfg.chain,
    topics: cfg.topics,
    rate: cfg.rate,
    registry: cfg.registry,
    accountLookup: cfg.accountLookup,
    intake,
    quotes,
    queues,
    configs,
    gate,
    readiness: checkReadiness,
    paymentBaseUrl: cfg.gate.publicBaseUrl,
    arenas: () => [...arenas.values()],
    arenaOf: (id) => arenas.get(id),
    publicInfo: { ...cfg.publicInfo, pollIntervalMs: cfg.pollMs },
    webOrigins: cfg.webOrigins,
    subscribe: (fn) => {
      listeners.add(fn);
      return () => listeners.delete(fn);
    },
    viewCacheMs: cfg.viewCacheMs,
    wallets: cfg.wallets ?? (async () => []),
    treasuryGuard: cfg.treasuryGuard?.view,
    treasuryReadiness: cfg.treasuryGuard?.readiness,
    trustLocalProxy: cfg.trustLocalProxy,
    ownAccounts: cfg.ownAccounts ?? new Set(),
    statsCacheMs: cfg.statsCacheMs ?? cfg.viewCacheMs,
    log: cfg.log,
  });
  const listening = () => cfg.log("runner listening", { port: cfg.port });
  const server = cfg.host ? app.listen(cfg.port, cfg.host, listening) : app.listen(cfg.port, listening);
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
    stop: (onClosed) => {
      clearInterval(timer);
      const writer = ens?.stop();
      shutdown.abort();
      server.close(() => {
        void Promise.allSettled([maintenance, writer]).then(() => queues.idle()).finally(onClosed);
      });
    },
  };
}
