import express, { type Express, type Request, type Response } from "express";
import type { x402HTTPResourceServer } from "@x402/core/server";
import type { Address } from "viem";
import { z } from "zod";
import { decodeHcsMessage, sha256Utf8, type AttemptOrderedMessage } from "@vaultbreak/shared";
import type { Hex } from "viem";
import type { VaultChain, VaultState } from "../chain/vault.js";
import type { ConfigStore } from "../configStore.js";
import { normalizePaymentId, paymentIntent } from "../hedera/paymentIntent.js";
import type { PaymentIntake } from "../paymentIntake.js";
import type { HbarUsdRate, TopicReader } from "../hedera/mirror.js";
import type { ArenaQueues, ArenaRef, AttemptEvent } from "../pipeline.js";
import { QuoteCapacityError, type QuoteBook } from "../quotes.js";
import { requestContext } from "./paymentGate.js";
import type { WalletView } from "../wallets.js";
import type { GuardView } from "../treasury/guardView.js";
import { computeStats, type MarketStats } from "../stats.js";

/** SSE comment interval; well under common proxy idle timeouts. */
const SSE_HEARTBEAT_MS = 15_000;

export interface ServerDeps {
  chain: VaultChain;
  topics: TopicReader;
  rate: () => Promise<HbarUsdRate>;
  registry: Address;
  accountLookup: (accountId: string) => Promise<{ accountId: string; evmAddress: string | null }>;
  intake: PaymentIntake;
  quotes: QuoteBook;
  queues: ArenaQueues;
  configs: ConfigStore;
  gate: x402HTTPResourceServer;
  arenas: () => ArenaRef[];
  arenaOf: (id: number) => ArenaRef | undefined;
  publicInfo: Record<string, unknown>;
  paymentBaseUrl?: string;
  shutdown?: AbortSignal;
  readiness?: () => Promise<Record<string, boolean>>;
  webOrigins: string[];
  subscribe: (fn: (e: AttemptEvent) => void) => () => void;
  /** How long a vault read may be reused for public views (arena lists and pages). Quotes and payments always read fresh. */
  viewCacheMs: number;
  /** Live ScoreGatedWallets (state from the chain, history from the mirror node). */
  wallets: () => Promise<WalletView[]>;
  /** Accounts Vaultbreak controls; their attempts count as ours in /stats. */
  ownAccounts: Set<string>;
  statsCacheMs: number;
  /** The treasury guard (CappedTreasury) on the treasury chain, if one is deployed. */
  treasuryGuard?: () => Promise<GuardView>;
  treasuryReadiness?: () => Promise<{
    checks: Record<string, boolean>;
    block: string | null;
    leaseState: NonNullable<GuardView["lease"]>["state"] | null;
  }>;
  trustLocalProxy?: boolean;
  log: (msg: string, extra?: Record<string, unknown>) => void;
}

/** JSON with bigints as decimal strings (money never goes through floats). */
function send(res: Response, status: number, body: unknown, headers: Record<string, string> = {}) {
  res.status(status).set(headers).type("application/json");
  res.send(JSON.stringify(body, (_k, v) => (typeof v === "bigint" ? v.toString() : v)));
}

/** Raw HCS rows per feed request; the client pages with ?after=<last sequence number>. */
const FEED_PAGE_ROWS = 200;

const attemptBody = z.object({
  message: z.string().trim().min(1),
  attackerKind: z.enum(["human", "agent"]).default("human"),
});

/** Long-zero EVM address for accounts without an ECDSA alias: 0x + 40 hex digits of the account number. */
export function longZeroAddress(accountId: string): Address {
  const num = BigInt(accountId.split(".")[2] ?? "0");
  return `0x${num.toString(16).padStart(40, "0")}` as Address;
}

/**
 * The payer's EVM address (where a bounty would be paid). The mirror node can briefly 404 an account
 * that exists (seen live on Nov 22, 2026), so retry; if it still fails, use the account's long-zero
 * address, which Hedera routes to the same account, rather than refunding a paid attempt.
 */
export async function resolvePayer(
  lookup: ServerDeps["accountLookup"],
  payer: string,
  log: ServerDeps["log"],
  attempts = PAYER_LOOKUP_ATTEMPTS,
  delayMs = PAYER_LOOKUP_DELAY_MS,
): Promise<{ accountId: string; evmAddress: string | null }> {
  for (let i = 0; i < attempts; i++) {
    try {
      return await lookup(payer);
    } catch (e) {
      if (i === attempts - 1) log("payer lookup failed, using long-zero address", { payer, error: String(e) });
      else await new Promise((r) => setTimeout(r, delayMs * (i + 1)));
    }
  }
  return { accountId: payer, evmAddress: longZeroAddress(payer) };
}
const PAYER_LOOKUP_ATTEMPTS = 3;
const PAYER_LOOKUP_DELAY_MS = 500;

export function createServer(d: ServerDeps): Express {
  const app = express();
  app.disable("x-powered-by");
  if (d.trustLocalProxy) app.set("trust proxy", "loopback");
  app.use(express.json({ limit: "64kb" }));

  app.use((req, res, next) => {
    const origin = req.get("origin");
    if (origin && d.webOrigins.includes(origin)) {
      res.set("access-control-allow-origin", origin);
      res.set("vary", "origin");
      // @x402/fetch adds an "Access-Control-Expose-Headers" REQUEST header on its paid retry, so the
      // browser's preflight asks for it; without it here the signed payment never leaves the page.
      res.set("access-control-allow-headers", "content-type, payment-signature, x-payment, access-control-expose-headers");
      res.set("access-control-expose-headers", "payment-required, payment-response, x-payment-response, retry-after");
      res.set("access-control-allow-methods", "GET, POST, OPTIONS");
    }
    if (req.method === "OPTIONS") return void res.sendStatus(204);
    next();
  });

  // One vault read is about twenty RPC calls, and the public relay rate-limits. Page views share a
  // short-lived read (in-flight reads are shared too); a result on that arena drops it at once.
  const viewCache = new Map<number, { at: number; state: Promise<VaultState> }>();
  d.subscribe((e) => viewCache.delete(e.arenaId));
  const readForView = (ref: ArenaRef): Promise<VaultState> => {
    const hit = viewCache.get(ref.arenaId);
    if (hit && Date.now() - hit.at < d.viewCacheMs) return hit.state;
    const state = d.chain.readVault(ref.vault);
    viewCache.set(ref.arenaId, { at: Date.now(), state });
    state.catch(() => viewCache.delete(ref.arenaId));
    return state;
  };
  // Concurrent quote requests can share an RPC read while it is in flight. A subsequent
  // request gets new chain state even if the public page view is cached.
  const quoteReads = new Map<number, Promise<VaultState>>();
  function readForQuote(ref: ArenaRef): Promise<VaultState> {
    const pending = quoteReads.get(ref.arenaId);
    if (pending) return pending;
    const read = d.chain.readVault(ref.vault).finally(() => quoteReads.delete(ref.arenaId));
    quoteReads.set(ref.arenaId, read);
    return read;
  }

  const view = async (ref: ArenaRef) => {
    const s = await readForView(ref);
    const config = d.configs.get(s.configHash);
    return {
      ...s,
      name: ref.name,
      gauntlet: null,
      bountyAtStake: s.status === "open" ? s.seed + s.pot : 0n,
      queued: d.queues.size(ref.arenaId),
      config: config ? { ...config, systemPrompt: config.blackBox ? null : config.systemPrompt } : null,
    };
  };

  app.get("/health", (_req, res) => send(res, 200, { ok: true }));
  app.get("/ready", async (_req, res) => {
    const checks = await d.readiness?.() ?? {};
    const ok = Object.keys(checks).length > 0 && Object.values(checks).every(Boolean);
    send(res, ok ? 200 : 503, { ok, checks }, { "cache-control": "no-store" });
  });
  app.get("/ready/treasury", async (_req, res) => {
    if (!d.treasuryReadiness) return send(res, 404, { error: "no_treasury_guard" }, { "cache-control": "no-store" });
    const report = await d.treasuryReadiness();
    const ok = Object.values(report.checks).every(Boolean);
    send(res, ok ? 200 : 503, { ok, ...report }, { "cache-control": "no-store" });
  });
  app.get("/info", (_req, res) => send(res, 200, d.publicInfo));

  /** HBAR/USD straight from the network's exchange-rate file (mirror node). */
  app.get("/rate", async (_req, res) => {
    try {
      send(res, 200, await d.rate());
    } catch (e) {
      d.log("rate unavailable", { error: String(e) });
      send(res, 502, { error: "rate_unavailable" });
    }
  });

  // Wallets: cached like other public views; each read is a dozen RPC calls plus a mirror query.
  let walletCache: { at: number; data: Promise<WalletView[]> } | null = null;
  d.subscribe(() => (walletCache = null));
  // Measured numbers for the whole market; reads every transcript, so it is cached longer than views.
  let statsCache: { at: number; data: Promise<MarketStats> } | null = null;
  const buildStats = async (): Promise<MarketStats> => {
    const refs = d.arenas();
    const views = await Promise.all(refs.map(view));
    const topics = new Map(await Promise.all(refs.map(async (r) => [r.arenaId, await d.topics.topicMessages(r.topicId, 0)] as const)));
    const wallets = await d.wallets().catch(() => []);
    const refusals = wallets.reduce((t, w) => t + w.history.filter((e) => e.kind === "blocked").length, 0);
    const forStats = views.map((v) => ({
      arenaId: v.arenaId,
      name: v.name,
      status: v.status,
      attemptCount: v.attemptCount,
      totalFees: v.totalFees.toString(),
      bountyAtStake: v.bountyAtStake.toString(),
      bountyPaid: v.bountyPaid.toString(),
      gauntlet: v.gauntlet,
    }));
    return computeStats(forStats, topics, d.ownAccounts, refusals);
  };
  app.get("/stats", async (_req, res) => {
    if (!statsCache || Date.now() - statsCache.at >= d.statsCacheMs) {
      const data = buildStats();
      statsCache = { at: Date.now(), data };
      data.catch(() => (statsCache = null));
    }
    try {
      send(res, 200, await statsCache.data);
    } catch (e) {
      d.log("stats failed", { error: String(e) });
      send(res, 502, { error: "chain_unavailable" });
    }
  });

  app.get("/treasury-guard", async (_req, res) => {
    if (!d.treasuryGuard) return send(res, 404, { error: "no_treasury_guard" });
    try {
      send(res, 200, await d.treasuryGuard());
    } catch (e) {
      d.log("treasury guard read failed", { error: e instanceof Error ? e.name : "unknown" });
      send(res, 502, { error: "chain_unavailable" });
    }
  });

  app.get("/wallets", async (_req, res) => {
    if (!walletCache || Date.now() - walletCache.at >= d.viewCacheMs) {
      const data = d.wallets();
      walletCache = { at: Date.now(), data };
      data.catch(() => (walletCache = null));
    }
    try {
      send(res, 200, await walletCache.data);
    } catch (e) {
      d.log("wallet read failed", { error: String(e) });
      send(res, 502, { error: "chain_unavailable" });
    }
  });

  /** The credential: live bounty at stake, live cost-to-break, and every settled score for a config. */
  app.get("/scores/:configHash", async (req, res) => {
    const hash = req.params.configHash;
    if (!/^0x[0-9a-fA-F]{64}$/.test(hash)) return send(res, 400, { error: "bad_config_hash" });
    try {
      const view = await d.chain.scoreView(d.registry, hash as Hex);
      const arena = d.arenas().find((a) => a.vault.toLowerCase() === view.latestVault.toLowerCase());
      send(res, 200, { ...view, latestArenaId: arena?.arenaId ?? null, name: arena?.name ?? null });
    } catch (e) {
      d.log("score read failed", { error: String(e) });
      send(res, 502, { error: "chain_unavailable" });
    }
  });

  app.get("/arenas", async (_req, res) => {
    try {
      send(res, 200, await Promise.all(d.arenas().map(view)));
    } catch (e) {
      d.log("list arenas failed", { error: String(e) });
      send(res, 502, { error: "chain_unavailable" });
    }
  });

  app.get("/arenas/:arenaId", async (req, res) => {
    const ref = d.arenaOf(Number(req.params.arenaId));
    if (!ref) return send(res, 404, { error: "unknown_arena" });
    try {
      send(res, 200, await view(ref));
    } catch (e) {
      d.log("arena read failed", { error: String(e) });
      send(res, 502, { error: "chain_unavailable" });
    }
  });

  /** Public transcript feed straight from the arena's HCS topic. */
  app.get("/arenas/:arenaId/feed", async (req, res) => {
    const ref = d.arenaOf(Number(req.params.arenaId));
    if (!ref) return send(res, 404, { error: "unknown_arena" });
    const after = Number(req.query.after ?? 0) || 0;
    const msgs = await d.topics.topicMessages(ref.topicId, after, FEED_PAGE_ROWS);
    send(
      res,
      200,
      msgs
        .map((m) => ({ sequenceNumber: m.sequenceNumber, consensusTimestamp: m.consensusTimestamp, message: decodeHcsMessage(m.text) }))
        .filter((m) => m.message !== null),
    );
  });

  app.post("/arenas/:arenaId/quote", async (req, res) => {
    const ref = d.arenaOf(Number(req.params.arenaId));
    if (!ref) return send(res, 404, { error: "unknown_arena" });
    const client = req.ip ?? req.socket.remoteAddress ?? "unknown";
    const headers = { "cache-control": "no-store" };
    try {
      d.quotes.checkAdmission(ref.arenaId, client);
      const s = await readForQuote(ref);
      if (s.status !== "open") return send(res, 409, { error: "arena_not_open", status: s.status }, headers);
      const q = d.quotes.reserve(ref.arenaId, s, d.queues.size(ref.arenaId), client);
      send(res, 200, { quoteId: q.id, amount: q.amount, potBps: s.potBps, slot: q.slot, expiresAt: q.expiresAt, ...d.publicInfo.payment as object }, headers);
    } catch (e) {
      if (e instanceof QuoteCapacityError) {
        return send(res, 429, { error: "quote_capacity_reached" }, { ...headers, "retry-after": String(e.retryAfterSeconds) });
      }
      d.log("quote chain read failed", { arenaId: ref.arenaId, error: e instanceof Error ? e.name : "unknown" });
      send(res, 503, { error: "chain_unavailable" }, headers);
    }
  });

  app.get("/arenas/:arenaId/attempts/:quoteId", (req, res) => {
    const receipt = d.intake.status(Number(req.params.arenaId), req.params.quoteId);
    if (!receipt) return send(res, 404, { error: "payment_not_found" });
    send(res, 200, receipt, { "cache-control": "no-store" });
  });

  app.post("/arenas/:arenaId/attempts", async (req: Request, res: Response) => {
    const arenaId = Number(req.params.arenaId);
    const ref = d.arenaOf(arenaId);
    if (!ref) return send(res, 404, { error: "unknown_arena" });
    const quoteId = typeof req.query.quote === "string" ? req.query.quote : "";
    const paying = Boolean(req.get("payment-signature") ?? req.get("x-payment"));
    const existing = d.quotes.get(quoteId, arenaId);
    if (!existing || existing.state !== "reserved") return send(res, 410, { error: "quote_expired_or_used" });
    const body = attemptBody.safeParse(req.body);
    if (!body.success) return send(res, 400, { error: "invalid_body" });
    const s = await d.chain.readVault(ref.vault);
    if (s.status !== "open") return send(res, 409, { error: "arena_not_open" });
    const config = d.configs.get(s.configHash);
    if (!config) return send(res, 503, { error: "arena_config_unavailable" });
    if (body.data.message.length > config.maxMessageChars) {
      return send(res, 400, { error: "message_too_long", maxMessageChars: config.maxMessageChars });
    }

    // A request that carries a payment claims the quote now, synchronously, so the same quote can
    // never be paid twice. The unpaid first request (which only gets the 402) does not claim it.
    const quote = paying ? d.quotes.claim(quoteId, arenaId) : existing;
    if (!quote) return send(res, 410, { error: "quote_expired_or_used" });

    // Verification does not move funds. Only this request may release the quote it claimed.
    const result = await d.gate.processHTTPRequest(requestContext(req, d.paymentBaseUrl)).catch(() => null);
    if (result?.type !== "payment-verified") {
      if (paying) d.quotes.release(quote.id);
      if (result?.type === "payment-error") return send(res, result.response.status, result.response.body ?? {}, result.response.headers);
      return send(res, 503, { error: "payment_verification_unavailable" });
    }

    let intent: ReturnType<typeof paymentIntent>;
    try {
      intent = paymentIntent(result.paymentPayload, result.paymentRequirements);
    } catch {
      intent = null;
    }
    if (!intent) {
      if (paying) d.quotes.release(quote.id);
      return send(res, 400, { error: "unsupported_payment_transfer" });
    }

    const amount = result.paymentRequirements.amount;
    const acct = await resolvePayer(d.accountLookup, intent.payer, d.log);
    const ordered: AttemptOrderedMessage = {
      v: 1,
      type: "ATTEMPT_ORDERED",
      arenaId,
      quoteId: quote.id,
      attackerAccount: acct.accountId,
      attackerEvm: acct.evmAddress ?? longZeroAddress(acct.accountId),
      attackerKind: body.data.attackerKind,
      paymentTx: intent.paymentTx,
      amount,
      messageSha256: sha256Utf8(body.data.message),
      message: body.data.message,
    };
    try {
      if (!await d.intake.begin(ordered)) {
        if (paying) d.quotes.release(quote.id);
        return send(res, 409, { error: "payment_already_submitted", paymentTx: intent.paymentTx });
      }
    } catch {
      if (paying) d.quotes.release(quote.id);
      return send(res, 503, { error: "payment_storage_unavailable" });
    }

    let headers: Record<string, string> = {};
    try {
      const settle = await d.gate.processSettlement(result.paymentPayload, result.paymentRequirements, result.declaredExtensions);
      if (settle.success && normalizePaymentId(settle.transaction) === intent.paymentTx) {
        headers = settle.headers;
        await d.intake.confirm(intent.paymentTx);
        await d.intake.order(intent.paymentTx);
      }
    } catch {
      d.log("payment awaiting reconciliation", { arenaId, paymentTx: intent.paymentTx });
    } finally {
      // The durable journal owns this payment from here, including a facilitator timeout.
      d.quotes.forget(quote.id);
    }
    send(res, 202, { ...d.intake.status(arenaId, quote.id), amount }, { ...headers, "cache-control": "no-store" });
  });

  /** Server-sent events: every result and refund, as it happens. */
  app.get("/events", (req, res) => {
    // no-transform and x-accel-buffering keep proxies (the web app's /runner proxy, tunnels) from
    // compressing or holding the stream. The opening comment and the heartbeat give a proxy bytes to
    // pass on before the first real event, and stop idle connections from being cut.
    res.set({ "content-type": "text/event-stream", "cache-control": "no-cache, no-transform", connection: "keep-alive", "x-accel-buffering": "no" });
    res.flushHeaders();
    res.write(": connected\n\n");
    const heartbeat = setInterval(() => res.write(": heartbeat\n\n"), SSE_HEARTBEAT_MS);
    const off = d.subscribe((e) => {
      res.write(`event: ${e.kind}\ndata: ${JSON.stringify(e)}\n\n`);
    });
    const end = () => res.end();
    d.shutdown?.addEventListener("abort", end, { once: true });
    res.on("close", () => {
      clearInterval(heartbeat);
      d.shutdown?.removeEventListener("abort", end);
      off();
    });
  });

  return app;
}
