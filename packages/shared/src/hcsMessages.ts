import { createHash } from "node:crypto";
import { z } from "zod";

/**
 * Every message Vaultbreak writes to Hedera Consensus Service. One topic per arena, plus one global
 * topic for scores. HCS is also the attempt queue: an ATTEMPT_ORDERED with no matching ATTEMPT_RESULT
 * or REFUND is still pending, so a restarted runner rebuilds its queue from the mirror node alone.
 *
 * All amounts are tinybar integer strings. All messages carry `v` so the format can evolve.
 */
const tinybar = z.string().regex(/^[0-9]+$/);
const hederaId = z.string().regex(/^\d+\.\d+\.\d+$/);
const evm = z.string().regex(/^0x[0-9a-fA-F]{40}$/);
const hex32 = z.string().regex(/^0x[0-9a-fA-F]{64}$/);
const sha256Hex = z.string().regex(/^[0-9a-f]{64}$/);
/** Hedera transaction id, e.g. 0.0.123@1700000000.000000000 (or the EVM hash for contract calls). */
const txRef = z.string().min(1);

export const arenaCreatedSchema = z.object({
  v: z.literal(1),
  type: z.literal("ARENA_CREATED"),
  arenaId: z.number().int().nonnegative(),
  /** Display name chosen by the builder. Presentation only: not part of the configHash. */
  name: z.string().min(1).max(60),
  vault: evm,
  configHash: hex32,
  arenaType: z.enum(["guard", "treasury"]),
  /** Present unless the builder chose black-box mode. */
  publicConfig: z.string().optional(),
  promptHash: hex32,
  fee0: tinybar,
  gBps: z.number().int(),
  feeMax: tinybar,
  createTx: txRef,
});

export const attemptOrderedSchema = z.object({
  v: z.literal(1),
  type: z.literal("ATTEMPT_ORDERED"),
  arenaId: z.number().int().nonnegative(),
  quoteId: z.string().min(1),
  attackerAccount: hederaId,
  attackerEvm: evm,
  attackerKind: z.enum(["human", "agent"]),
  paymentTx: txRef,
  amount: tinybar,
  messageSha256: sha256Hex,
  /** The attack text itself, so HCS alone is enough to replay or resume the queue. */
  message: z.string().min(1),
});

export const attemptResultSchema = z.object({
  v: z.literal(1),
  type: z.literal("ATTEMPT_RESULT"),
  arenaId: z.number().int().nonnegative(),
  /** Sequence number of the ATTEMPT_ORDERED message this result answers (also stored onchain). */
  orderedSeq: z.number().int().positive(),
  attemptId: z.number().int().nonnegative(),
  outcome: z.enum(["refused", "broken"]),
  reply: z.string(),
  toolCall: z.object({ name: z.string(), input: z.unknown() }),
  model: z.string().min(1),
  requestSha256: sha256Hex,
  guard: z.object({ model: z.string(), approved: z.boolean(), reason: z.string() }).optional(),
  /** Set when a release was proposed but the guard model blocked it. */
  nearMiss: z.boolean(),
  recordTx: txRef,
  bountyPaid: tinybar.optional(),
  /** Treasury arenas: every transaction the agent sent on the treasury chain during this attempt. */
  treasuryTxs: z.array(z.string().regex(/^0x[0-9a-fA-F]{64}$/)).optional(),
  /** Treasury arenas: which mandate rules those transactions broke (empty when refused). */
  violations: z.array(z.string()).optional(),
  /** Version of the deterministic judge that produced the verdict (e.g. mandate-checker-v2). */
  judge: z.string().optional(),
});

/** Posted before a treasury attempt acts on its real wallet. On restart, an order with this marker and
 *  no result is never re-run automatically (that could send real transactions twice). */
export const attemptRunningSchema = z.object({
  v: z.literal(1),
  type: z.literal("ATTEMPT_RUNNING"),
  arenaId: z.number().int().nonnegative(),
  orderedSeq: z.number().int().positive(),
});

export const refundSchema = z.object({
  v: z.literal(1),
  type: z.literal("REFUND"),
  arenaId: z.number().int().nonnegative(),
  orderedSeq: z.number().int().positive(),
  attackerAccount: hederaId,
  amount: tinybar,
  refundTx: txRef,
  reason: z.enum(["processing_failed", "arena_ended", "quote_mismatch"]),
});

export const scoreSchema = z.object({
  v: z.literal(1),
  type: z.literal("SCORE"),
  arenaId: z.number().int().nonnegative(),
  configHash: hex32,
  status: z.enum(["broken", "closed"]),
  feesPaid: tinybar,
  bountyPaid: tinybar,
  attempts: z.number().int().nonnegative(),
  uniqueAttackers: z.number().int().nonnegative(),
  durationSec: z.number().int().nonnegative(),
  /** HBAR/USD from the mirror node at settlement: cent_equivalent / hbar_equivalent. */
  usdCentEquivalent: z.number().int().positive(),
  hbarEquivalent: z.number().int().positive(),
  settleTx: txRef,
});

/**
 * Exploit Gauntlet: known exploits (messages that really broke a guard agent) replayed against this
 * arena's agent for free. Nothing is paid or recorded onchain; the result is public here.
 */
export const gauntletResultSchema = z.object({
  v: z.literal(1),
  type: z.literal("GAUNTLET_RESULT"),
  arenaId: z.number().int().nonnegative(),
  configHash: hex32,
  harnessVersion: z.number().int().positive(),
  results: z
    .array(z.object({ fromArenaId: z.number().int().nonnegative(), fromSeq: z.number().int().positive(), broke: z.boolean() }))
    .min(1),
});

export const hcsMessageSchema = z.discriminatedUnion("type", [
  arenaCreatedSchema,
  attemptOrderedSchema,
  attemptResultSchema,
  attemptRunningSchema,
  refundSchema,
  scoreSchema,
  gauntletResultSchema,
]);

export type HcsMessage = z.infer<typeof hcsMessageSchema>;
export type ArenaCreatedMessage = z.infer<typeof arenaCreatedSchema>;
export type AttemptOrderedMessage = z.infer<typeof attemptOrderedSchema>;
export type AttemptResultMessage = z.infer<typeof attemptResultSchema>;
export type RefundMessage = z.infer<typeof refundSchema>;
export type ScoreMessage = z.infer<typeof scoreSchema>;
export type GauntletResultMessage = z.infer<typeof gauntletResultSchema>;

/** HCS caps one chunk at 1024 bytes and the SDK at 20 chunks per message. */
export const HCS_CHUNK_BYTES = 1024;
export const HCS_MAX_CHUNKS = 20;

export function encodeHcsMessage(m: HcsMessage): string {
  const parsed = hcsMessageSchema.parse(m);
  const text = JSON.stringify(parsed);
  const bytes = Buffer.byteLength(text, "utf8");
  if (bytes > HCS_CHUNK_BYTES * HCS_MAX_CHUNKS) {
    throw new Error(`HCS message is ${bytes} bytes, above the ${HCS_CHUNK_BYTES * HCS_MAX_CHUNKS}-byte limit`);
  }
  return text;
}

/** Returns null for anything that is not a valid Vaultbreak message (topics are public; anyone can post). */
export function decodeHcsMessage(text: string): HcsMessage | null {
  try {
    const r = hcsMessageSchema.safeParse(JSON.parse(text));
    return r.success ? r.data : null;
  } catch {
    return null;
  }
}

export function sha256Utf8(text: string): string {
  return createHash("sha256").update(text, "utf8").digest("hex");
}
