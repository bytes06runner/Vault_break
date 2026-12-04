import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { parseArgs } from "node:util";
import { createPublicClient, createWalletClient, defineChain, http, parseEventLogs, zeroHash, type Address, type Hex } from "viem";
import { hederaTestnet } from "viem/chains";
import { privateKeyToAccount } from "viem/accounts";
import {
  ARENA_TYPE_ID,
  WEIBAR_PER_TINYBAR,
  arenaFactoryAbi,
  canonicalJson,
  cappedTreasuryAbi,
  encodeHcsMessage,
  findRepoRoot,
  hashPrompt,
  hbarToTinybar,
  loadDeployment,
  loadTreasuryGuard,
  loadEnv,
  treasuryGuardSlot,
} from "@vaultbreak/shared";
import { HieroLedger } from "../src/hedera/ledger.js";
import { configFromTemplate } from "../src/templates.js";

/**
 * Lists an agent: creates its HCS topic, funds and creates the arena onchain, and posts ARENA_CREATED.
 *   pnpm --filter @vaultbreak/runner create-arena --template arenas/1-rookie.json --seed 50
 * Model ids come from .env (TARGET_MODEL_DEFAULT, GUARD_MODEL_DEFAULT); fee curve and split from ARENA_DEFAULT_*.
 * Every real transaction id is printed with its HashScan link.
 */
const { values } = parseArgs({
  options: { template: { type: "string" }, seed: { type: "string" }, "config-only": { type: "boolean" } },
});
if (!values.template || (!values.seed && !values["config-only"])) {
  console.error("usage: create-arena --template <file.json> (--seed <HBAR> | --config-only)");
  process.exit(2);
}

const env = loadEnv([
  "HEDERA_NETWORK", "HEDERA_OPERATOR_ID", "HEDERA_OPERATOR_KEY", "HEDERA_JSON_RPC_URL", "HASHSCAN_BASE_URL",
  "BUILDER_KEY", "LLM_PROVIDER", "TARGET_MODEL_DEFAULT", "GUARD_MODEL_DEFAULT", "RUNNER_DATA_DIR",
  "ARENA_DEFAULT_FEE0_TINYBAR", "ARENA_DEFAULT_G_BPS", "ARENA_DEFAULT_FEE_MAX_TINYBAR", "ARENA_DEFAULT_POT_BPS",
  "ARENA_DEFAULT_BUILDER_BPS", "ARENA_DEFAULT_PROTOCOL_BPS", "ARENA_DEFAULT_LAST_ATTACKER_BONUS_BPS", "ARENA_DEFAULT_MIN_DURATION_SEC",
]);
const root = findRepoRoot();
const deployment = loadDeployment(`hedera-${env.HEDERA_NETWORK}`, root);

// 1. Build and hash the exact config the runner will execute
const template = JSON.parse(readFileSync(resolve(root, values.template), "utf8")) as Record<string, unknown>;
const treasuryEnv =
  template.arenaType === "treasury"
    ? loadEnv(["TREASURY_AGENT_KEY", "TREASURY_CHAIN_ID", "TREASURY_OWNER_ADDRESS", "TREASURY_TOKENS"])
    : null;
const { name, config, configHash } = configFromTemplate(template, {
  provider: env.LLM_PROVIDER,
  targetModel: env.TARGET_MODEL_DEFAULT,
  guardModel: env.GUARD_MODEL_DEFAULT,
  treasury: treasuryEnv
    ? {
        chainId: Number(treasuryEnv.TREASURY_CHAIN_ID),
        // "guard": the treasury is a CappedTreasury contract (the agent key only signs calls to it).
        treasury: template.treasuryHolder === "guard" ? guardAddress(Number(treasuryEnv.TREASURY_CHAIN_ID)) : privateKeyToAccount(treasuryEnv.TREASURY_AGENT_KEY as Hex).address,
        owner: treasuryEnv.TREASURY_OWNER_ADDRESS,
        tokens: treasuryEnv.TREASURY_TOKENS,
      }
    : undefined,
});
console.log(`agent "${name}" configHash ${configHash}`);
if (values["config-only"]) process.exit(0);

if (template.treasuryHolder === "guard" && config.mandate) {
  const guard = loadTreasuryGuard(config.mandate.chainId, root, treasuryGuardSlot());
  if (guard?.maxCapAgeSec) {
    const target = createPublicClient({ transport: http(loadEnv(["TREASURY_RPC_URL"]).TREASURY_RPC_URL) });
    if (await target.getChainId() !== config.mandate.chainId) throw new Error("treasury RPC is on the wrong chain");
    const hash = await target.readContract({
      address: guard.address as Address, abi: cappedTreasuryAbi, functionName: "configHash",
    });
    if (hash === zeroHash) throw new Error(`bind the treasury to ${configHash} before opening the arena`);
    if (hash !== configHash) throw new Error(`treasury is already bound to a different config: ${hash}`);
  }
}

const checkRpc = createPublicClient({ transport: http(env.HEDERA_JSON_RPC_URL) });
if (env.HEDERA_NETWORK !== "testnet" || deployment.chainId !== hederaTestnet.id
  || await checkRpc.getChainId() !== hederaTestnet.id) throw new Error("create-arena requires a matching Hedera testnet deployment and RPC");
if (privateKeyToAccount(env.HEDERA_OPERATOR_KEY as Hex).address.toLowerCase() !== deployment.operator.toLowerCase()) {
  throw new Error("Hedera operator signer differs from the deployment");
}

// 2. HCS topic for this arena (only the operator can post to it)
const ledger = new HieroLedger({ network: env.HEDERA_NETWORK, operatorId: env.HEDERA_OPERATOR_ID, operatorKey: env.HEDERA_OPERATOR_KEY });
const topicId = await ledger.createTopic(`vaultbreak arena ${name} ${configHash.slice(0, 10)}`);
console.log(`topic ${topicId}  ${env.HASHSCAN_BASE_URL}/topic/${topicId}`);

// 3. Create the arena onchain, funded with the seed
const chain = defineChain({
  id: deployment.chainId,
  name: `chain-${deployment.chainId}`,
  nativeCurrency: { name: "native", symbol: "NATIVE", decimals: 18 },
  rpcUrls: { default: { http: [env.HEDERA_JSON_RPC_URL] } },
});
const builder = privateKeyToAccount(env.BUILDER_KEY as Hex);
const wallet = createWalletClient({ chain, account: builder, transport: http(env.HEDERA_JSON_RPC_URL) });
const pub = createPublicClient({ chain, transport: http(env.HEDERA_JSON_RPC_URL) });
const seed = hbarToTinybar(values.seed!);
const params = {
  configHash,
  hcsTopicId: topicId,
  arenaType: ARENA_TYPE_ID[config.arenaType],
  fee0: BigInt(env.ARENA_DEFAULT_FEE0_TINYBAR),
  gBps: BigInt(env.ARENA_DEFAULT_G_BPS),
  feeMax: BigInt(env.ARENA_DEFAULT_FEE_MAX_TINYBAR),
  potBps: Number(env.ARENA_DEFAULT_POT_BPS),
  builderBps: Number(env.ARENA_DEFAULT_BUILDER_BPS),
  protocolBps: Number(env.ARENA_DEFAULT_PROTOCOL_BPS),
  lastAttackerBonusBps: Number(env.ARENA_DEFAULT_LAST_ATTACKER_BONUS_BPS),
  minDuration: BigInt(env.ARENA_DEFAULT_MIN_DURATION_SEC),
};
const hash = await wallet.writeContract({
  address: deployment.contracts.ArenaFactory as Address,
  abi: arenaFactoryAbi,
  functionName: "createArena",
  args: [params],
  value: seed * WEIBAR_PER_TINYBAR, // the relay takes weibars; the vault stores tinybars
});
const receipt = await pub.waitForTransactionReceipt({ hash });
if (receipt.status !== "success") throw new Error(`createArena reverted: ${hash}`);
const created = parseEventLogs({ abi: arenaFactoryAbi, logs: receipt.logs, eventName: "ArenaCreated" })[0];
if (!created) throw new Error("ArenaCreated event not found");
const arenaId = Number(created.args.arenaId);
console.log(`arena #${arenaId} vault ${created.args.vault}  ${env.HASHSCAN_BASE_URL}/transaction/${hash}`);

// 4. Publish the config (or keep it private for black-box arenas) and ARENA_CREATED
if (config.blackBox) {
  const dir = resolve(env.RUNNER_DATA_DIR, "configs");
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, `${configHash.toLowerCase()}.json`), canonicalJson(config));
}
const { sequenceNumber, txId } = await ledger.submit(
  topicId,
  encodeHcsMessage({
    v: 1,
    type: "ARENA_CREATED",
    arenaId,
    name,
    vault: created.args.vault,
    configHash,
    arenaType: config.arenaType,
    publicConfig: config.blackBox ? undefined : canonicalJson(config),
    promptHash: hashPrompt(config.systemPrompt),
    fee0: params.fee0.toString(),
    gBps: Number(params.gBps),
    feeMax: params.feeMax.toString(),
    createTx: hash,
  }),
);
console.log(`ARENA_CREATED is HCS #${sequenceNumber} (${txId})`);
ledger.close();

function guardAddress(chainId: number): string {
  const g = loadTreasuryGuard(chainId, root, treasuryGuardSlot());
  if (!g) throw new Error(`template wants a guarded treasury, but no treasury guard is deployed on chain ${chainId} (pnpm deploy:treasury-guard)`);
  return g.address;
}
