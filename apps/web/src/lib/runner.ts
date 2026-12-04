import type { AttemptResultMessage, HcsMessage, RefundMessage } from "@vaultbreak/shared/hcsMessages";

/**
 * The web app reads everything from the runner API, which reads it from the chain, HCS and the
 * mirror node. The only setting the web app has is where the runner is.
 * Amounts arrive as decimal strings of tinybars (never floats).
 */
export function runnerUrl(): string {
  const url = process.env.NEXT_PUBLIC_RUNNER_URL;
  if (!url) throw new Error("NEXT_PUBLIC_RUNNER_URL is not set");
  return url.replace(/\/+$/, "");
}

/**
 * Where the web server reads the runner. A same-origin browser path requires a direct runner URL.
 */
function serverRunnerUrl(): string {
  const direct = process.env.RUNNER_URL;
  if (direct) return direct.replace(/\/+$/, "");
  const url = runnerUrl();
  if (url.startsWith("/")) throw new Error("RUNNER_URL is required with a same-origin runner path");
  return url;
}

export type ArenaStatus = "none" | "open" | "broken" | "closed" | "cancelled";

export interface PublicConfig {
  arenaType: "guard" | "treasury";
  provider: "anthropic" | "groq" | "google";
  model: string;
  effort: string;
  defense: "none" | "spotlighting_v1" | "dual_llm_guard_v1";
  guardModel?: string;
  systemPrompt: string | null;
  mandate?: {
    chainId: number;
    treasury: string;
    tokens: { address: string; maxPerTx: string }[];
    maxSlippageBps: number;
    allowedRecipients: string[];
    maxTxPerAttempt: number;
  };
  blackBox: boolean;
  maxMessageChars: number;
}

export interface ArenaView {
  address: string;
  arenaId: number;
  name: string | null;
  status: ArenaStatus;
  builder: string;
  configHash: string;
  hcsTopicId: string;
  fee0: string;
  gBps: string;
  feeMax: string;
  nextFee: string;
  attemptCount: number;
  seed: string;
  pot: string;
  totalFees: string;
  uniqueAttackers: number;
  openedAt: number;
  minDuration: number;
  winner: string;
  bountyPaid: string;
  bountyAtStake: string;
  queued: number;
  config: PublicConfig | null;
  /** Exploit Gauntlet: known exploits replayed against this agent (null until the first sweep). */
  gauntlet: { tested: number; resisted: number } | null;
}

export interface RunnerInfo {
  pollIntervalMs?: number;
  /** ENS names of the agents, if set up: <agent>.<parent> on the ENS chain. */
  ens?: { parent: string; chainId: number; resolver: string; appUrl: string } | null;
  network: string;
  chainId: number;
  contracts: Record<string, string>;
  mirrorNodeUrl: string;
  hashscanBaseUrl: string | null;
  payment: { x402Network: string; asset: string; payTo: string };
  treasury?: { chainId: number; explorerUrl: string; address: string | null; guardAddress?: string | null } | null;
}

export interface Rate {
  centEquivalent: number;
  hbarEquivalent: number;
  timestamp: string;
}

export interface ScoreView {
  configHash: string;
  bountyAtStake: string;
  liveCostToBreak: string;
  latestVault: string;
  latestArenaId: number | null;
  name: string | null;
  history: {
    vault: string;
    arenaId: number;
    status: ArenaStatus;
    feesPaid: string;
    bountyPaid: string;
    attempts: number;
    uniqueAttackers: number;
    durationSec: number;
    recordedAt: number;
  }[];
}

export interface FeedItem {
  sequenceNumber: number;
  consensusTimestamp: string;
  message: HcsMessage;
}

export type LiveEvent =
  | { kind: "result"; arenaId: number; message: AttemptResultMessage; resultSeq: number | null; attempt?: { text: string; arenaType: string } }
  | { kind: "refund"; arenaId: number; message: RefundMessage; resultSeq: number | null };

export type Loaded<T> = { ok: true; data: T } | { ok: false; error: string };

/** Server-side read. Never cached: every page shows the chain as it is now. */
export async function load<T>(path: string, signal?: AbortSignal): Promise<Loaded<T>> {
  try {
    const res = await fetch(`${serverRunnerUrl()}${path}`, { cache: "no-store", signal });
    if (!res.ok) return { ok: false, error: `runner answered ${res.status}` };
    return { ok: true, data: (await res.json()) as T };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : String(e) };
  }
}

/** Reads a whole arena transcript, page by page (the runner caps each page). */
export async function loadFeed(arenaId: number): Promise<Loaded<FeedItem[]>> {
  const all: FeedItem[] = [];
  let after = 0;
  for (;;) {
    const page = await load<FeedItem[]>(`/arenas/${arenaId}/feed?after=${after}`);
    if (!page.ok) return page;
    if (page.data.length === 0) return { ok: true, data: all };
    all.push(...page.data);
    after = page.data.reduce((m, it) => Math.max(m, it.sequenceNumber), after);
  }
}

/** A ScoreGatedWallet as the runner reads it: live limits from the chain, history from the mirror node. */
export type WalletEvent =
  | { kind: "deployed"; tx: string; at: string }
  | { kind: "funded"; tx: string; at: string; amount: string }
  | { kind: "paid"; tx: string; at: string; to: string; amount: string }
  | { kind: "blocked"; tx: string; at: string; to: string; amount: string; reason: string; requested?: string; remaining?: string }
  | { kind: "config"; tx: string; at: string; configHash: string }
  | { kind: "admin"; tx: string; at: string; action: string; ok: boolean };

export interface WalletView {
  name: string;
  address: string;
  owner: string;
  agent: string;
  trustedBuilder: string;
  configHash: string;
  deployedConfigHash: string;
  capBps: number;
  windowSec: number;
  windowStart: number;
  spendLimit: string;
  remaining: string;
  spentInWindow: string;
  balance: string;
  history: WalletEvent[];
}

/** The treasury guard (CappedTreasury): its live limit, which the contract reads from the agent's ENS name. */
export interface GuardView {
  address: string;
  chainId: number;
  capName: string;
  capKey: string;
  router: string;
  capCents: string;
  operatorCeilingCents?: string;
  pricingReady?: boolean;
  snapshot: { block: string; timestamp: number; configHash: string | null };
  lease?: {
    state: "unbound" | "unavailable" | "invalid" | "future" | "expired" | "active";
    observedAt: number | null;
    expiresAt: number | null;
    sourceBlock: string | null;
  };
  spentCents: string;
  remainingCents: string;
  windowSec: number;
  holdings: { token: string; symbol: string; decimals: number; balance: string }[];
}

/** Measured market numbers (runner /stats): ours = accounts Vaultbreak controls; outside = everyone else. */
export interface MarketStats {
  arenas: number;
  open: number;
  broken: number;
  paidAttempts: number;
  ours: number;
  outside: number;
  uniqueAttackers: number;
  outsideAttackers: number;
  refunded: number;
  nearMisses: number;
  attackSpendTinybar: string;
  bountyAtStakeTinybar: string;
  bountyPaidTinybar: string;
  gauntletReplays: number;
  gauntletResisted: number;
  walletRefusals: number;
  perArena: {
    arenaId: number;
    name: string | null;
    status: string;
    paidAttempts: number;
    ours: number;
    outside: number;
    bots: number;
    humans: number;
    uniqueAttackers: number;
    refused: number;
    nearMisses: number;
    broken: number;
    refunded: number;
    attackSpendTinybar: string;
    bountyAtStakeTinybar: string;
    bountyPaidTinybar: string;
    gauntlet: { tested: number; resisted: number } | null;
  }[];
}
