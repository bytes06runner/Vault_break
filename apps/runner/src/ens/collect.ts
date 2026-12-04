import type { AgentForEns, Erc8004State } from "@vaultbreak/shared";
import { desiredRecords, type EnsNameRecords } from "./sync.js";

/** Everything the ENS records need, read from the runner's own public API (the same numbers the site shows). */
interface ArenaApi {
  arenaId: number;
  name: string | null;
  configHash: string;
  status: string;
  address: string;
  hcsTopicId: string;
  bountyAtStake: string;
  attemptCount: number;
  totalFees: string;
  gauntlet: { tested: number; resisted: number } | null;
  config: { arenaType: string; model: string; provider: string; defense: string; mandate?: { chainId: number; treasury: string } } | null;
}

export async function collectDesired(opts: {
  runnerUrl: string;
  siteUrl: string;
  parent: string;
  erc8004?: Erc8004State | null;
  fetchImpl?: typeof fetch;
}): Promise<EnsNameRecords[]> {
  const base = opts.runnerUrl.replace(/\/+$/, "");
  const f = opts.fetchImpl ?? fetch;
  const get = async <T>(p: string) => {
    const r = await f(`${base}${p}`);
    if (!r.ok) throw new Error(`runner ${p}: ${r.status}`);
    return (await r.json()) as T;
  };
  const [arenas, rate, wallets, info] = await Promise.all([
    get<ArenaApi[]>("/arenas"),
    get<{ centEquivalent: number; hbarEquivalent: number }>("/rate"),
    get<{ configHash: string; address: string }[]>("/wallets"),
    get<{ chainId: number; contracts: { ScoreRegistry: string } }>("/info"),
  ]);
  const agents: AgentForEns[] = arenas
    .filter((a) => a.config)
    .map((a) => ({
      arenaId: a.arenaId,
      name: a.name,
      configHash: a.configHash,
      status: a.status,
      arenaType: a.config!.arenaType,
      model: a.config!.model,
      provider: a.config!.provider,
      defense: a.config!.defense,
      vault: a.address,
      hcsTopicId: a.hcsTopicId,
      bountyTinybar: a.bountyAtStake,
      attempts: a.attemptCount,
      attackSpendTinybar: a.totalFees,
      gauntlet: a.gauntlet,
    }));
  const treasury = new Map<string, { chainId: number; address: string }>();
  for (const a of arenas) if (a.config?.mandate) treasury.set(a.configHash.toLowerCase(), { chainId: a.config.mandate.chainId, address: a.config.mandate.treasury });
  return desiredRecords({
    parent: opts.parent,
    arenas: agents,
    wallets: new Map(wallets.map((w) => [w.configHash.toLowerCase(), w.address])),
    treasury,
    erc8004: opts.erc8004
      ? { chainId: opts.erc8004.chainId, registry: opts.erc8004.registry, ids: new Map(Object.entries(opts.erc8004.agents).map(([h, a]) => [h.toLowerCase(), a.agentId])) }
      : null,
    ctx: { siteUrl: opts.siteUrl, hederaChainId: info.chainId, registry: info.contracts.ScoreRegistry, rate, updated: new Date().toISOString().slice(0, 16) + "Z" },
  });
}
