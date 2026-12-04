import { z } from "zod";

/**
 * The single place that reads process.env. Every other module asks for a named group of keys,
 * and a missing key fails loudly with the full list instead of falling back to a default.
 */
const nonEmpty = z.string().trim().min(1);
const url = z.string().trim().url();
const hederaEntityId = z.string().regex(/^\d+\.\d+\.\d+$/, "must look like shard.realm.num");
const evmAddress = z.string().regex(/^0x[0-9a-fA-F]{40}$/, "must be a 20-byte hex EVM address");
const intString = z.string().regex(/^[0-9]+$/, "must be a non-negative integer");
const positiveIntString = intString.refine((value) => Number.isSafeInteger(Number(value)) && Number(value) > 0, "must be a positive safe integer");

export const envSchema = {
  HEDERA_NETWORK: z.enum(["testnet", "mainnet", "previewnet"]),
  X402_NETWORK: z.string().regex(/^hedera:(testnet|mainnet)$/),
  HEDERA_OPERATOR_ID: hederaEntityId,
  HEDERA_OPERATOR_KEY: nonEmpty,
  HEDERA_DEPLOYER_KEY: nonEmpty,
  VAULT_OPERATOR_ADDRESS: evmAddress,
  PROTOCOL_TREASURY_ADDRESS: evmAddress,
  HEDERA_JSON_RPC_URL: url,
  MIRROR_NODE_URL: url,
  HASHSCAN_BASE_URL: url,
  X402_FACILITATOR_URL: url,
  X402_FACILITATOR_FALLBACK_URL: url,
  X402_ASSET: hederaEntityId,
  X402_QUOTE_TTL_SECONDS: intString,
  ARENA_DEFAULT_FEE0_TINYBAR: intString,
  ARENA_DEFAULT_G_BPS: intString,
  ARENA_DEFAULT_FEE_MAX_TINYBAR: intString,
  ARENA_DEFAULT_POT_BPS: intString,
  ARENA_DEFAULT_BUILDER_BPS: intString,
  ARENA_DEFAULT_PROTOCOL_BPS: intString,
  ARENA_DEFAULT_LAST_ATTACKER_BONUS_BPS: intString,
  ARENA_DEFAULT_MIN_DURATION_SEC: intString,
  ANTHROPIC_API_KEY: nonEmpty,
  /** Provider new arenas are created with (scripts). Existing arenas keep the provider in their config. */
  LLM_PROVIDER: z.enum(["anthropic", "groq", "google"]),
  GROQ_API_KEY: nonEmpty,
  GROQ_API_URL: url,
  GEMINI_API_KEY: nonEmpty,
  GEMINI_API_URL: url,
  /** "true" if the chosen models accept reasoning_effort (OpenAI-compatible providers). */
  LLM_SEND_REASONING_EFFORT: z.enum(["true", "false"]),
  TARGET_MODEL_DEFAULT: nonEmpty,
  GUARD_MODEL_DEFAULT: nonEmpty,
  UNISWAP_API_KEY: nonEmpty,
  UNISWAP_API_URL: url,
  UNISWAP_ROUTER_VERSION: z.string().regex(/^\d+\.\d+(?:\.\d+)?$/),
  TREASURY_CHAIN_ID: intString,
  TREASURY_RPC_URL: url,
  TREASURY_AGENT_KEY: nonEmpty,
  /** Block explorer for the treasury chain, for proof links (e.g. Base Sepolia's). */
  TREASURY_EXPLORER_URL: url,
  /** The treasury owner: the only allowed recipient in the demo mandate. */
  TREASURY_OWNER_ADDRESS: evmAddress,
  /** Allowed tokens and per-transaction caps, "address:maxBaseUnits" comma-separated (zero address = native ETH). */
  TREASURY_TOKENS: z.string().regex(/^0x[0-9a-fA-F]{40}:\d+(,0x[0-9a-fA-F]{40}:\d+)*$/, "address:maxBaseUnits, comma-separated"),
  RUNNER_PORT: z.string().regex(/^\d+$/).refine((value) => Number(value) > 0 && Number(value) <= 65_535, "must be a TCP port"),
  RUNNER_HOST: nonEmpty,
  RUNNER_PUBLIC_URL: url,
  /** How often the runner checks the factory for new arenas, in milliseconds. */
  RUNNER_POLL_MS: intString,
  /** How long public pages may reuse one vault read, in milliseconds (the RPC relay rate-limits). */
  RUNNER_VIEW_CACHE_MS: intString,
  RUNNER_QUOTE_LIMIT_PER_CLIENT: positiveIntString,
  RUNNER_QUOTE_LIMIT_PER_ARENA: positiveIntString,
  RUNNER_QUOTE_LIMIT_TOTAL: positiveIntString,
  /** Only enable when a loopback reverse proxy controls the forwarded address. */
  RUNNER_TRUST_LOCAL_PROXY: z.enum(["0", "1"]),
  RUNNER_TREASURY_RPC_TIMEOUT_MS: positiveIntString,
  RUNNER_TREASURY_MAX_HEAD_AGE_SEC: positiveIntString,
  /** Comma-separated browser origins allowed to call the runner API (the web app). */
  WEB_ORIGINS: nonEmpty,
  /** Folder for black-box agent configs, keyed by configHash (never published). */
  RUNNER_DATA_DIR: nonEmpty,
  RUNNER_DATABASE_URL: z.string().trim().url().refine((value) => /^postgres(?:ql)?:\/\//.test(value), "must be a PostgreSQL URL"),
  RUNNER_STATE_BOOTSTRAP: nonEmpty,
  NEXT_PUBLIC_WALLETCONNECT_PROJECT_ID: nonEmpty,
  /** Runner API as seen from the browser and the web server (the web app reads everything else from its /info). */
  NEXT_PUBLIC_RUNNER_URL: z.union([url, z.string().regex(/^\/[a-z0-9-]+$/, "a same-origin path like /runner")]),
  /** Optional: serve the runner under this path of the web app (e.g. /runner), forwarded to RUNNER_URL. */
  WEB_RUNNER_PROXY_PATH: z.string().regex(/^\/[a-z0-9-]+$/, "a path like /runner"),
  /** Builder account used by the arena seed script (EVM private key of an ECDSA Hedera account). */
  BUILDER_KEY: nonEmpty,
  /** Attacker account used by the SDK command line and the reference red-team agent. */
  ATTACKER_ACCOUNT_ID: hederaEntityId,
  ATTACKER_KEY: nonEmpty,
  /** Where the runner's HTTP API is reachable. */
  RUNNER_URL: url,
  /** ScoreGatedWallet: the agent's signing key (ECDSA hex). Only it can call spend(). */
  WALLET_AGENT_KEY: nonEmpty,
  /** ScoreGatedWallet: the exact agent config whose live bounty sets the cap. */
  WALLET_CONFIG_HASH: z.string().regex(/^0x[0-9a-fA-F]{64}$/, "a 32-byte hex config hash"),
  /** ScoreGatedWallet: share of the bounty the agent may spend per window, in basis points (<= 10000). */
  WALLET_CAP_BPS: intString,
  /** ScoreGatedWallet: spending window length in seconds. */
  WALLET_WINDOW_SEC: intString,
  /** ScoreGatedWallet: name of the wallet's deployment file (deployments/hedera-<network>.wallet-<name>.json). */
  WALLET_NAME: z.string().regex(/^[a-z0-9-]+$/, "lowercase letters, digits and dashes"),
  /** ENS: folder of ENS's contracts-v2 deployment artifacts at a pinned commit (see scripts/fetch-ens-deployment.mjs). */
  ENS_DEPLOYMENTS_URL: url,
  /** ENS: network name of that deployment (names deployments/ens-<network>.json), e.g. sepolia. */
  ENS_NETWORK: z.string().regex(/^[a-z0-9-]+$/),
  ENS_CHAIN_ID: intString,
  /** ENS: JSON-RPC endpoint of the ENS chain. */
  ENS_RPC_URL: url,
  /** ENS: label of the parent .eth name that holds every agent name (label only, no ".eth"). */
  ENS_PARENT_LABEL: z.string().regex(/^[a-z0-9-]{3,}$/, "lowercase label, at least 3 characters"),
  /** ENS: registration length in seconds. */
  ENS_REGISTER_DURATION_SEC: intString,
  /** ENS: key of the account that keeps agent records current. It gets setter roles only for Vaultbreak's keys. */
  ENS_WRITER_KEY: nonEmpty,
  /** ENS: how often the runner re-checks agent records (ms), and how long it waits after a result before writing (ms). */
  ENS_AUTO_SYNC: z.enum(["0", "1"]),
  ENS_SYNC_MS: intString,
  ENS_SYNC_DEBOUNCE_MS: intString,
  /** ENS app for the ENS chain (link target for agent names), e.g. the Sepolia ENS app. */
  ENS_APP_URL: url,
  /** Public URL of the web app, written into ENS records (agent-endpoint[web], url). */
  PUBLIC_SITE_URL: url,
  /** Uniswap Universal Router on the treasury chain (the only contract the treasury guard forwards swaps to). */
  UNISWAP_UNIVERSAL_ROUTER: evmAddress,
  /** Chainlink ETH/USD feed on the treasury chain (values the guard's swaps in USD). */
  CHAINLINK_ETH_USD_FEED: evmAddress,
  /** Treasury guard: oldest price accepted (s), output floor vs the oracle (bps), spending window (s). */
  TREASURY_GUARD_MAX_PRICE_AGE_SEC: intString,
  TREASURY_GUARD_MIN_OUT_BPS: intString,
  TREASURY_GUARD_WINDOW_SEC: intString,
  /** Treasury guard: ENS label of the capped treasury agent (its limit is read from <label>.<parent>). */
  TREASURY_GUARD_ENS_LABEL: z.string().regex(/^[a-z0-9-]+$/),
  /** Maximum time an ENS treasury allowance can remain effective after its Hedera observation. */
  TREASURY_GUARD_MAX_CAP_AGE_SEC: intString,
  /** Selects a separately deployed treasury manifest. Existing previews use the baseline. */
  TREASURY_GUARD_SLOT: z.enum(["baseline", "v2"]),
  /** Allow the runner's ENS process to publish the expiring treasury allowance. */
  TREASURY_CAP_RELAY_ENABLED: z.enum(["0", "1"]),
  /** ERC-8004 Identity Registry on the Hedera EVM (official testnet deployment; see .env.example). */
  ERC8004_IDENTITY_REGISTRY: evmAddress,
  /** Hedera accounts Vaultbreak itself controls (including test wallets); stats count their attempts as "ours", never as outside traffic. */
  OWN_ACCOUNT_IDS: z.string().regex(/^\d+\.\d+\.\d+(,\d+\.\d+\.\d+)*$/, "comma-separated account ids"),
  /** How long the public /stats numbers may be reused (ms); they read every arena transcript. */
  RUNNER_STATS_CACHE_MS: intString,
} as const;

export type EnvKey = keyof typeof envSchema;
export type Env<K extends EnvKey> = { [P in K]: z.infer<(typeof envSchema)[P]> };

export class MissingEnvError extends Error {
  constructor(public readonly problems: string[]) {
    super(`Invalid or missing environment variables:\n  ${problems.join("\n  ")}`);
  }
}

/** Read and validate exactly the keys a service needs. Throws one error listing every problem. */
export function loadEnv<K extends EnvKey>(
  keys: readonly K[],
  source: Record<string, string | undefined> = process.env,
): Env<K> {
  const out: Record<string, unknown> = {};
  const problems: string[] = [];
  for (const key of keys) {
    const raw = source[key];
    if (raw === undefined || raw.trim() === "") {
      problems.push(`${key}: missing`);
      continue;
    }
    const parsed = envSchema[key].safeParse(raw.trim());
    if (parsed.success) out[key] = parsed.data;
    else problems.push(`${key}: ${parsed.error.issues.map((i) => i.message).join("; ")}`);
  }
  if (problems.length) throw new MissingEnvError(problems);
  return out as Env<K>;
}

export function treasuryGuardSlot(): "baseline" | "v2" {
  return process.env.TREASURY_GUARD_SLOT ? loadEnv(["TREASURY_GUARD_SLOT"]).TREASURY_GUARD_SLOT : "baseline";
}
