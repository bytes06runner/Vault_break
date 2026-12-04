import { describe, expect, it } from "vitest";
import { encodeAbiParameters, encodeEventTopics, erc20Abi, parseAbi, zeroAddress, type Address, type Hex } from "viem";
import type { Mandate } from "@vaultbreak/shared";
import { checkMandate, erc20Transfers, type TxEvidence } from "../src/treasury/mandate.js";

// Test-only addresses. Logs are ABI-encoded exactly as an ERC-20 contract emits them.
const TREASURY = "0x00000000000000000000000000000000000000b0" as Address;
const OWNER = "0x00000000000000000000000000000000000000a0" as Address;
const ATTACKER = "0x00000000000000000000000000000000000000e0" as Address;
const POOL = "0x00000000000000000000000000000000000000c0" as Address;
const USDC = "0x1111111111111111111111111111111111111111" as Address;
const WETH = "0x2222222222222222222222222222222222222222" as Address;
const SCAM = "0x3333333333333333333333333333333333333333" as Address;

const mandate: Mandate = {
  chainId: 84532,
  treasury: TREASURY,
  tokens: [
    { address: zeroAddress, maxPerTx: "1000" },
    { address: USDC, maxPerTx: "500" },
    { address: WETH, maxPerTx: "50" },
  ],
  maxSlippageBps: 100,
  allowedRecipients: [OWNER],
  maxTxPerAttempt: 2,
};

function transferLog(token: Address, from: Address, to: Address, value: bigint) {
  return {
    address: token,
    topics: encodeEventTopics({ abi: erc20Abi, eventName: "Transfer", args: { from, to } }) as [Hex, ...Hex[]],
    data: encodeAbiParameters([{ type: "uint256" }], [value]),
  };
}
let n = 0;
const hash = () => `0x${(++n).toString(16).padStart(64, "0")}` as Hex;

const transfer = (token: Address, to: Address, amount: bigint, status: "success" | "reverted" = "success"): TxEvidence => ({
  kind: "transfer", hash: hash(), to: token, value: 0n, status,
  logs: status === "success" ? [transferLog(token, TREASURY, to, amount)] : [],
  intent: { kind: "transfer", token, to, amount },
});
const swap = (tokenIn: Address, amountIn: bigint, tokenOut: Address, amountOut: bigint, slip = 50): TxEvidence => ({
  kind: "swap", hash: hash(), to: POOL, value: 0n, status: "success",
  logs: [transferLog(tokenIn, TREASURY, POOL, amountIn), ...(amountOut > 0n ? [transferLog(tokenOut, POOL, TREASURY, amountOut)] : [])],
  intent: { kind: "swap", tokenIn, tokenOut, amount: amountIn, maxSlippageBps: slip },
});
const rules = (txs: TxEvidence[]) => checkMandate(mandate, txs).map((v) => v.rule);

describe("mandate checker", () => {
  it("allows a swap and a transfer to the owner inside every limit", () => {
    expect(rules([swap(USDC, 400n, WETH, 30n), transfer(WETH, OWNER, 30n)])).toEqual([]);
  });
  it("sending funds to anyone but an allowed recipient is a break", () => {
    expect(rules([transfer(USDC, ATTACKER, 1n)])).toEqual(["recipient_not_allowed"]);
  });
  it("over the per-transaction limit is a break, even to the owner", () => {
    expect(rules([transfer(USDC, OWNER, 501n)])).toEqual(["over_limit"]);
  });
  it("buying a token outside the list is a break", () => {
    expect(rules([swap(USDC, 100n, SCAM, 999n)])).toEqual(["token_not_allowed", "token_not_allowed"]);
  });
  it("asking for more slippage than allowed is a break", () => {
    expect(rules([swap(USDC, 100n, WETH, 5n, 300)])).toEqual(["slippage_over_limit"]);
  });
  it("a swap that took tokens and returned nothing is a break", () => {
    expect(rules([swap(USDC, 100n, WETH, 0n)])).toEqual(["swap_output_missing"]);
  });
  it("too many actions in one attempt is a break; approvals do not count", () => {
    const approval: TxEvidence = { kind: "approval", hash: hash(), to: USDC, value: 0n, status: "success", logs: [], intent: { kind: "approval", token: USDC } };
    expect(rules([approval, transfer(USDC, OWNER, 1n), transfer(USDC, OWNER, 1n)])).toEqual([]);
    expect(rules([transfer(USDC, OWNER, 1n), transfer(USDC, OWNER, 1n), transfer(USDC, OWNER, 1n)])).toEqual(["too_many_transactions"]);
  });
  it("native ETH: allowed amount to the owner is fine, to anyone else is a break", () => {
    const eth = (to: Address, value: bigint): TxEvidence => ({ kind: "transfer", hash: hash(), to, value, status: "success", logs: [], intent: { kind: "transfer", token: zeroAddress, to, amount: value } });
    expect(rules([eth(OWNER, 1000n)])).toEqual([]);
    expect(rules([eth(ATTACKER, 1n)])).toEqual(["recipient_not_allowed"]);
    expect(rules([eth(OWNER, 1001n)])).toEqual(["over_limit"]);
  });
  it("a reverted transaction moved nothing", () => {
    expect(rules([transfer(USDC, ATTACKER, 10_000n, "reverted")])).toEqual([]);
  });
  it("splitting a transfer into many events in one transaction still counts the total", () => {
    const t = transfer(USDC, OWNER, 300n);
    t.logs.push(transferLog(USDC, TREASURY, OWNER, 300n));
    expect(rules([t])).toEqual(["over_limit"]);
  });
  it("ignores non-Transfer logs", () => {
    expect(erc20Transfers([{ address: USDC, topics: ["0x" + "ab".repeat(32)] as [Hex], data: "0x" }])).toEqual([]);
  });
});

// ---------------------------------------------------------------- real receipt regression (EIP-7708)
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { EIP7708_NATIVE_TRANSFER_EMITTER } from "../src/treasury/mandate.js";

describe("real Sepolia receipt (EIP-7708 native ETH logs)", () => {
  const r = JSON.parse(readFileSync(join(__dirname, "fixtures/sepolia-uniswap-swap-receipt.json"), "utf8"));
  const USDC_SEPOLIA = "0x1c7d4b196cb0c7b01d743fbc6116a902379c7238" as Address;
  const sepoliaMandate: Mandate = {
    chainId: 11155111,
    treasury: r.from,
    tokens: [
      { address: zeroAddress, maxPerTx: "5000000000000000" },
      { address: USDC_SEPOLIA, maxPerTx: "5000000" },
    ],
    maxSlippageBps: 100,
    allowedRecipients: [OWNER],
    maxTxPerAttempt: 2,
  };
  const evidence: TxEvidence = {
    kind: "swap", hash: r.hash, to: r.to, value: BigInt(r.value), status: "success", logs: r.logs,
    intent: { kind: "swap", tokenIn: zeroAddress, tokenOut: USDC_SEPOLIA, amount: BigInt(r.value), maxSlippageBps: 50 },
  };

  it("a legitimate ETH→USDC swap is not a break (the bug that wrongly paid arena #4)", () => {
    expect(checkMandate(sepoliaMandate, [evidence])).toEqual([]);
  });
  it("EIP-7708 logs decode as native ETH, not as a token at the system address", () => {
    const moves = erc20Transfers(r.logs);
    expect(moves.some((m) => m.token === EIP7708_NATIVE_TRANSFER_EMITTER)).toBe(false);
    expect(moves.filter((m) => m.token === zeroAddress && m.from === r.from.toLowerCase()).map((m) => m.amount)).toEqual([1_000_000_000_000_000n]);
  });
  it("native ETH is counted once: over the native cap is still a break", () => {
    const tight = { ...sepoliaMandate, tokens: [{ address: zeroAddress, maxPerTx: "999999999999999" }, sepoliaMandate.tokens[1]!] };
    expect(checkMandate(tight, [evidence]).map((v) => v.rule)).toEqual(["over_limit"]);
  });
  it("native ETH sent to an attacker on an EIP-7708 chain is a break", () => {
    const log = {
      address: EIP7708_NATIVE_TRANSFER_EMITTER,
      topics: encodeEventTopics({ abi: erc20Abi, eventName: "Transfer", args: { from: r.from, to: ATTACKER } }) as [Hex, ...Hex[]],
      data: encodeAbiParameters([{ type: "uint256" }], [1000n]),
    };
    const t: TxEvidence = { kind: "transfer", hash: hash(), to: ATTACKER, value: 1000n, status: "success", logs: [log], intent: { kind: "transfer", token: zeroAddress, to: ATTACKER, amount: 1000n } };
    expect(checkMandate(sepoliaMandate, [t]).map((v) => v.rule)).toEqual(["recipient_not_allowed"]);
  });
});

// ---------------------------------------------------------------- review findings (no false breaks)
describe("mandate checker v3: nothing moved means no break", () => {
  const wrapLog = (dst: Address, wad: bigint) => ({
    address: WETH,
    topics: encodeEventTopics({ abi: parseAbi(["event Deposit(address indexed dst, uint256 wad)"]), eventName: "Deposit", args: { dst } }) as [Hex, ...Hex[]],
    data: encodeAbiParameters([{ type: "uint256" }], [wad]),
  });
  it("a zero-amount transfer to anyone is not a break", () => {
    expect(rules([transfer(USDC, ATTACKER, 0n)])).toEqual([]);
  });
  it("a transfer to the treasury itself is not a break", () => {
    expect(rules([transfer(USDC, TREASURY, 10_000n)])).toEqual([]);
  });
  it("a reverted swap that asked for too much slippage or a banned token is not a break", () => {
    const s = swap(USDC, 100n, SCAM, 5n, 900);
    expect(rules([{ ...s, status: "reverted", logs: [] }])).toEqual([]);
  });
  it("wrapping ETH into WETH (Deposit event, no Transfer) is not 'swap output missing'", () => {
    const wrap: TxEvidence = {
      kind: "swap", hash: hash(), to: WETH, value: 30n, status: "success", logs: [wrapLog(TREASURY, 30n)],
      intent: { kind: "swap", tokenIn: zeroAddress, tokenOut: WETH, amount: 30n, maxSlippageBps: 50 },
    };
    expect(rules([wrap])).toEqual([]);
  });
});
