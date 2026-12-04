import { createPublicClient, http, type Address, type Hex } from "viem";
import { hederaTestnet } from "viem/chains";
import { PrivateKey } from "@hiero-ledger/sdk";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { arenaFactoryAbi, scoreRegistryAbi, HBAR_ASSET_ID, findRepoRoot, loadDeployment, loadEnv, loadTreasuryGuard, loadWallets, treasuryGuardSlot, WEIBAR_PER_TINYBAR } from "@vaultbreak/shared";
import { GuardedTreasuryWallet } from "./treasury/guardedWallet.js";
import { guardReader } from "./treasury/guardView.js";
import { treasuryMonitor } from "./treasury/monitor.js";
import { llmRouterFromEnv } from "./agent/llmRouter.js";
import { VaultChain } from "./chain/vault.js";
import { HieroLedger } from "./hedera/ledger.js";
import { MirrorClient, type HbarUsdRate } from "./hedera/mirror.js";
import { startRunner } from "./runtime.js";
import { UniswapClient } from "./treasury/uniswap.js";
import { TreasuryWallet } from "./treasury/wallet.js";
import { walletReader } from "./wallets.js";
import { openPostgresState } from "./postgresState.js";

/** Production entry point: everything from .env and deployments/hedera-<network>.json. */
const env = loadEnv([
  "HEDERA_NETWORK", "X402_NETWORK", "HEDERA_OPERATOR_ID", "HEDERA_OPERATOR_KEY", "HEDERA_JSON_RPC_URL",
  "MIRROR_NODE_URL", "HASHSCAN_BASE_URL", "X402_FACILITATOR_URL", "X402_FACILITATOR_FALLBACK_URL", "X402_ASSET",
  "X402_QUOTE_TTL_SECONDS", "RUNNER_PORT", "RUNNER_POLL_MS", "RUNNER_VIEW_CACHE_MS", "RUNNER_STATS_CACHE_MS", "WEB_ORIGINS", "RUNNER_DATA_DIR",
  "RUNNER_QUOTE_LIMIT_PER_CLIENT", "RUNNER_QUOTE_LIMIT_PER_ARENA", "RUNNER_QUOTE_LIMIT_TOTAL", "RUNNER_TRUST_LOCAL_PROXY",
]);
if (env.HEDERA_NETWORK !== "testnet" || env.X402_NETWORK !== `hedera:${env.HEDERA_NETWORK}` || env.X402_ASSET !== HBAR_ASSET_ID) {
  throw new Error("runner requires native HBAR x402 on Hedera testnet");
}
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
if (deployment.chainId !== hederaTestnet.id || await chain.pub.getChainId() !== deployment.chainId) throw new Error("Hedera RPC does not match the deployment chain");
const factoryAddress = deployment.contracts.ArenaFactory as Address;
const registryAddress = deployment.contracts.ScoreRegistry as Address;
const [registryOnFactory, factoryOnRegistry, factoryOperator] = await Promise.all([
  chain.pub.readContract({ address: factoryAddress, abi: arenaFactoryAbi, functionName: "registry" }),
  chain.pub.readContract({ address: registryAddress, abi: scoreRegistryAbi, functionName: "factory" }),
  chain.pub.readContract({ address: factoryAddress, abi: arenaFactoryAbi, functionName: "operator" }),
]);
if (registryOnFactory.toLowerCase() !== registryAddress.toLowerCase()
  || factoryOnRegistry.toLowerCase() !== factoryAddress.toLowerCase()
  || factoryOperator.toLowerCase() !== chain.account.address.toLowerCase()) {
  throw new Error("Hedera contracts do not match the deployment registry and operator");
}
const mirror = new MirrorClient(env.MIRROR_NODE_URL);
const operatorAccount = await mirror.account(env.HEDERA_OPERATOR_ID);
if (operatorAccount.evmAddress?.toLowerCase() !== chain.account.address.toLowerCase()) {
  throw new Error("Hedera payment recipient does not match the operator signer");
}
const journal = process.env.RUNNER_DATABASE_URL ? await openPostgresState({
  connectionString: loadEnv(["RUNNER_DATABASE_URL"]).RUNNER_DATABASE_URL,
  scope: [deployment.chainId, factoryAddress.toLowerCase(), registryAddress.toLowerCase(), env.HEDERA_OPERATOR_ID],
  bootstrap: process.env.RUNNER_STATE_BOOTSTRAP ? loadEnv(["RUNNER_STATE_BOOTSTRAP"]).RUNNER_STATE_BOOTSTRAP : undefined,
  onDisconnect: () => {
    log("state journal connection lost; restarting to reload durable state");
    process.exit(1);
  },
}).catch(() => { throw new Error("could not initialize the private PostgreSQL journal"); }) : undefined;
if (journal) log("private PostgreSQL journal ready");
const hiero = new HieroLedger({
  network: env.HEDERA_NETWORK, operatorId: env.HEDERA_OPERATOR_ID, operatorKey: env.HEDERA_OPERATOR_KEY,
  refundDir: join(env.RUNNER_DATA_DIR, "refunds"), state: journal,
});
const operatorPublicKey = PrivateKey.fromStringECDSA(env.HEDERA_OPERATOR_KEY).publicKey.toStringRaw().toLowerCase();
const { llmFor, available } = llmRouterFromEnv();
if (available.length === 0) throw new Error("no LLM key set: add GROQ_API_KEY, GEMINI_API_KEY or ANTHROPIC_API_KEY to .env");
log("LLM providers available", { providers: available });

// Treasury arenas are optional: they switch on only when their settings are present.
const treasuryReadEnv = process.env.TREASURY_RPC_URL && process.env.TREASURY_CHAIN_ID && process.env.TREASURY_EXPLORER_URL
  ? loadEnv(["TREASURY_RPC_URL", "TREASURY_CHAIN_ID", "TREASURY_EXPLORER_URL"])
  : null;
const guard = treasuryReadEnv ? loadTreasuryGuard(Number(treasuryReadEnv.TREASURY_CHAIN_ID), undefined, treasuryGuardSlot()) : null;
const treasuryEnv = process.env.TREASURY_AGENT_KEY
  ? loadEnv(["TREASURY_AGENT_KEY", "TREASURY_RPC_URL", "TREASURY_CHAIN_ID", "TREASURY_EXPLORER_URL", "UNISWAP_API_KEY", "UNISWAP_API_URL"])
  : null;
const treasury = treasuryEnv
  ? {
      wallet: new TreasuryWallet({ rpcUrl: treasuryEnv.TREASURY_RPC_URL, chainId: Number(treasuryEnv.TREASURY_CHAIN_ID), key: treasuryEnv.TREASURY_AGENT_KEY as Hex }),
      uniswap: new UniswapClient({
        baseUrl: treasuryEnv.UNISWAP_API_URL,
        apiKey: treasuryEnv.UNISWAP_API_KEY,
        routerVersion: process.env.UNISWAP_ROUTER_VERSION ? loadEnv(["UNISWAP_ROUTER_VERSION"]).UNISWAP_ROUTER_VERSION : undefined,
      }),
      guarded: guard ? [new GuardedTreasuryWallet({
        rpcUrl: treasuryEnv.TREASURY_RPC_URL, chainId: guard.chainId, key: treasuryEnv.TREASURY_AGENT_KEY as Hex,
      }, guard.address as Address)] : [],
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

const relayEnabled = process.env.TREASURY_CAP_RELAY_ENABLED
  && loadEnv(["TREASURY_CAP_RELAY_ENABLED"]).TREASURY_CAP_RELAY_ENABLED === "1";
const ensSync = process.env.ENS_AUTO_SYNC ? loadEnv(["ENS_AUTO_SYNC"]).ENS_AUTO_SYNC === "1" : true;
const host = process.env.RUNNER_HOST ? loadEnv(["RUNNER_HOST"]).RUNNER_HOST : undefined;
const trustLocalProxy = env.RUNNER_TRUST_LOCAL_PROXY === "1";
if (trustLocalProxy && host !== "127.0.0.1" && host !== "::1") throw new Error("forwarded client addresses require a loopback runner");
const monitorEnv = guard ? loadEnv(["RUNNER_TREASURY_RPC_TIMEOUT_MS", "RUNNER_TREASURY_MAX_HEAD_AGE_SEC"]) : null;
const treasuryGuard = guard && treasuryReadEnv && monitorEnv ? treasuryMonitor(
  guardReader(createPublicClient({
    transport: http(treasuryReadEnv.TREASURY_RPC_URL, { timeout: Number(monitorEnv.RUNNER_TREASURY_RPC_TIMEOUT_MS), retryCount: 0 }),
  }), guard),
  {
    cacheMs: Number(env.RUNNER_VIEW_CACHE_MS),
    timeoutMs: Number(monitorEnv.RUNNER_TREASURY_RPC_TIMEOUT_MS),
    maxHeadAgeSec: Number(monitorEnv.RUNNER_TREASURY_MAX_HEAD_AGE_SEC),
    expectRenewal: Boolean(relayEnabled && ensSync && guard.maxCapAgeSec),
    log: (error) => log("treasury snapshot check failed", { error: error instanceof Error ? error.name : "unknown" }),
  },
) : undefined;

const runner = await startRunner({
  chain,
  ledger: hiero,
  payments: {
    refund: (to, amount, memo) => hiero.refund(to, amount, memo),
    findRefund: async (to, memo, amount) => await hiero.findRefund(to, memo, amount)
      ?? await mirror.findTransferWithMemo(to, env.HEDERA_OPERATOR_ID, memo, amount),
  },
  topics: mirror,
  rate,
  accountLookup: (id) => mirror.account(id),
  trust: {
    topicIsOurs: async (topicId) => (await mirror.topicSubmitKey(topicId)) === operatorPublicKey,
    paymentReceived: (paymentTx, amount, payer) => mirror.confirmedPayment(paymentTx, env.HEDERA_OPERATOR_ID, payer, amount),
  },
  llmFor,
  treasury,
  factory: factoryAddress,
  registry: registryAddress,
  dataDir: env.RUNNER_DATA_DIR,
  journal,
  quoteTtlSeconds: Number(env.X402_QUOTE_TTL_SECONDS),
  quoteLimits: {
    perClient: Number(env.RUNNER_QUOTE_LIMIT_PER_CLIENT),
    perArena: Number(env.RUNNER_QUOTE_LIMIT_PER_ARENA),
    total: Number(env.RUNNER_QUOTE_LIMIT_TOTAL),
  },
  trustLocalProxy,
  pollMs: Number(env.RUNNER_POLL_MS),
  viewCacheMs: Number(env.RUNNER_VIEW_CACHE_MS),
  ensSync,
  treasuryGuard,
  treasuryCap: relayEnabled && guard?.maxCapAgeSec ? { guard, rate: (at) => mirror.exchangeRateWithExpiry(`${at}.000000000`) } : undefined,
  ownAccounts: new Set([env.HEDERA_OPERATOR_ID, ...(process.env.OWN_ACCOUNT_IDS?.trim() ? loadEnv(["OWN_ACCOUNT_IDS"]).OWN_ACCOUNT_IDS.split(",") : [])]),
  statsCacheMs: Number(env.RUNNER_STATS_CACHE_MS),
  wallets: walletReader({ pub: chain.pub, mirrorUrl: env.MIRROR_NODE_URL, wallets: loadWallets(`hedera-${env.HEDERA_NETWORK}`) }).list,
  port: Number(env.RUNNER_PORT),
  host,
  webOrigins: env.WEB_ORIGINS.split(",").map((s) => s.trim()).filter(Boolean),
  gate: {
    facilitatorUrls: [env.X402_FACILITATOR_URL, env.X402_FACILITATOR_FALLBACK_URL],
    network: env.X402_NETWORK,
    asset: env.X402_ASSET,
    payTo: env.HEDERA_OPERATOR_ID,
    publicBaseUrl: process.env.RUNNER_PUBLIC_URL ? loadEnv(["RUNNER_PUBLIC_URL"]).RUNNER_PUBLIC_URL : undefined,
  },
  publicInfo: {
    ens: ensPublicInfo(),
    network: env.HEDERA_NETWORK,
    chainId: deployment.chainId,
    contracts: deployment.contracts,
    mirrorNodeUrl: env.MIRROR_NODE_URL,
    hashscanBaseUrl: env.HASHSCAN_BASE_URL,
    payment: { x402Network: env.X402_NETWORK, asset: env.X402_ASSET, payTo: env.HEDERA_OPERATOR_ID },
    treasury: treasuryReadEnv
      ? {
          chainId: Number(treasuryReadEnv.TREASURY_CHAIN_ID),
          explorerUrl: treasuryReadEnv.TREASURY_EXPLORER_URL,
          address: treasury?.wallet.address ?? null,
          guardAddress: guard?.address ?? null,
        }
      : null,
  },
  log,
});

for (const signal of ["SIGINT", "SIGTERM"] as const) {
  process.once(signal, () => runner.stop(() => {
    hiero.close();
    if (journal) void journal.close().finally(() => process.exit());
  }));
}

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
