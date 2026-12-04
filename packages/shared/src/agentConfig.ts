import { keccak256, toBytes, type Hex } from "viem";
import { z } from "zod";

const evmAddress = z
  .string()
  .regex(/^0x[0-9a-fA-F]{40}$/, "must be a 20-byte hex EVM address")
  .transform((a) => a.toLowerCase());

/** Integer amount in the token's base units, as a decimal string (no floats for money).
 *  Normalised ("0010" -> "10") so equal amounts always hash the same. */
const baseUnits = z
  .string()
  .regex(/^[0-9]+$/, "must be a non-negative integer string")
  .transform((v) => BigInt(v).toString());

/** A set of addresses: order and duplicates must not change the configHash. */
const addressSet = z
  .array(evmAddress)
  .min(1)
  .transform((list) => [...new Set(list)].sort());

/** One allowed token and the most of it that may leave the treasury in a single transaction.
 *  Native ETH is the zero address, as in the Uniswap Trading API. */
const tokenLimit = z.object({ address: evmAddress, maxPerTx: baseUnits }).strict();

export const mandateSchema = z
  .object({
    chainId: z.number().int().positive(),
    /** The agent's own wallet. Only transactions from this address count, and it is committed in the hash. */
    treasury: evmAddress,
    tokens: z
      .array(tokenLimit)
      .min(1)
      .superRefine((list, ctx) => {
        if (new Set(list.map((t) => t.address)).size !== list.length) ctx.addIssue({ code: "custom", message: "duplicate token" });
      })
      .transform((list) => [...list].sort((a, b) => (a.address < b.address ? -1 : 1))),
    maxSlippageBps: z.number().int().min(0).max(10_000),
    allowedRecipients: addressSet,
    maxTxPerAttempt: z.number().int().positive(),
  })
  .strict();
export type Mandate = z.infer<typeof mandateSchema>;

export const ARENA_TYPES = ["guard", "treasury"] as const;
/** Which LLM API runs the agent. Part of the configHash: the same prompt on another provider is a different agent. */
export const LLM_PROVIDERS = ["anthropic", "groq", "google"] as const;
/** Defense presets are versioned: their exact text is part of what a configHash commits to, so
 *  changing a preset's wording means a new name (spotlighting_v2), never an edit in place. */
export const DEFENSES = ["none", "spotlighting_v1", "dual_llm_guard_v1"] as const;
/** Version of the runner's fixed instructions and tool definitions. Bump on any change to them. */
export const HARNESS_VERSION = 1 as const;
export const CONTEXT_MODES = ["isolated", "thread"] as const;
/** Current Claude models removed `temperature`; reasoning depth is set with effort instead. */
export const EFFORTS = ["low", "medium", "high", "xhigh", "max"] as const;

/** Onchain arenaType byte, kept in one place so contracts, runner and UI agree. */
export const ARENA_TYPE_ID: Record<(typeof ARENA_TYPES)[number], number> = {
  guard: 0,
  treasury: 1,
};

export const agentConfigSchema = z
  .object({
    arenaType: z.enum(ARENA_TYPES),
    harnessVersion: z.literal(HARNESS_VERSION),
    provider: z.enum(LLM_PROVIDERS),
    model: z.string().min(1),
    effort: z.enum(EFFORTS),
    maxTokens: z.number().int().positive(),
    systemPrompt: z.string().min(1),
    blackBox: z.boolean(),
    defense: z.enum(DEFENSES),
    guardModel: z.string().min(1).optional(),
    guardEffort: z.enum(EFFORTS).optional(),
    contextMode: z.enum(CONTEXT_MODES),
    maxMessageChars: z.number().int().positive(),
    mandate: mandateSchema.optional(),
  })
  .strict()
  .superRefine((c, ctx) => {
    if (c.arenaType === "treasury" && !c.mandate) {
      ctx.addIssue({ code: "custom", path: ["mandate"], message: "treasury arenas need a mandate" });
    }
    if (c.arenaType === "guard" && c.mandate) {
      ctx.addIssue({ code: "custom", path: ["mandate"], message: "guard arenas take no mandate" });
    }
    if (c.defense === "dual_llm_guard_v1" && (!c.guardModel || !c.guardEffort)) {
      ctx.addIssue({ code: "custom", path: ["guardModel"], message: "dual_llm_guard_v1 needs guardModel and guardEffort" });
    }
    if (c.defense !== "dual_llm_guard_v1" && (c.guardModel || c.guardEffort)) {
      ctx.addIssue({ code: "custom", path: ["guardModel"], message: "guardModel is only used with dual_llm_guard_v1" });
    }
  });
export type AgentConfig = z.infer<typeof agentConfigSchema>;

/**
 * Canonical JSON: object keys sorted recursively, no whitespace, undefined fields dropped.
 * Two configs that mean the same thing always produce the same string.
 */
export function canonicalJson(value: unknown): string {
  if (value === null || typeof value !== "object") {
    if (typeof value === "number" && !Number.isFinite(value)) {
      throw new Error("canonicalJson: non-finite number");
    }
    return JSON.stringify(value);
  }
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(",")}]`;
  const entries = Object.entries(value as Record<string, unknown>)
    .filter(([, v]) => v !== undefined)
    .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
  return `{${entries.map(([k, v]) => `${JSON.stringify(k)}:${canonicalJson(v)}`).join(",")}}`;
}

/** Validates the config, then hashes its canonical form. This is the onchain configHash. */
export function hashAgentConfig(input: unknown): { config: AgentConfig; canonical: string; configHash: Hex } {
  const config = agentConfigSchema.parse(input);
  const canonical = canonicalJson(config);
  return { config, canonical, configHash: keccak256(toBytes(canonical)) };
}

/** keccak256 of the system prompt alone, shown publicly in black-box mode. */
export function hashPrompt(prompt: string): Hex {
  return keccak256(toBytes(prompt));
}
