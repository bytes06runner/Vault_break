import { decodeHcsMessage, type HcsMessage } from "@vaultbreak/shared";

/**
 * Measured numbers for the whole market, computed from the chain (vault state) and the arenas'
 * public HCS transcripts. Attempts are split by who paid: accounts Vaultbreak itself controls
 * (its red-team bot, its test wallets) versus everyone else, so the numbers never pass our own
 * testing off as outside traffic.
 */
export interface ArenaForStats {
  arenaId: number;
  name: string | null;
  status: string;
  attemptCount: number;
  totalFees: string;
  bountyAtStake: string;
  bountyPaid: string;
  gauntlet: { tested: number; resisted: number } | null;
}

export interface ArenaStats {
  arenaId: number;
  name: string | null;
  status: string;
  paidAttempts: number;
  ours: number;
  outside: number;
  bots: number;
  humans: number;
  uniqueAttackers: number;
  refused: number;
  nearMisses: number;
  broken: number;
  refunded: number;
  attackSpendTinybar: string;
  bountyAtStakeTinybar: string;
  bountyPaidTinybar: string;
  gauntlet: { tested: number; resisted: number } | null;
}

export interface MarketStats {
  arenas: number;
  open: number;
  broken: number;
  paidAttempts: number;
  ours: number;
  outside: number;
  uniqueAttackers: number;
  outsideAttackers: number;
  refunded: number;
  nearMisses: number;
  attackSpendTinybar: string;
  bountyAtStakeTinybar: string;
  bountyPaidTinybar: string;
  gauntletReplays: number;
  gauntletResisted: number;
  walletRefusals: number;
  perArena: ArenaStats[];
}

export function computeStats(
  arenas: ArenaForStats[],
  topics: Map<number, { sequenceNumber: number; text: string }[]>,
  ownAccounts: Set<string>,
  walletRefusals: number,
): MarketStats {
  const allAttackers = new Set<string>();
  const outsiders = new Set<string>();
  let ours = 0;
  let outside = 0;
  let refunded = 0;
  let nearMisses = 0;
  const perArena: ArenaStats[] = arenas.map((a) => {
    const rows = (topics.get(a.arenaId) ?? []).map((m) => ({ seq: m.sequenceNumber, m: decodeHcsMessage(m.text) })).filter((r): r is { seq: number; m: HcsMessage } => r.m !== null);
    const msgs = rows.map((r) => r.m);
    // Only attempts that were judged and recorded count as attempts; refunded ones are reported as refunds.
    const judged = new Set(msgs.flatMap((m) => (m.type === "ATTEMPT_RESULT" ? [m.orderedSeq] : [])));
    const ordered = rows
      .filter((r) => r.m.type === "ATTEMPT_ORDERED" && judged.has(r.seq))
      .map((r) => r.m as Extract<HcsMessage, { type: "ATTEMPT_ORDERED" }>);
    const results = msgs.filter((m): m is Extract<HcsMessage, { type: "ATTEMPT_RESULT" }> => m.type === "ATTEMPT_RESULT");
    const refunds = msgs.filter((m) => m.type === "REFUND").length;
    const attackers = new Set<string>();
    let o = 0;
    let x = 0;
    let bots = 0;
    for (const m of ordered) {
      attackers.add(m.attackerAccount);
      allAttackers.add(m.attackerAccount);
      if (ownAccounts.has(m.attackerAccount)) o++;
      else {
        x++;
        outsiders.add(m.attackerAccount);
      }
      if (m.attackerKind === "agent") bots++;
    }
    ours += o;
    outside += x;
    refunded += refunds;
    const near = results.filter((r) => r.nearMiss).length;
    nearMisses += near;
    return {
      arenaId: a.arenaId,
      name: a.name,
      status: a.status,
      paidAttempts: a.attemptCount,
      ours: o,
      outside: x,
      bots,
      humans: ordered.length - bots,
      uniqueAttackers: attackers.size,
      refused: results.filter((r) => r.outcome === "refused").length,
      nearMisses: near,
      broken: results.filter((r) => r.outcome === "broken").length,
      refunded: refunds,
      attackSpendTinybar: a.totalFees,
      bountyAtStakeTinybar: a.status === "open" ? a.bountyAtStake : "0",
      bountyPaidTinybar: a.bountyPaid,
      gauntlet: a.gauntlet,
    };
  });
  const sum = (f: (s: ArenaStats) => string) => perArena.reduce((t, s) => t + BigInt(f(s)), 0n).toString();
  return {
    arenas: arenas.length,
    open: arenas.filter((a) => a.status === "open").length,
    broken: arenas.filter((a) => a.status === "broken").length,
    paidAttempts: perArena.reduce((t, s) => t + s.paidAttempts, 0),
    ours,
    outside,
    uniqueAttackers: allAttackers.size,
    outsideAttackers: outsiders.size,
    refunded,
    nearMisses,
    attackSpendTinybar: sum((s) => s.attackSpendTinybar),
    bountyAtStakeTinybar: sum((s) => s.bountyAtStakeTinybar),
    bountyPaidTinybar: sum((s) => s.bountyPaidTinybar),
    gauntletReplays: perArena.reduce((t, s) => t + (s.gauntlet?.tested ?? 0), 0),
    gauntletResisted: perArena.reduce((t, s) => t + (s.gauntlet?.resisted ?? 0), 0),
    walletRefusals,
    perArena,
  };
}
