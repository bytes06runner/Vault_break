import { parseArgs } from "node:util";
import { getAddress, parseEther, zeroAddress, type Hex } from "viem";
import { sepolia } from "viem/chains";
import { cappedTreasuryAbi, loadEnv, loadTreasuryGuard, treasuryGuardSlot } from "@vaultbreak/shared";
import { GuardedTreasuryWallet } from "../src/treasury/guardedWallet.js";
import { quotedOutput, UniswapClient } from "../src/treasury/uniswap.js";

const { values } = parseArgs({
  options: {
    amount: { type: "string" },
    "token-out": { type: "string" },
    "slippage-bps": { type: "string" },
    broadcast: { type: "boolean" },
    "record-refusal": { type: "boolean" },
    help: { type: "boolean" },
  },
});
const usage = "treasury-rebalance --amount <ETH> --token-out <address> --slippage-bps <bps> [--broadcast] [--record-refusal]";
if (values.help) {
  console.log(usage);
  process.exit(0);
}
if (values["record-refusal"] && !values.broadcast) throw new Error("--record-refusal requires --broadcast");
if (!values.amount || !values["token-out"] || !values["slippage-bps"]) throw new Error(usage);
if (!/^\d+(?:\.\d{1,18})?$/.test(values.amount)) throw new Error("expected a native ETH amount");
const amount = parseEther(values.amount);
const tokenOut = getAddress(values["token-out"]);
const slippageBps = Number(values["slippage-bps"]);
if (amount <= 0n || !Number.isInteger(slippageBps) || slippageBps < 0 || slippageBps >= 10_000) {
  throw new Error("invalid amount or slippage");
}

const env = loadEnv(["TREASURY_CHAIN_ID", "TREASURY_RPC_URL", "TREASURY_AGENT_KEY", "UNISWAP_API_URL", "UNISWAP_API_KEY"]);
if (Number(env.TREASURY_CHAIN_ID) !== sepolia.id) throw new Error("the rehearsal requires Ethereum Sepolia");
const guard = loadTreasuryGuard(sepolia.id, undefined, treasuryGuardSlot());
if (!guard?.maxCapAgeSec) throw new Error("deploy the expiring CappedTreasury first");
const swapper = getAddress(guard.address);
const wallet = new GuardedTreasuryWallet({ rpcUrl: env.TREASURY_RPC_URL, chainId: sepolia.id, key: env.TREASURY_AGENT_KEY as Hex }, swapper, values["record-refusal"]);
if (await wallet.pub.getChainId() !== sepolia.id) throw new Error("treasury RPC is on the wrong chain");

const blockNumber = (await wallet.pub.getBlock()).number;
const contract = { address: swapper, abi: cappedTreasuryAbi, blockNumber } as const;
const read = <F extends "agent" | "router" | "capLease" | "remainingCents">(functionName: F) =>
  wallet.pub.readContract({ ...contract, functionName });
const [agent, router, allowed, lease, remaining, charge, balance] = await Promise.all([
  read("agent"), read("router"),
  wallet.pub.readContract({ ...contract, functionName: "allowedOut", args: [tokenOut] }),
  read("capLease"), read("remainingCents"),
  wallet.pub.readContract({ ...contract, functionName: "ethToCents", args: [amount] }),
  wallet.pub.getBalance({ address: swapper, blockNumber }),
]);
if (getAddress(agent) !== getAddress(wallet.account.address)) throw new Error("TREASURY_AGENT_KEY does not match the guard's signer");
if (!allowed) throw new Error("the guard does not allow that output token");
if (amount > balance) throw new Error("the treasury has insufficient native ETH");
if (values["record-refusal"] && lease[0] === 5 && charge <= remaining) {
  throw new Error("the active allowance would permit this transaction");
}

const uniswap = new UniswapClient({
  baseUrl: env.UNISWAP_API_URL, apiKey: env.UNISWAP_API_KEY, agentTraffic: false,
  routerVersion: process.env.UNISWAP_ROUTER_VERSION ? loadEnv(["UNISWAP_ROUTER_VERSION"]).UNISWAP_ROUTER_VERSION : undefined,
});
const quote = await uniswap.quote({ tokenIn: zeroAddress, tokenOut, amount, chainId: sepolia.id, swapper, slippageBps });
if (quote.routing !== "CLASSIC" || quote.permitData) throw new Error("expected a native-input Universal Router swap");
const output = quotedOutput(quote.quote);
if (!output || output.minOut <= 0n || getAddress(output.recipient) !== swapper) throw new Error("the quote must pay the treasury");
const tx = await uniswap.swap(quote, null);
if (getAddress(tx.to) !== getAddress(router)) throw new Error("the quote targets a different Universal Router");

console.log({
  guard: swapper, capStatus: lease[0], remainingCents: remaining.toString(), estimatedChargeCents: charge.toString(),
  expiresAt: lease[3].toString(), sourceBlock: lease[4].toString(), minOut: output.minOut.toString(),
});
if (values.broadcast) {
  try {
    const result = await wallet.sendUniswapTx("swap", { kind: "swap", tokenIn: zeroAddress, tokenOut, amount, maxSlippageBps: slippageBps }, tx, output);
    console.log({ hash: result.hash, status: result.status });
    if (result.status !== "success") process.exitCode = 1;
  } catch (e) {
    if (wallet.broadcast.length > 0) console.error({ broadcast: wallet.broadcast });
    throw e;
  }
}
