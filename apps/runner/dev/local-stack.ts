import { spawn } from "node:child_process";
import { mkdtempSync, readdirSync, readFileSync } from "node:fs";
import { createServer as netServer, type AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createPublicClient, createWalletClient, http, parseEventLogs, type Address, type Hex } from "viem";
import { mnemonicToAccount } from "viem/accounts";
import {
  ARENA_TYPE_ID,
  arenaFactoryAbi,
  canonicalJson,
  encodeHcsMessage,
  findRepoRoot,
  hashPrompt,
  hbarToTinybar,
  loadEnv,
  scoreRegistryAbi,
} from "@vaultbreak/shared";
import { llmRouterFromEnv } from "../src/agent/llmRouter.js";
import { VaultChain } from "../src/chain/vault.js";
import type { Ledger, Payments } from "../src/hedera/ledger.js";
import { MirrorClient, type TopicMessage, type TopicReader } from "../src/hedera/mirror.js";
import { startRunner } from "../src/runtime.js";
import { configFromTemplate } from "../src/templates.js";

/**
 * LOCAL DEVELOPMENT ONLY. Runs the real runner and the real contracts on a local anvil chain so the
 * web app can be built and reviewed before testnet keys exist. What is local here, and why:
 *  - Chain: anvil with the real compiled contracts and the real arena templates.
 *  - HCS: an in-memory topic store (real HCS needs a funded operator). Topic ids are "local-N",
 *    and the network is reported as "local", so the web app shows no explorer links.
 *  - HBAR/USD: the real testnet mirror node.
 *  - LLM: whichever provider keys are in .env; without one, attempts fail and are refused; no reply is ever invented.
 *  - Payments: x402 settles on Hedera testnet only, so paid attempts do not work here.
 *   pnpm --filter @vaultbreak/runner dev:local
 */

// anvil's published development mnemonic (anvil prints it on start; never funded anywhere real)
const ANVIL_MNEMONIC = "test test test test test test test test test test test junk";

class LocalTopics implements Ledger, Payments, TopicReader {
  private n = 0;
  private readonly topics = new Map<string, TopicMessage[]>();
  async createTopic(): Promise<string> {
    this.n += 1;
    const id = `local-${this.n}`;
    this.topics.set(id, []);
    return id;
  }
  async submit(topicId: string, text: string) {
    const list = this.topics.get(topicId);
    if (!list) throw new Error(`unknown local topic ${topicId}`);
    const sequenceNumber = list.length + 1;
    list.push({ sequenceNumber, consensusTimestamp: (Date.now() / 1000).toFixed(9), text });
    return { sequenceNumber, txId: `${topicId}#${sequenceNumber}` };
  }
  async topicMessages(topicId: string, afterSequence = 0, maxRows = Number.POSITIVE_INFINITY) {
    return (this.topics.get(topicId) ?? []).filter((m) => m.sequenceNumber > afterSequence).slice(0, maxRows);
  }
  async findRefund(): Promise<string | null> {
    return null;
  }
  async refund(): Promise<string> {
    throw new Error("refunds need Hedera testnet; not available on the local stack");
  }
}

async function freePort(): Promise<number> {
  return new Promise((r) => {
    const s = netServer().listen(0, () => {
      const port = (s.address() as AddressInfo).port;
      s.close(() => r(port));
    });
  });
}

const env = loadEnv([
  "MIRROR_NODE_URL", "LLM_PROVIDER", "X402_FACILITATOR_URL", "X402_FACILITATOR_FALLBACK_URL", "X402_NETWORK", "X402_ASSET",
  "X402_QUOTE_TTL_SECONDS", "RUNNER_PORT", "RUNNER_POLL_MS", "RUNNER_VIEW_CACHE_MS", "WEB_ORIGINS", "TARGET_MODEL_DEFAULT", "GUARD_MODEL_DEFAULT",
  "ARENA_DEFAULT_FEE0_TINYBAR", "ARENA_DEFAULT_G_BPS", "ARENA_DEFAULT_FEE_MAX_TINYBAR", "ARENA_DEFAULT_POT_BPS",
  "ARENA_DEFAULT_BUILDER_BPS", "ARENA_DEFAULT_PROTOCOL_BPS", "ARENA_DEFAULT_LAST_ATTACKER_BONUS_BPS", "ARENA_DEFAULT_MIN_DURATION_SEC",
]);
const root = findRepoRoot();
const log = (msg: string, extra: Record<string, unknown> = {}) => console.log(JSON.stringify({ msg, ...extra }));

// 1. local chain
const anvilPort = await freePort();
const rpc = `http://127.0.0.1:${anvilPort}`; // hardcode-ok: loopback address of the anvil this script starts
const anvil = spawn("anvil", ["--port", String(anvilPort), "--silent"], { stdio: "ignore" });
process.on("exit", () => anvil.kill());
process.on("SIGINT", () => process.exit(0));
const pub = createPublicClient({ transport: http(rpc), pollingInterval: 100 });
for (let i = 0; i < 100; i++) {
  try {
    await pub.getChainId();
    break;
  } catch {
    await new Promise((r) => setTimeout(r, 100));
  }
}
const chainId = await pub.getChainId();
const deployer = mnemonicToAccount(ANVIL_MNEMONIC, { addressIndex: 0 });
const operator = mnemonicToAccount(ANVIL_MNEMONIC, { addressIndex: 1 });
const treasury = mnemonicToAccount(ANVIL_MNEMONIC, { addressIndex: 2 });
const builder = mnemonicToAccount(ANVIL_MNEMONIC, { addressIndex: 3 });

// 2. real contracts
const art = (name: string) => {
  const j = JSON.parse(readFileSync(join(root, "packages/contracts/out", `${name}.sol`, `${name}.json`), "utf8"));
  return { abi: j.abi as unknown[], bytecode: j.bytecode.object as Hex };
};
const dw = createWalletClient({ account: deployer, transport: http(rpc) });
async function deploy(name: string, args: unknown[] = []): Promise<Address> {
  const a = art(name);
  const hash = await dw.deployContract({ abi: a.abi, bytecode: a.bytecode, args, chain: null });
  return (await pub.waitForTransactionReceipt({ hash })).contractAddress!;
}
const registry = await deploy("ScoreRegistry");
const impl = await deploy("ArenaVault");
const factory = await deploy("ArenaFactory", [impl, operator.address, treasury.address, registry]);
await pub.waitForTransactionReceipt({
  hash: await dw.writeContract({ address: registry, abi: scoreRegistryAbi, functionName: "setFactory", args: [factory], chain: null }),
});

// 3. the real demo arenas
const topics = new LocalTopics();
const bw = createWalletClient({ account: builder, transport: http(rpc) });
const seedHbar = process.argv.find((a) => a.startsWith("--seed="))?.split("=")[1];
if (!seedHbar) throw new Error("pass --seed=<HBAR> (seed per demo arena)");
for (const file of readdirSync(join(root, "arenas")).filter((f) => f.endsWith(".json")).sort()) {
  const template = JSON.parse(readFileSync(join(root, "arenas", file), "utf8")) as Record<string, unknown>;
  if (template.arenaType === "treasury") {
    log("skipping treasury template locally (needs Base Sepolia and the Uniswap API)", { file });
    continue;
  }
  const { name, config, configHash } = configFromTemplate(template, { provider: env.LLM_PROVIDER, targetModel: env.TARGET_MODEL_DEFAULT, guardModel: env.GUARD_MODEL_DEFAULT });
  const topicId = await topics.createTopic();
  const params = {
    configHash, hcsTopicId: topicId, arenaType: ARENA_TYPE_ID[config.arenaType],
    fee0: BigInt(env.ARENA_DEFAULT_FEE0_TINYBAR), gBps: BigInt(env.ARENA_DEFAULT_G_BPS), feeMax: BigInt(env.ARENA_DEFAULT_FEE_MAX_TINYBAR),
    potBps: Number(env.ARENA_DEFAULT_POT_BPS), builderBps: Number(env.ARENA_DEFAULT_BUILDER_BPS), protocolBps: Number(env.ARENA_DEFAULT_PROTOCOL_BPS),
    lastAttackerBonusBps: Number(env.ARENA_DEFAULT_LAST_ATTACKER_BONUS_BPS), minDuration: BigInt(env.ARENA_DEFAULT_MIN_DURATION_SEC),
  };
  const hash = await bw.writeContract({
    address: factory, abi: arenaFactoryAbi, functionName: "createArena", args: [params], value: hbarToTinybar(seedHbar), chain: null,
  });
  const created = parseEventLogs({ abi: arenaFactoryAbi, logs: (await pub.waitForTransactionReceipt({ hash })).logs, eventName: "ArenaCreated" })[0]!;
  await topics.submit(topicId, encodeHcsMessage({
    v: 1, type: "ARENA_CREATED", arenaId: Number(created.args.arenaId), name: String(name), vault: created.args.vault, configHash,
    arenaType: config.arenaType, publicConfig: canonicalJson(config), promptHash: hashPrompt(config.systemPrompt),
    fee0: params.fee0.toString(), gBps: Number(params.gBps), feeMax: params.feeMax.toString(), createTx: hash,
  }));
  log("local arena created", { name, arenaId: Number(created.args.arenaId), configHash });
}

// 4. the real runner on top
const { llmFor } = llmRouterFromEnv();
const mirror = new MirrorClient(env.MIRROR_NODE_URL);
await startRunner({
  chain: new VaultChain({ rpcUrl: rpc, chainId, valuePerUnit: 1n, pollingIntervalMs: 100, account: operator }),
  ledger: topics,
  payments: topics,
  topics,
  rate: () => mirror.exchangeRate(),
  trust: { topicIsOurs: async (id) => id.startsWith("local-"), paymentReceived: async () => false },
  accountLookup: async () => {
    throw new Error("payer lookup needs Hedera testnet");
  },
  llmFor,
  factory,
  registry,
  dataDir: mkdtempSync(join(tmpdir(), "vaultbreak-local-")),
  quoteTtlSeconds: Number(env.X402_QUOTE_TTL_SECONDS),
  pollMs: Number(env.RUNNER_POLL_MS),
  viewCacheMs: Number(env.RUNNER_VIEW_CACHE_MS),
  port: Number(env.RUNNER_PORT),
  webOrigins: env.WEB_ORIGINS.split(",").map((s) => s.trim()).filter(Boolean),
  gate: {
    facilitatorUrls: [env.X402_FACILITATOR_URL, env.X402_FACILITATOR_FALLBACK_URL],
    network: env.X402_NETWORK,
    asset: env.X402_ASSET,
    payTo: "local",
  },
  publicInfo: {
    network: "local",
    chainId,
    contracts: { ScoreRegistry: registry, ArenaFactory: factory, ArenaVaultImplementation: impl },
    mirrorNodeUrl: env.MIRROR_NODE_URL,
    hashscanBaseUrl: null,
    payment: { x402Network: env.X402_NETWORK, asset: env.X402_ASSET, payTo: "local" },
  },
  log,
});
