import { isAddressEqual, type Address, type PublicClient } from "viem";
import { ensETHRegistryAbi } from "@vaultbreak/shared";

export async function assertEnsParent(pub: PublicClient, registry: Address, label: string, expected: { owner: Address; resolver: Address }) {
  const blockNumber = await pub.getBlockNumber({ cacheTime: 0 });
  const params = { address: registry, abi: ensETHRegistryAbi, args: [label], blockNumber } as const;
  const [owner, resolver] = await Promise.all([
    pub.readContract({ ...params, functionName: "findOwner" }),
    pub.readContract({ ...params, functionName: "getResolver" }),
  ]);
  if (!isAddressEqual(owner, expected.owner) || !isAddressEqual(resolver, expected.resolver)) {
    throw new Error("registered ENS parent owner or resolver differs from the deployment manifest");
  }
}
