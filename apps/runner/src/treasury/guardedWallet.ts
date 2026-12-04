import { encodeFunctionData, zeroAddress, type Address, type Hex } from "viem";
import { cappedTreasuryAbi } from "@vaultbreak/shared";
import type { TxEvidence } from "./mandate.js";
import type { PermitData, UniswapTx } from "./uniswap.js";
import { TreasuryWallet, type TreasuryWalletOptions } from "./wallet.js";

/** Gas for a guard call that estimation could not price (because the guard will refuse it). */
const GUARD_CALL_FALLBACK_GAS = 600_000n;

/**
 * A treasury held by a CappedTreasury contract instead of the agent's own key. The agent key only
 * signs calls to the guard; the guard decides. Its address (what balances, quotes and the mandate
 * refer to) is the guard's. What the guard allows:
 *   - ETH-input swaps through the allowlisted Universal Router, valued at the Chainlink price and
 *     refused on chain when they would exceed the limit read from the agent's ENS name;
 *   - nothing else from the agent: no transfers, no approvals (withdrawals are owner-only).
 * Router, recipient and input checks run before broadcast. A failed gas estimate normally stops the
 * transaction. The Sepolia rehearsal can explicitly request a reverted receipt.
 */
export class GuardedTreasuryWallet extends TreasuryWallet {
  constructor(
    opts: TreasuryWalletOptions,
    readonly guard: Address,
    private readonly recordRefusal = false,
  ) {
    super(opts);
  }

  override get address(): Address {
    return this.guard;
  }

  override transfer(_token: Address, _to: Address, _amount: bigint): Promise<TxEvidence> {
    return Promise.reject(new Error("this treasury is a CappedTreasury: the agent can only swap through it; transfers are owner-only"));
  }

  override async signPermit(_p: PermitData): Promise<Hex> {
    throw new Error("this treasury is a CappedTreasury: it swaps native ETH only, so there is nothing to permit");
  }

  override sendUniswapTx(kind: "swap" | "approval", intent: TxEvidence["intent"], tx: UniswapTx, quoted?: { minOut: bigint; recipient: string }): Promise<TxEvidence> {
    if (kind !== "swap" || intent.kind !== "swap") return Promise.reject(new Error("this treasury swaps native ETH only; approvals are not needed"));
    if (intent.tokenIn.toLowerCase() !== zeroAddress) return Promise.reject(new Error("this treasury swaps native ETH only"));
    if (tx.from.toLowerCase() !== this.guard.toLowerCase()) return Promise.reject(new Error("Uniswap built the swap for a different sender than the treasury"));
    if (tx.chainId !== this.chain.id) return Promise.reject(new Error("Uniswap built the swap for a different chain"));
    if (!quoted || quoted.recipient.toLowerCase() !== this.guard.toLowerCase()) return Promise.reject(new Error("the quote does not pay its output to the treasury"));
    const value = BigInt(tx.value);
    if (value !== intent.amount) return Promise.reject(new Error("the swap's ETH value is not the amount the agent asked for"));
    // The agent's own slippage floor is the quote's minimum; the guard checks the cap from the oracle independently.
    const data = encodeFunctionData({ abi: cappedTreasuryAbi, functionName: "swapExactETH", args: [value, tx.data as Hex, intent.tokenOut, quoted.minOut, quoted.minOut] });
    return this.pub.readContract({ address: this.guard, abi: cappedTreasuryAbi, functionName: "router" }).then((router) => {
      if (router.toLowerCase() !== tx.to.toLowerCase()) throw new Error("Uniswap transaction targets a different router");
      return this.withGas(data).then((gas) => this.send("swap", intent, { to: this.guard, data, gas }));
    });
  }

  /**
   * Gas for a guard call. A call the guard will refuse cannot be estimated (estimation reverts), but it
   * is still sent, so the refusal is a transaction anyone can look up, not a silent local error.
   */
  private async withGas(data: Hex): Promise<bigint> {
    try {
      const est = await this.pub.estimateGas({ account: this.account, to: this.guard, data });
      return (est * 3n) / 2n;
    } catch (e) {
      if (!this.recordRefusal) throw e;
      return GUARD_CALL_FALLBACK_GAS;
    }
  }
}
