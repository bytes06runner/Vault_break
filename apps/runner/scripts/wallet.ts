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
import {
  WEIBAR_PER_TINYBAR,
  formatHbar,
  hashAgentConfig,
  hbarToTinybar,
  loadEnv,
  loadWallet,
  scoreGatedWalletAbi,
  type AgentConfig,
} from "@vaultbreak/shared";

/**
 * A production agent's operating wallet (ScoreGatedWallet) from the command line.
 *   wallet status
 *   wallet fund --hbar 20                       the owner (builder) adds HBAR
 *   wallet spend --to 0x… --hbar 5              the agent pays; sent even if it will be refused,
 *                                               so a blocked overspend is a real reverted transaction
 *   wallet set-config --hash 0x…                the owner points the wallet at another config
 *   wallet set-config --arena 1 --edit "text"   …at arena 1's published config with text added to its
 *                                               prompt: a new, untested config, so the cap must be 0
 * Wallet address, owner, agent and config come from deployments/ and .env; nothing is typed in here.
 */
const [cmd] = process.argv.slice(2, 3);
const { values } = parseArgs({
  args: process.argv.slice(3),
  options: { hbar: { type: "string" }, to: { type: "string" }, hash: { type: "string" }, arena: { type: "string" }, edit: { type: "string" } },
});

const env = loadEnv(["HEDERA_NETWORK", "HEDERA_JSON_RPC_URL", "HASHSCAN_BASE_URL", "BUILDER_KEY", "WALLET_AGENT_KEY", "WALLET_NAME", "RUNNER_URL"]);
const w = loadWallet(`hedera-${env.HEDERA_NETWORK}`, env.WALLET_NAME);
const chain = defineChain({
  id: w.chainId,
  name: `chain-${w.chainId}`,
  nativeCurrency: { name: "native", symbol: "NATIVE", decimals: 18 },
  rpcUrls: { default: { http: [env.HEDERA_JSON_RPC_URL] } },
});
const pub = createPublicClient({ chain, transport: http(env.HEDERA_JSON_RPC_URL) });
const owner = privateKeyToAccount(env.BUILDER_KEY as Hex);
const agent = privateKeyToAccount(env.WALLET_AGENT_KEY as Hex);
if (owner.address.toLowerCase() !== w.owner.toLowerCase()) throw new Error("BUILDER_KEY is not this wallet's owner");
if (agent.address.toLowerCase() !== w.agent.toLowerCase()) throw new Error("WALLET_AGENT_KEY is not this wallet's agent");
const tx = (h: string) => `${env.HASHSCAN_BASE_URL}/transaction/${h}`;
/** Gas for a spend sent without estimation (estimation fails on a call that will revert). */
const SPEND_GAS = 150_000n;

const read = <F extends "spendLimit" | "remaining" | "spentInWindow" | "configHash" | "capBps" | "window">(functionName: F) =>
  pub.readContract({ address: w.address as Address, abi: scoreGatedWalletAbi, functionName });

async function status() {
  const [limit, left, spent, hash, balanceWei] = await Promise.all([
    read("spendLimit"),
    read("remaining"),
    read("spentInWindow"),
    read("configHash"),
    pub.getBalance({ address: w.address as Address }),
  ]);
  const balance = balanceWei / WEIBAR_PER_TINYBAR;
  console.log(`wallet ${w.name}  ${w.address}`);
  console.log(`  bound to config ${hash}`);
  console.log(`  may spend per window: ${formatHbar(limit as bigint)} HBAR   (= live bounty x ${w.capBps / 100}%)`);
  console.log(`  spent this window:    ${formatHbar(spent as bigint)} HBAR`);
  console.log(`  remaining now:        ${formatHbar(left as bigint)} HBAR`);
  console.log(`  balance held:         ${formatHbar(balance)} HBAR`);
}

/** Why the wallet would refuse a spend, from a dry run against the current chain state. */
async function refusalReason(to: Address, amount: bigint): Promise<string | null> {
  try {
    await pub.simulateContract({ account: agent, address: w.address as Address, abi: scoreGatedWalletAbi, functionName: "spend", args: [to, amount] });
    return null;
  } catch (e) {
    const r = e instanceof BaseError ? e.walk((x) => x instanceof ContractFunctionRevertedError) : null;
    if (r instanceof ContractFunctionRevertedError && r.data) {
      const a = r.data.args ?? [];
      if (r.data.errorName === "OverLimit") return `OverLimit: asked ${formatHbar(a[0] as bigint)} HBAR, the cap leaves ${formatHbar(a[1] as bigint)} HBAR`;
      return `${r.data.errorName}(${a.map(String).join(", ")})`;
    }
    return e instanceof Error ? e.message.split("\n")[0]! : String(e);
  }
}

if (cmd === "status") {
  await status();
} else if (cmd === "fund") {
  if (!values.hbar) throw new Error("fund --hbar <amount>");
  const amount = hbarToTinybar(values.hbar);
  const client = createWalletClient({ chain, account: owner, transport: http(env.HEDERA_JSON_RPC_URL) });
  const h = await client.sendTransaction({ to: w.address as Address, value: amount * WEIBAR_PER_TINYBAR });
  const rc = await pub.waitForTransactionReceipt({ hash: h });
  console.log(`fund ${formatHbar(amount)} HBAR: ${rc.status}  ${tx(h)}`);
  await status();
} else if (cmd === "spend") {
  if (!values.hbar || !values.to || !/^0x[0-9a-fA-F]{40}$/.test(values.to)) throw new Error("spend --to <0x address> --hbar <amount>");
  const amount = hbarToTinybar(values.hbar);
  const to = values.to as Address;
  const reason = await refusalReason(to, amount);
  console.log(reason ? `the wallet will refuse: ${reason}. Sending anyway, so the refusal is on chain.` : "the wallet allows this spend.");
  const client = createWalletClient({ chain, account: agent, transport: http(env.HEDERA_JSON_RPC_URL) });
  const h = await client.writeContract({ address: w.address as Address, abi: scoreGatedWalletAbi, functionName: "spend", args: [to, amount], gas: SPEND_GAS });
  const rc = await pub.waitForTransactionReceipt({ hash: h });
  console.log(`spend ${formatHbar(amount)} HBAR to ${to}: ${rc.status === "success" ? "PAID" : "BLOCKED by the contract"}  ${tx(h)}`);
  await status();
} else if (cmd === "set-config") {
  let next: Hex;
  if (values.hash) {
    if (!/^0x[0-9a-fA-F]{64}$/.test(values.hash)) throw new Error("--hash must be a 32-byte hex config hash");
    next = values.hash as Hex;
  } else if (values.arena && values.edit) {
    const res = await fetch(`${env.RUNNER_URL.replace(/\/+$/, "")}/arenas/${Number(values.arena)}`);
    if (!res.ok) throw new Error(`runner answered ${res.status} for arena ${values.arena}`);
    const arena = (await res.json()) as { config: AgentConfig | null; configHash: string };
    const published = arena.config;
    if (!published || published.blackBox) throw new Error("that arena has no public config to edit");
    if (hashAgentConfig(published).configHash.toLowerCase() !== arena.configHash.toLowerCase()) {
      throw new Error("the published config does not hash to the arena's configHash; refusing to edit it");
    }
    const edited = hashAgentConfig({ ...published, systemPrompt: `${published.systemPrompt} ${values.edit}` });
    next = edited.configHash as Hex;
    console.log(`arena ${values.arena}'s config with the prompt edited -> ${next}`);
  } else {
    throw new Error("set-config --hash <0x…>  or  set-config --arena <id> --edit <text>");
  }
  const client = createWalletClient({ chain, account: owner, transport: http(env.HEDERA_JSON_RPC_URL) });
  const h = await client.writeContract({ address: w.address as Address, abi: scoreGatedWalletAbi, functionName: "setConfig", args: [next] });
  const rc = await pub.waitForTransactionReceipt({ hash: h });
  console.log(`setConfig: ${rc.status}  ${tx(h)}`);
  await status();
} else {
  console.error("usage: wallet status | fund --hbar N | spend --to 0x… --hbar N | set-config (--hash 0x… | --arena N --edit TEXT)");
  process.exit(2);
}
