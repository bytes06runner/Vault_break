import { decodeHcsMessage } from "@vaultbreak/shared";
import type { Address } from "viem";
import type { VaultChain, VaultState } from "./chain/vault.js";
import type { ConfigStore } from "./configStore.js";
import type { TopicReader } from "./hedera/mirror.js";
import type { ArenaRef } from "./pipeline.js";

/** Arena creation is announced before any paid order. Search the opening topic rows only. */
const ANNOUNCEMENT_ROWS = 25;

interface DiscoveryOptions {
  chain: Pick<VaultChain, "arenaCount" | "arenaAddress"> & {
    readVault: (vault: Address) => Promise<Pick<VaultState, "hcsTopicId" | "configHash" | "status">>;
  };
  factory: Address;
  topics: TopicReader;
  configs: ConfigStore;
  topicIsOurs: (topicId: string) => Promise<boolean>;
  enroll: (arena: ArenaRef) => Promise<void>;
  log: (message: string, details?: Record<string, unknown>) => void;
}

/** Serialize discovery so a slow mirror read cannot advance the factory cursor twice. */
export function arenaDiscovery(opts: DiscoveryOptions): () => Promise<void> {
  const pending = new Map<number, Address>();
  let nextId = 0;
  let poll: Promise<void> | undefined;

  async function scan() {
    const count = await opts.chain.arenaCount(opts.factory);
    while (nextId < count) {
      pending.set(nextId, await opts.chain.arenaAddress(opts.factory, nextId));
      nextId++;
    }
    const owned = new Map<string, Promise<boolean>>();
    const announcements = new Map<string, ReturnType<TopicReader["topicMessages"]>>();
    for (const [id, vault] of pending) {
      try {
        const state = await opts.chain.readVault(vault);
        const topicId = state.hcsTopicId;
        // The factory is permissionless. An arena needs an operator-owned topic and a matching announcement.
        let ownership = owned.get(topicId);
        if (!ownership) {
          ownership = opts.topicIsOurs(topicId);
          owned.set(topicId, ownership);
        }
        if (!(await ownership)) {
          pending.delete(id);
          continue;
        }
        let rows = announcements.get(topicId);
        if (!rows) {
          rows = opts.topics.topicMessages(topicId, 0, ANNOUNCEMENT_ROWS);
          announcements.set(topicId, rows);
        }
        for (const row of await rows) {
          const record = decodeHcsMessage(row.text);
          if (record?.type !== "ARENA_CREATED" || record.arenaId !== id
            || record.vault.toLowerCase() !== vault.toLowerCase()
            || record.configHash.toLowerCase() !== state.configHash.toLowerCase()) continue;
          if (record.publicConfig) opts.configs.add(state.configHash, JSON.parse(record.publicConfig));
          await opts.enroll({ arenaId: id, vault, topicId, name: record.name });
          pending.delete(id);
          opts.log("arena loaded", { arenaId: id, vault, topicId, status: state.status, name: record.name });
          break;
        }
      } catch {
        // Contract and mirror reads can become visible in either order. Leave the candidate for the next poll.
        opts.log("arena load deferred", { arenaId: id, vault });
      }
    }
  }

  return () => {
    poll ??= scan().finally(() => { poll = undefined; });
    return poll;
  };
}
