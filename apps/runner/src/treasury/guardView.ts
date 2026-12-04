import { erc20Abi, type Address, type PublicClient } from "viem";
import { cappedTreasuryAbi, type TreasuryGuardDeployment } from "@vaultbreak/shared";

/** The treasury guard as the site shows it: its live limit (read from ENS by the contract itself) and holdings. */
export interface GuardView {
  address: string;
  chainId: number;
  capName: string;
  capKey: string;
  router: string;
  capCents: string;
  spentCents: string;
  remainingCents: string;
  windowSec: number;
  holdings: { token: string; symbol: string; decimals: number; balance: string }[];
}

export function guardReader(pub: PublicClient, g: TreasuryGuardDeployment) {
  const a = g.address as Address;
  const read = <F extends "capCents" | "spentCentsInWindow" | "remainingCents" | "router" | "window">(functionName: F) =>
    pub.readContract({ address: a, abi: cappedTreasuryAbi, functionName });
  return async (): Promise<GuardView> => {
    const [cap, spent, left, router, window, eth, tokens] = await Promise.all([
      read("capCents"),
      read("spentCentsInWindow"),
      read("remainingCents"),
      read("router"),
      read("window"),
      pub.getBalance({ address: a }),
      Promise.all(
        g.allowedOut.map(async (t) => {
          const [symbol, decimals, balance] = await Promise.all([
            pub.readContract({ address: t as Address, abi: erc20Abi, functionName: "symbol" }),
            pub.readContract({ address: t as Address, abi: erc20Abi, functionName: "decimals" }),
            pub.readContract({ address: t as Address, abi: erc20Abi, functionName: "balanceOf", args: [a] }),
          ]);
          return { token: t, symbol, decimals, balance: balance.toString() };
        }),
      ),
    ]);
    return {
      address: g.address,
      chainId: g.chainId,
      capName: g.capName,
      capKey: g.capKey,
      router: router as string,
      capCents: (cap as bigint).toString(),
      spentCents: (spent as bigint).toString(),
      remainingCents: (left as bigint).toString(),
      windowSec: Number(window),
      holdings: [{ token: "native", symbol: "ETH", decimals: 18, balance: eth.toString() }, ...tokens],
    };
  };
}
