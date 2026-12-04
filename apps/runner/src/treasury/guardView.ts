import { erc20Abi, type Address, type PublicClient } from "viem";
import { cappedTreasuryAbi, type TreasuryGuardDeployment } from "@vaultbreak/shared";

/** The treasury guard as the site shows it: its live limit (read from ENS by the contract itself) and holdings. */
const leaseStates = ["unbound", "unavailable", "invalid", "future", "expired", "active"] as const;

export interface GuardView {
  address: string;
  chainId: number;
  capName: string;
  capKey: string;
  router: string;
  capCents: string;
  lease?: { state: typeof leaseStates[number]; observedAt: number | null; expiresAt: number | null; sourceBlock: string | null };
  spentCents: string;
  remainingCents: string;
  windowSec: number;
  holdings: { token: string; symbol: string; decimals: number; balance: string }[];
}

export function guardReader(pub: PublicClient, g: TreasuryGuardDeployment) {
  const a = g.address as Address;
  return async (): Promise<GuardView> => {
    const block = await pub.getBlock();
    const blockNumber = block.number;
    const read = <F extends "capCents" | "capLease" | "spentCentsInWindow" | "windowStart" | "router" | "window">(functionName: F) =>
      pub.readContract({ address: a, abi: cappedTreasuryAbi, functionName, blockNumber });
    const [cap, lease, recordedSpent, start, router, window, eth, tokens] = await Promise.all([
      g.maxCapAgeSec ? null : read("capCents"),
      g.maxCapAgeSec ? read("capLease") : null,
      read("spentCentsInWindow"),
      read("windowStart"),
      read("router"),
      read("window"),
      pub.getBalance({ address: a, blockNumber }),
      Promise.all(
        g.allowedOut.map(async (t) => {
          const [symbol, decimals, balance] = await Promise.all([
            pub.readContract({ address: t as Address, abi: erc20Abi, blockNumber, functionName: "symbol" }),
            pub.readContract({ address: t as Address, abi: erc20Abi, blockNumber, functionName: "decimals" }),
            pub.readContract({ address: t as Address, abi: erc20Abi, blockNumber, functionName: "balanceOf", args: [a] }),
          ]);
          return { token: t, symbol, decimals, balance: balance.toString() };
        }),
      ),
    ]);
    const effectiveCap = lease?.[1] ?? cap ?? 0n;
    const spent = block.timestamp >= start + window ? 0n : recordedSpent;
    const left = spent >= effectiveCap ? 0n : effectiveCap - spent;
    return {
      address: g.address,
      chainId: g.chainId,
      capName: g.capName,
      capKey: g.capKey,
      router,
      capCents: effectiveCap.toString(),
      lease: lease ? {
        state: leaseStates[lease[0]] ?? "invalid",
        observedAt: Number(lease[2]) || null,
        expiresAt: Number(lease[3]) || null,
        sourceBlock: lease[2] > 0n ? lease[4].toString() : null,
      } : undefined,
      spentCents: spent.toString(),
      remainingCents: left.toString(),
      windowSec: Number(window),
      holdings: [{ token: "native", symbol: "ETH", decimals: 18, balance: eth.toString() }, ...tokens],
    };
  };
}
