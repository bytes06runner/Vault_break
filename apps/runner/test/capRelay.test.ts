import { describe, expect, it, vi } from "vitest";
import { namehash, zeroHash, type Address, type PublicClient } from "viem";
import { dnsEncode, VB_KEYS } from "@vaultbreak/shared";
import { planCapWrite, type TreasuryCapSource } from "../src/ens/capRelay.js";

const treasury = "0x0000000000000000000000000000000000000011";
const resolver = "0x0000000000000000000000000000000000000012";
const registry = "0x0000000000000000000000000000000000000013";
const vault = "0x0000000000000000000000000000000000000014";
const builder = "0x0000000000000000000000000000000000000015";
const otherBuilder = "0x0000000000000000000000000000000000000016";
const hash = "0xaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa";
const parent = "vaultbreak.eth";
const name = `capped-treasurer.${parent}`;

function setup({
  boundHash = hash,
  payout = 5_000_000_000n,
  status = 1,
  trusted = true,
  enrolled = true,
  hedTime = 994n,
  ethTime = 1000n,
  rateExpiry = 1050,
  lease = [1, 0n, 0n, 0n, 0n],
}: {
  boundHash?: string;
  payout?: bigint;
  status?: number;
  trusted?: boolean;
  enrolled?: boolean;
  hedTime?: bigint;
  ethTime?: bigint;
  rateExpiry?: number;
  lease?: [number, bigint, bigint, bigint, bigint];
} = {}) {
  const readSource = vi.fn(async (call: { address: Address; functionName: string; blockNumber: bigint }) => {
    expect(call.blockNumber).toBe(21n);
    switch (call.functionName) {
      case "latestVault": return vault;
      case "status": return status;
      case "builder": return trusted ? builder : otherBuilder;
      case "bountyAtStake": return payout;
      default: throw new Error(`unexpected source read: ${call.functionName}`);
    }
  });
  const source: TreasuryCapSource = {
    hedera: {
      getBlock: async () => ({ timestamp: hedTime, number: 21n, hash }),
      readContract: readSource,
    } as unknown as PublicClient,
    registry,
    guard: {
      address: treasury, owner: builder, agent: builder, router: treasury, ethUsd: treasury,
      chainId: 42, capResolver: resolver, capName: name, capKey: VB_KEYS.capLease,
      allowedOut: [], minOutBps: 0, windowSec: 3600, maxCapAgeSec: 100, blockNumber: 1,
    },
    rate: async () => ({ centEquivalent: 7, hbarEquivalent: 1, timestamp: "990.000000000", expiresAtMs: rateExpiry * 1000 }),
    enrolled: () => enrolled,
  };
  const target = {
    chain: { id: 42 },
    getBlock: async () => ({ timestamp: ethTime, number: 58n }),
    readContract: async ({ functionName, blockNumber }: { functionName: string; blockNumber: bigint }) => {
      expect(blockNumber).toBe(58n);
      const replies = {
        configHash: boundHash, capLease: lease, capResolver: resolver, capKey: VB_KEYS.capLease,
        capNode: namehash(name), capName: dnsEncode(name), maxCapAge: 100n,
      };
      return replies[functionName as keyof typeof replies];
    },
  } as unknown as PublicClient;
  return { source, readSource, plan: () => planCapWrite(source, target, resolver, builder, parent) };
}

describe("ENS treasury allowance", () => {
  it("pins the Hedera reads and publishes a single record bounded by the exchange rate", async () => {
    const { plan, readSource } = setup();
    const result = await plan();
    expect(result?.write).toMatchObject({ name, key: VB_KEYS.capLease, byWriter: true });
    expect(result?.evidence).toMatchObject({ configHash: hash, block: "21", blockHash: hash, observedAt: "994", expiresAt: "1050", cents: "350" });
    expect(result?.write.value).toBe(
      hash + "00000000000003e2" + "000000000000041a" + "0000000000000000000000000000015e" + "0000000000000015",
    );
    expect(readSource).toHaveBeenCalledTimes(4);
  });

  it("allows the contract to handle a short difference between the two chain heads", async () => {
    const { plan } = setup({ hedTime: 1005n });
    expect((await plan())?.evidence.observedAt).toBe("1005");
  });

  it.each([{ status: 2 }, { trusted: false }, { enrolled: false }])(
    "publishes zero for an ineligible arena (%j)",
    async (options) => {
      const { plan } = setup(options);
      expect((await plan())?.evidence.cents).toBe("0");
    },
  );

  it.each([{ boundHash: zeroHash }, { hedTime: 800n }, { hedTime: 1100n }, { rateExpiry: 1000 }])(
    "does not renew an unusable source observation (%p)",
    async (options) => {
      expect(await setup(options).plan()).toBeNull();
    },
  );

  it("avoids writing an unchanged cap early, then renews with a newer source block", async () => {
    const lease: [number, bigint, bigint, bigint, bigint] = [5, 350n, 980n, 1050n, 20n];
    expect(await setup({ lease }).plan()).toBeNull();
    expect((await setup({ lease, ethTime: 1020n, hedTime: 1018n }).plan())?.evidence.observedAt).toBe("1018");
  });

  it("rejects a manifest targeting a different resolver", async () => {
    const { source, plan } = setup();
    source.guard.capResolver = treasury;
    await expect(plan()).rejects.toThrow("manifest does not match");
  });
});
