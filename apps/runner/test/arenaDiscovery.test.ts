import { encodeHcsMessage } from "@vaultbreak/shared";
import type { Address } from "viem";
import { expect, it, vi } from "vitest";
import { arenaDiscovery } from "../src/arenaDiscovery.js";
import type { ConfigStore } from "../src/configStore.js";

it("shares concurrent polls and enrolls a valid arena once its HCS announcement arrives", async () => {
  const vault = "0x0000000000000000000000000000000000000042" as Address;
  const hash = "0xaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa";
  const topicId = "0.0.11";
  const address = vi.fn(async (_factory: Address, _id: number) => vault);
  const enroll = vi.fn(async () => {});
  const created = encodeHcsMessage({
    v: 1, type: "ARENA_CREATED", arenaId: 0, vault, configHash: hash, name: "Guarded", arenaType: "guard",
    promptHash: hash, fee0: "100", gBps: 10400, feeMax: "1000", createTx: hash,
  });
  const topics = vi.fn(async () => [{ text: created, sequenceNumber: 1, consensusTimestamp: "1.0" }]);
  topics.mockResolvedValueOnce([]);
  const poll = arenaDiscovery({
    chain: {
      arenaCount: async () => 1,
      arenaAddress: address,
      readVault: async () => ({ hcsTopicId: topicId, configHash: hash, status: "open" }),
    },
    factory: vault,
    configs: {} as ConfigStore,
    topics: { topicMessages: topics },
    topicIsOurs: async () => true,
    enroll,
    log: () => {},
  });
  await Promise.all([poll(), poll()]);
  expect(enroll).not.toHaveBeenCalled();
  expect(address).toHaveBeenCalledExactlyOnceWith(vault, 0);
  await Promise.all([poll(), poll()]);
  await poll();
  expect(enroll).toHaveBeenCalledExactlyOnceWith({ arenaId: 0, vault, topicId, name: "Guarded" });
});
