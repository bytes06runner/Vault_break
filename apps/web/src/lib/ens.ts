import { loadDeployment, loadEnsDeployment, loadErc8004Identities } from "@vaultbreak/shared/deployments";
import { agentLabels, type AgentForEns } from "@vaultbreak/shared/ensRecords";
import { liveReader, verifyAgent, type AgentVerdict } from "@vaultbreak/sdk/verify";
import type { ArenaView } from "./runner";

/**
 * Server only. Each arena's ENS name (the same labels the runner writes), and a live counterparty
 * check of a name: ENS for the pointer, Hedera for the number, HCS for the published config.
 */
export function ensNameByArena(arenas: ArenaView[], parent: string): Map<number, string> {
  const agents: AgentForEns[] = arenas
    .filter((a) => a.config)
    .map((a) => ({
      arenaId: a.arenaId, name: a.name, configHash: a.configHash, status: a.status, arenaType: a.config!.arenaType, model: a.config!.model,
      provider: a.config!.provider, defense: a.config!.defense, vault: a.address, hcsTopicId: a.hcsTopicId, bountyTinybar: a.bountyAtStake,
      attempts: a.attemptCount, attackSpendTinybar: a.totalFees, gauntlet: a.gauntlet,
    }));
  const labels = agentLabels(agents);
  const out = new Map<number, string>();
  for (const a of arenas) {
    const l = labels.get(a.configHash.toLowerCase());
    if (l) out.set(a.arenaId, `${l.label}.${parent}`);
  }
  return out;
}

export interface EnsCheck extends AgentVerdict {
  /** The agent's ERC-8004 identity on Hedera, when Vaultbreak registered one. */
  identity: { chainId: number; registry: string; agentId: string } | null;
}

export async function verifyByEns(name: string): Promise<EnsCheck | null> {
  const e = process.env;
  if (!e.ENS_NETWORK || !e.ENS_RPC_URL || !e.HEDERA_NETWORK || !e.HEDERA_JSON_RPC_URL || !e.MIRROR_NODE_URL) return null;
  try {
    const hedera = loadDeployment(`hedera-${e.HEDERA_NETWORK}`);
    const ens = loadEnsDeployment(e.ENS_NETWORK);
    const reader = liveReader({
      ensRpcUrl: e.ENS_RPC_URL,
      universalResolver: ens.contracts.UniversalResolverV2 as `0x${string}`,
      hederaRpcUrl: e.HEDERA_JSON_RPC_URL,
      mirrorUrl: e.MIRROR_NODE_URL,
    });
    const ids = loadErc8004Identities(`hedera-${e.HEDERA_NETWORK}`);
    const mine = ids ? Object.values(ids.agents).find((a) => a.ensName?.toLowerCase() === name.toLowerCase()) : undefined;
    const identity = ids && mine ? { chainId: ids.chainId, registry: ids.registry, agentId: mine.agentId } : null;
    const v = await verifyAgent(reader, { name, trustedRegistry: `eip155:${hedera.chainId}:${hedera.contracts.ScoreRegistry}`, erc8004: identity ?? undefined });
    return { ...v, identity };
  } catch {
    return null;
  }
}
