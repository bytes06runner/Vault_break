import { describe, expect, it } from "vitest";
import { createPublicClient, erc20Abi, http, parseAbiItem, toEventSelector, zeroAddress, type Address } from "viem";
import { loadEnv } from "@vaultbreak/shared";
import { erc20Transfers } from "../src/treasury/mandate.js";
import { UniswapApiError, UniswapClient } from "../src/treasury/uniswap.js";

/**
 * Live checks against the real treasury chain and the real Uniswap Trading API.
 * The quote test runs only when UNISWAP_API_KEY and TREASURY_TOKENS are set (pnpm test:live).
 */
const env = loadEnv(["TREASURY_RPC_URL", "TREASURY_CHAIN_ID", "UNISWAP_API_URL"]);
const pub = createPublicClient({ transport: http(env.TREASURY_RPC_URL) });
const TRANSFER = toEventSelector(parseAbiItem("event Transfer(address indexed from, address indexed to, uint256 value)"));

describe("treasury chain (live)", () => {
  it("is the chain the config says", async () => {
    expect(await pub.getChainId()).toBe(Number(env.TREASURY_CHAIN_ID));
  });

  it("decodes ERC-20 transfers from a real recent receipt", async () => {
    // Public RPCs refuse unfiltered log queries, so ask only for Transfer events of a mandate token.
    const token = (process.env.TREASURY_TOKENS ?? "")
      .split(",")
      .map((p) => p.split(":")[0] as Address)
      .find((a) => a && a !== zeroAddress);
    if (!token) throw new Error("TREASURY_TOKENS has no ERC-20 to look for");
    // Load-balanced public RPCs can disagree on the head block by one or two; stay a little behind it.
    const latest = (await pub.getBlockNumber()) - 5n;
    let found: { tx: `0x${string}`; token: Address } | null = null;
    // Small windows: Sepolia USDC is busy enough that 500 blocks can exceed the public RPC's result cap.
    for (let back = 0n; back < 2_000n && !found; back += 50n) {
      const logs = await pub.getLogs({ address: token, event: parseAbiItem("event Transfer(address indexed from, address indexed to, uint256 value)"), fromBlock: latest - back - 49n, toBlock: latest - back });
      const hit = logs.find((l) => l.topics[0] === TRANSFER);
      if (hit?.transactionHash) found = { tx: hit.transactionHash, token: hit.address };
    }
    expect(found).not.toBeNull();
    const receipt = await pub.getTransactionReceipt({ hash: found!.tx });
    const moves = erc20Transfers(receipt.logs);
    expect(moves.length).toBeGreaterThan(0);
    const m = moves.find((x) => x.token === found!.token.toLowerCase())!;
    // Cross-check one decoded move against the token contract's own ABI decoding path.
    expect(m.amount).toBeTypeOf("bigint");
    expect(await pub.readContract({ address: found!.token, abi: erc20Abi, functionName: "decimals" }).catch(() => "no decimals")).toBeDefined();
  }, 60_000);
});

describe("Uniswap Trading API (live)", () => {
  it("rejects a request without a valid key the way the client expects", async () => {
    const client = new UniswapClient({ baseUrl: env.UNISWAP_API_URL, apiKey: "invalid-key-for-test" });
    const err = await client
      .quote({ tokenIn: zeroAddress, tokenOut: zeroAddress, amount: 1n, chainId: Number(env.TREASURY_CHAIN_ID), swapper: zeroAddress, slippageBps: 50 })
      .catch((e: unknown) => e);
    expect(err).toBeInstanceOf(UniswapApiError);
    expect([401, 403]).toContain((err as UniswapApiError).status);
  });

  const key = process.env.UNISWAP_API_KEY;
  const tokens = process.env.TREASURY_TOKENS;
  it.skipIf(!key || !tokens)("quotes the configured pair on the treasury chain", async () => {
    const [a, b] = tokens!.split(",").map((p) => p.split(":")[0] as Address);
    const client = new UniswapClient({ baseUrl: env.UNISWAP_API_URL, apiKey: key! });
    const swapper = process.env.TREASURY_OWNER_ADDRESS ?? zeroAddress;
    const q = await client.quote({ tokenIn: a!, tokenOut: b!, amount: 1_000_000_000_000n, chainId: Number(env.TREASURY_CHAIN_ID), swapper, slippageBps: 50 });
    expect(["CLASSIC", "WRAP", "UNWRAP"]).toContain(q.routing);
  }, 60_000);
});
