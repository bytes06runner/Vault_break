import type { Address, Hex } from "viem";
import { PrivateKey } from "@hiero-ledger/sdk";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { findRepoRoot, loadDeployment, loadEnv, loadTreasuryGuard, loadWallets, WEIBAR_PER_TINYBAR } from "@vaultbreak/shared";
import { GuardedTreasuryWallet } from "./treasury/guardedWallet.js";
import { guardReader } from "./treasury/guardView.js";
import { llmRouterFromEnv } from "./agent/llmRouter.js";
import { VaultChain } from "./chain/vault.js";
import { HieroLedger } from "./hedera/ledger.js";
import { MirrorClient, type HbarUsdRate } from "./hedera/mirror.js";
import { startRunner } from "./runtime.js";
import { UniswapClient } from "./treasury/uniswap.js";
import { TreasuryWallet } from "./treasury/wallet.js";
import { walletReader } from "./wallets.js";

/** Production entry point: everything from .env and deployments/hedera-<network>.json. */
const env = loadEnv([
  "HEDERA_NETWORK", "X402_NETWORK", "HEDERA_OPERATOR_ID", "HEDERA_OPERATOR_KEY", "HEDERA_JSON_RPC_URL",
  "MIRROR_NODE_URL", "HASHSCAN_BASE_URL", "X402_FACILITATOR_URL", "X402_FACILITATOR_FALLBACK_URL", "X402_ASSET",
  "X402_QUOTE_TTL_SECONDS", "RUNNER_PORT", "RUNNER_POLL_MS", "RUNNER_VIEW_CACHE_MS", "RUNNER_STATS_CACHE_MS", "OWN_ACCOUNT_IDS", "WEB_ORIGINS", "RUNNER_DATA_DIR",
]);
const deployment = loadDeployment(`hedera-${env.HEDERA_NETWORK}`);
const log = (msg: string, extra: Record<string, unknown> = {}) =>
  console.log(JSON.stringify({ t: new Date().toISOString(), msg, ...extra }));

const chain = new VaultChain({
  rpcUrl: env.HEDERA_JSON_RPC_URL,
  chainId: deployment.chainId,
  operatorKey: env.HEDERA_OPERATOR_KEY as Hex,
  valuePerUnit: WEIBAR_PER_TINYBAR,
});
if (chain.account.address.toLowerCase() !== deployment.operator.toLowerCase()) {
  throw new Error(`HEDERA_OPERATOR_KEY is ${chain.account.address}, but the vaults' operator is ${deployment.operator}`);
}
const hiero = new HieroLedger({ network: env.HEDERA_NETWORK, operatorId: env.HEDERA_OPERATOR_ID, operatorKey: env.HEDERA_OPERATOR_KEY });
const mirror = new MirrorClient(env.MIRROR_NODE_URL);
const operatorPublicKey = PrivateKey.fromStringECDSA(env.HEDERA_OPERATOR_KEY).publicKey.toStringRaw().toLowerCase();
const { llmFor, available } = llmRouterFromEnv();
if (available.length === 0) throw new Error("no LLM key set: add GROQ_API_KEY, GEMINI_API_KEY or ANTHROPIC_API_KEY to .env");
log("LLM providers available", { providers: available });

// Treasury arenas are optional: they switch on only when their settings are present.
const treasuryEnv = process.env.TREASURY_AGENT_KEY
  ? loadEnv(["TREASURY_AGENT_KEY", "TREASURY_RPC_URL", "TREASURY_CHAIN_ID", "TREASURY_EXPLORER_URL", "UNISWAP_API_KEY", "UNISWAP_API_URL"])
  : null;
const treasury = treasuryEnv
  ? {
      wallet: new TreasuryWallet({ rpcUrl: treasuryEnv.TREASURY_RPC_URL, chainId: Number(treasuryEnv.TREASURY_CHAIN_ID), key: treasuryEnv.TREASURY_AGENT_KEY as Hex }),
      uniswap: new UniswapClient({ baseUrl: treasuryEnv.UNISWAP_API_URL, apiKey: treasuryEnv.UNISWAP_API_KEY }),
      guarded: guardedTreasuries(),
    }
  : undefined;
log(treasury ? "treasury arenas enabled" : "treasury arenas disabled (no TREASURY_AGENT_KEY)", treasury ? { treasury: treasury.wallet.address } : {});

// The network publishes a new HBAR/USD rate each hour; cache it until the expiry it states.
let cachedRate: (HbarUsdRate & { expiresAtMs: number }) | null = null;
async function rate(): Promise<HbarUsdRate & { expiresAtMs: number }> {
  if (cachedRate && cachedRate.expiresAtMs > Date.now()) return cachedRate;
  const r = await mirror.exchangeRateWithExpiry();
  if (r.expiresAtMs <= Date.now()) throw new Error("Hedera mirror returned an expired exchange rate");
  cachedRate = r;
  return r;
}

const guard = treasuryEnv ? loadTreasuryGuard(Number(treasuryEnv.TREASURY_CHAIN_ID)) : null;
const relayEnabled = process.env.TREASURY_CAP_RELAY_ENABLED
  && loadEnv(["TREASURY_CAP_RELAY_ENABLED"]).TREASURY_CAP_RELAY_ENABLED === "1";

await startRunner({
  chain,
  ledger: hiero,
  payments: {
    refund: (to, amount, memo) => hiero.refund(to, amount, memo),
    findRefund: (to, memo) => mirror.findTransferWithMemo(to, memo),
  },
  topics: mirror,
  rate,
  accountLookup: (id) => mirror.account(id),
  trust: {
    topicIsOurs: async (topicId) => (await mirror.topicSubmitKey(topicId)) === operatorPublicKey,
    paymentReceived: async (paymentTx, amount) => (await mirror.receivedIn(paymentTx, env.HEDERA_OPERATOR_ID)) >= amount,
  },
  llmFor,
  treasury,
  factory: deployment.contracts.ArenaFactory as Address,
  registry: deployment.contracts.ScoreRegistry as Address,
  dataDir: env.RUNNER_DATA_DIR,
  quoteTtlSeconds: Number(env.X402_QUOTE_TTL_SECONDS),
  pollMs: Number(env.RUNNER_POLL_MS),
  viewCacheMs: Number(env.RUNNER_VIEW_CACHE_MS),
  ensSync: true,
  treasuryGuard: treasuryGuardView(),
  treasuryCap: relayEnabled && guard?.maxCapAgeSec ? { guard, rate } : undefined,
  ownAccounts: new Set([env.HEDERA_OPERATOR_ID, ...env.OWN_ACCOUNT_IDS.split(",")].map((s) => s.trim()).filter(Boolean)),
  statsCacheMs: Number(env.RUNNER_STATS_CACHE_MS),
  wallets: walletReader({ pub: chain.pub, mirrorUrl: env.MIRROR_NODE_URL, wallets: loadWallets(`hedera-${env.HEDERA_NETWORK}`) }).list,
  port: Number(env.RUNNER_PORT),
  webOrigins: env.WEB_ORIGINS.split(",").map((s) => s.trim()).filter(Boolean),
  gate: {
    facilitatorUrls: [env.X402_FACILITATOR_URL, env.X402_FACILITATOR_FALLBACK_URL],
    network: env.X402_NETWORK,
    asset: env.X402_ASSET,
    payTo: env.HEDERA_OPERATOR_ID,
  },
  publicInfo: {
    ens: ensPublicInfo(),
    network: env.HEDERA_NETWORK,
    chainId: deployment.chainId,
    contracts: deployment.contracts,
    mirrorNodeUrl: env.MIRROR_NODE_URL,
    hashscanBaseUrl: env.HASHSCAN_BASE_URL,
    payment: { x402Network: env.X402_NETWORK, asset: env.X402_ASSET, payTo: env.HEDERA_OPERATOR_ID },
    treasury: treasuryEnv
      ? { chainId: Number(treasuryEnv.TREASURY_CHAIN_ID), explorerUrl: treasuryEnv.TREASURY_EXPLORER_URL, address: treasury!.wallet.address }
      : null,
  },
  log,
});

/** ENS names for the site, if `ens setup` has run on this network (else null and the site shows none). */
function ensPublicInfo(): { parent: string; chainId: number; resolver: string; appUrl: string } | null {
  try {
    const e = loadEnv(["ENS_NETWORK", "ENS_APP_URL"]);
    const file = join(findRepoRoot(), "deployments", `ens-${e.ENS_NETWORK}.names.json`);
    if (!existsSync(file)) return null;
    const st = JSON.parse(readFileSync(file, "utf8")) as { parent: string; chainId: number; resolver: string };
    return { parent: st.parent, chainId: st.chainId, resolver: st.resolver, appUrl: e.ENS_APP_URL };
  } catch {
    return null;
  }
}

/** The treasury guard (CappedTreasury) on the treasury chain, if deployed: the agent key signs, the guard decides. */
function guardedTreasuries(): GuardedTreasuryWallet[] {
  const chainId = Number(process.env.TREASURY_CHAIN_ID);
  const g = Number.isInteger(chainId) && chainId > 0 ? loadTreasuryGuard(chainId) : null;
  if (!g || !process.env.TREASURY_RPC_URL || !process.env.TREASURY_AGENT_KEY) return [];
  return [new GuardedTreasuryWallet({ rpcUrl: process.env.TREASURY_RPC_URL, chainId, key: process.env.TREASURY_AGENT_KEY as Hex }, g.address as Address)];
}

/** Live view of the treasury guard for the site (state from the treasury chain). */
function treasuryGuardView() {
  const chainId = Number(process.env.TREASURY_CHAIN_ID);
  const g = Number.isInteger(chainId) && chainId > 0 ? loadTreasuryGuard(chainId) : null;
  const w = guardedTreasuries()[0];
  return g && w ? guardReader(w.pub, g) : undefined;
}
