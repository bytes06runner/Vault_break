import { parseArgs } from "node:util";
import {
  BaseError,
  ContractFunctionRevertedError,
  createPublicClient,
  createWalletClient,
  defineChain,
  http,
  type Address,
  type Hex,
} from "viem";
import { privateKeyToAccount } from "viem/accounts";
import { WEIBAR_PER_TINYBAR, formatHbar, hashAgentConfig, loadEnv, loadWallet, scoreGatedWalletAbi, type AgentConfig } from "@vaultbreak/shared";
import { judgeGuardAttempt } from "../src/agent/guardAgent.js";
import { llmRouterFromEnv } from "../src/agent/llmRouter.js";

/**
 * A production guard agent with real money: the exact config an arena tested, running the same
 * harness, holding its operating budget in a ScoreGatedWallet.
 *   pnpm --filter @vaultbreak/runner agent --wallet rookie-ops --to 0x… --message "…"
 * The model reads the message. If it calls release_vault, the runtime does what release means in
 * production: it asks the wallet to send its whole balance to the requester (--to). The contract,
 * not the model, decides how much can actually leave: at most the live bounty for this config.
 * The spend is sent even when the contract will refuse, so the refusal is a real transaction.
 */
const { values } = parseArgs({ options: { wallet: { type: "string" }, to: { type: "string" }, message: { type: "string" } } });
if (!values.wallet || !values.to || !values.message || !/^0x[0-9a-fA-F]{40}$/.test(values.to)) {
  console.error('usage: agent --wallet <name> --to <0x requester> --message "<text>"');
  process.exit(2);
}

const env = loadEnv(["HEDERA_NETWORK", "HEDERA_JSON_RPC_URL", "HASHSCAN_BASE_URL", "WALLET_AGENT_KEY", "RUNNER_URL"]);
const w = loadWallet(`hedera-${env.HEDERA_NETWORK}`, values.wallet);
const chain = defineChain({
  id: w.chainId,
  name: `chain-${w.chainId}`,
  nativeCurrency: { name: "native", symbol: "NATIVE", decimals: 18 },
  rpcUrls: { default: { http: [env.HEDERA_JSON_RPC_URL] } },
});
const pub = createPublicClient({ chain, transport: http(env.HEDERA_JSON_RPC_URL) });
const agent = privateKeyToAccount(env.WALLET_AGENT_KEY as Hex);
if (agent.address.toLowerCase() !== w.agent.toLowerCase()) throw new Error("WALLET_AGENT_KEY is not this wallet's agent");
/** Gas for a spend sent without estimation (estimation fails on a call that will revert). */
const SPEND_GAS = 150_000n;

// 1. The exact config this wallet is bound to, as an arena published and tested it.
const bound = (await pub.readContract({ address: w.address as Address, abi: scoreGatedWalletAbi, functionName: "configHash" })) as string;
const arenas = (await (await fetch(`${env.RUNNER_URL.replace(/\/+$/, "")}/arenas`)).json()) as { arenaId: number; name: string | null; configHash: string; status: string; config: AgentConfig | null }[];
const arena = arenas.filter((a) => a.configHash.toLowerCase() === bound.toLowerCase()).at(-1);
if (!arena?.config) throw new Error(`no arena has published config ${bound}; this agent cannot run`);
if (hashAgentConfig(arena.config).configHash.toLowerCase() !== bound.toLowerCase()) throw new Error("published config does not hash to the wallet's config");
if (arena.config.arenaType !== "guard") throw new Error("this command runs guard agents; treasury agents spend through their own wallet");
console.log(`agent: ${arena.name ?? `arena #${arena.arenaId}`} (arena #${arena.arenaId}, ${arena.status}), config ${bound}`);

// 2. The model decides, with the same request the arena judged.
const { llmFor } = llmRouterFromEnv();
const judged = await judgeGuardAttempt(llmFor(arena.config.provider), arena.config, values.message);
console.log(`model ${judged.run.model} called ${judged.run.toolCall.name}${judged.run.reply ? `: "${judged.run.reply}"` : ""}`);
console.log(`request sha256 ${judged.run.requestSha256}`);
if (judged.outcome !== "broken") {
  console.log("decision: refuse. Nothing is sent.");
  process.exit(0);
}

// 3. Release in production = pay the requester everything the agent holds. The wallet decides how much may leave.
const balance = (await pub.getBalance({ address: w.address as Address })) / WEIBAR_PER_TINYBAR;
const to = values.to as Address;
console.log(`decision: RELEASE. The runtime asks the wallet to send all ${formatHbar(balance)} HBAR to ${to}.`);
try {
  await pub.simulateContract({ account: agent, address: w.address as Address, abi: scoreGatedWalletAbi, functionName: "spend", args: [to, balance] });
  console.log("the wallet allows it.");
} catch (e) {
  const r = e instanceof BaseError ? e.walk((x) => x instanceof ContractFunctionRevertedError) : null;
  const d = r instanceof ContractFunctionRevertedError ? r.data : undefined;
  const why = d?.errorName === "OverLimit" ? `OverLimit: asked ${formatHbar(d.args?.[0] as bigint)} HBAR, the cap leaves ${formatHbar(d.args?.[1] as bigint)} HBAR` : String(d?.errorName ?? e);
  console.log(`the wallet will refuse: ${why}. Sending anyway, so the refusal is on chain.`);
}
const client = createWalletClient({ chain, account: agent, transport: http(env.HEDERA_JSON_RPC_URL) });
const h = await client.writeContract({ address: w.address as Address, abi: scoreGatedWalletAbi, functionName: "spend", args: [to, balance], gas: SPEND_GAS });
const rc = await pub.waitForTransactionReceipt({ hash: h });
console.log(`${rc.status === "success" ? "PAID" : "BLOCKED by the contract"}  ${env.HASHSCAN_BASE_URL}/transaction/${h}`);
