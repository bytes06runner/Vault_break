import { encodePacked, namehash, zeroAddress, zeroHash, type Address, type Hex, type PublicClient } from "viem";
import {
  arenaVaultAbi,
  cappedTreasuryAbi,
  dnsEncode,
  scoreRegistryAbi,
  tinybarToUsdCents,
  VB_KEYS,
  type TreasuryGuardDeployment,
} from "@vaultbreak/shared";
import { VAULT_STATUS } from "../chain/vault.js";
import type { HbarUsdRate } from "../hedera/mirror.js";

export interface TreasuryCapSource {
  hedera: PublicClient;
  registry: Address;
  guard: TreasuryGuardDeployment;
  rate: (observedAt: bigint) => Promise<HbarUsdRate & { expiresAtMs: number }>;
  enrolled: (vault: Address, configHash: Hex) => boolean;
}

export async function planCapWrite(
  source: TreasuryCapSource,
  target: PublicClient,
  resolver: Address,
  builder: Address,
  parent: string,
) {
  const g = source.guard;
  const address = g.address as Address;
  if (!g.maxCapAgeSec || g.capKey !== VB_KEYS.capLease || g.capResolver.toLowerCase() !== resolver.toLowerCase()
    || !g.capName.endsWith(`.${parent}`) || g.chainId !== target.chain?.id) {
    throw new Error("treasury manifest does not match the ENS lease target");
  }

  const targetBlock = await target.getBlock();
  const readGuard = <F extends "configHash" | "capLease" | "capResolver" | "capKey" | "capNode" | "capName" | "maxCapAge">(functionName: F) =>
    target.readContract({ address, abi: cappedTreasuryAbi, functionName, blockNumber: targetBlock.number });
  const [configHash, lease, capResolver, capKey, capNode, capName, maxAge] = await Promise.all([
    readGuard("configHash"), readGuard("capLease"), readGuard("capResolver"), readGuard("capKey"),
    readGuard("capNode"), readGuard("capName"), readGuard("maxCapAge"),
  ]);
  if (capResolver.toLowerCase() !== resolver.toLowerCase() || capKey !== VB_KEYS.capLease
    || capNode !== namehash(g.capName) || capName !== dnsEncode(g.capName) || maxAge !== BigInt(g.maxCapAgeSec)) {
    throw new Error("deployed treasury does not match its ENS lease manifest");
  }
  if (configHash === zeroHash) return null;

  const block = await source.hedera.getBlock();
  const args = [configHash] as const;
  const vault = await source.hedera.readContract({
    address: source.registry, abi: scoreRegistryAbi, functionName: "latestVault", args, blockNumber: block.number,
  });
  let cents = 0n;
  let expiresAt = block.timestamp + maxAge;
  if (vault !== zeroAddress && source.enrolled(vault, configHash)) {
    const [owner, status, bounty] = await Promise.all([
      source.hedera.readContract({ address: vault, abi: arenaVaultAbi, functionName: "builder", blockNumber: block.number }),
      source.hedera.readContract({ address: vault, abi: arenaVaultAbi, functionName: "status", blockNumber: block.number }),
      source.hedera.readContract({
        address: source.registry, abi: scoreRegistryAbi, functionName: "bountyAtStake", args, blockNumber: block.number,
      }),
    ]);
    if (owner.toLowerCase() === builder.toLowerCase() && VAULT_STATUS[status] === "open" && bounty > 0n) {
      const rate = await source.rate(block.timestamp);
      if (rate.centEquivalent <= 0 || rate.hbarEquivalent <= 0) throw new Error("invalid Hedera exchange rate");
      const rateExpiry = BigInt(Math.floor(rate.expiresAtMs / 1000));
      if (rateExpiry < expiresAt) expiresAt = rateExpiry;
      cents = tinybarToUsdCents(bounty, rate);
    }
  }
  const activeStatus = 5; // CappedTreasury.CapStatus.Active
  const [status, effectiveCents, observedAt, previousExpiry] = lease;
  const now = targetBlock.timestamp;
  if (block.timestamp <= 0n || block.timestamp < observedAt || block.timestamp > now + maxAge / 2n || expiresAt <= now) return null;

  // Publish reductions as soon as observed. Refresh an unchanged cap in the second half of its validity.
  if (status === activeStatus && effectiveCents === cents && expiresAt >= previousExpiry
    && (block.timestamp === observedAt || now < observedAt + (previousExpiry - observedAt) / 2n)) return null;

  const value = encodePacked(
    ["bytes32", "uint64", "uint64", "uint128", "uint64"],
    [configHash, block.timestamp, expiresAt, cents, block.number],
  );
  return {
    write: { name: g.capName, kind: "text" as const, key: capKey, value, byWriter: true },
    evidence: {
      configHash, vault, block: block.number.toString(), blockHash: block.hash,
      observedAt: block.timestamp.toString(), expiresAt: expiresAt.toString(), cents: cents.toString(),
    },
  };
}
