import { erc20Abi, namehash, parseAbi, zeroHash, type Address, type PublicClient } from "viem";
import { cappedTreasuryAbi, dnsEncode, type TreasuryGuardDeployment } from "@vaultbreak/shared";

/** The treasury guard as the site shows it: its live limit (read from ENS by the contract itself) and holdings. */
const leaseStates = ["unbound", "unavailable", "invalid", "future", "expired", "active"] as const;
const policyAbi = parseAbi([
  "function operatorCeilingCents() view returns (uint128)",
  "function oracleMinimumOutput(uint256,address) view returns (uint256)",
]);

export interface GuardView {
  address: string;
  chainId: number;
  capName: string;
  capKey: string;
  router: string;
  capCents: string;
  operatorCeilingCents?: string;
  pricingReady?: boolean;
  snapshot: { block: string; timestamp: number; configHash: string | null };
  lease?: { state: typeof leaseStates[number]; observedAt: number | null; expiresAt: number | null; sourceBlock: string | null };
  spentCents: string;
  remainingCents: string;
  windowSec: number;
  holdings: { token: string; symbol: string; decimals: number; balance: string }[];
}

export function guardReader(pub: PublicClient, g: TreasuryGuardDeployment) {
  const a = g.address as Address;
  return async (): Promise<GuardView> => {
    const [chainId, block] = await Promise.all([pub.getChainId(), pub.getBlock()]);
    if (chainId !== g.chainId) throw new Error("treasury RPC does not match the deployment chain");
    const blockNumber = block.number;
    const read = <F extends "capCents" | "capLease" | "spentCentsInWindow" | "windowStart" | "router" | "window" | "capResolver" | "capName" | "capNode" | "capKey" | "configHash" | "maxCapAge">(functionName: F) =>
      pub.readContract({ address: a, abi: cappedTreasuryAbi, functionName, blockNumber });
    const [source, cap, ceiling, prices, lease, recordedSpent, start, router, window, eth, tokens] = await Promise.all([
      Promise.all([
        read("capResolver"), read("capName"), read("capNode"), read("capKey"),
        g.maxCapAgeSec ? read("configHash") : null,
        g.maxCapAgeSec ? read("maxCapAge") : null,
      ]),
      !g.maxCapAgeSec || g.policyVersion === 2 ? read("capCents") : null,
      g.policyVersion === 2 ? pub.readContract({ address: a, blockNumber, abi: policyAbi, functionName: "operatorCeilingCents" }) : null,
      g.policyVersion === 2 ? Promise.allSettled(g.allowedOut.map((token) => pub.readContract({
        address: a, blockNumber, abi: policyAbi, functionName: "oracleMinimumOutput", args: [1n, token as Address],
      }))) : null,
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
    const [resolver, name, node, key, configHash, maxAge] = source;
    if (resolver.toLowerCase() !== g.capResolver.toLowerCase() || name !== dnsEncode(g.capName)
      || node !== namehash(g.capName) || key !== g.capKey
      || (maxAge !== null && maxAge.toString() !== String(g.maxCapAgeSec))) {
      throw new Error("treasury allowance source differs from the deployment manifest");
    }
    const effectiveCap = cap ?? lease?.[1] ?? 0n;
    const spent = block.timestamp >= start + window ? 0n : recordedSpent;
    const left = spent >= effectiveCap ? 0n : effectiveCap - spent;
    return {
      address: g.address,
      chainId: g.chainId,
      capName: g.capName,
      capKey: key,
      router,
      capCents: effectiveCap.toString(),
      operatorCeilingCents: ceiling?.toString(),
      pricingReady: prices?.every((result) => result.status === "fulfilled"),
      snapshot: {
        block: blockNumber.toString(),
        timestamp: Number(block.timestamp),
        configHash: configHash === zeroHash ? null : configHash,
      },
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
