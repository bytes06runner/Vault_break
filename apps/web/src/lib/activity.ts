import type { TickerItem } from "@/components/ActivityTicker";
import { loadFeed, type ArenaView } from "./runner";

/** The latest answered attempts across all arenas, newest first, read from their HCS transcripts. */
export async function recentActivity(arenas: ArenaView[], limit = 16): Promise<TickerItem[]> {
  const feeds = await Promise.all(arenas.map(async (a) => ({ a, feed: await loadFeed(a.arenaId) })));
  const rows: (TickerItem & { at: string })[] = [];
  for (const { a, feed } of feeds) {
    if (!feed.ok) continue;
    const ordered = new Map<number, { text: string; kind: "human" | "agent" }>();
    for (const it of feed.data) {
      if (it.message.type === "ATTEMPT_ORDERED") ordered.set(it.sequenceNumber, { text: it.message.message, kind: it.message.attackerKind });
    }
    for (const it of feed.data) {
      const m = it.message;
      if (m.type !== "ATTEMPT_RESULT" && m.type !== "REFUND") continue;
      const o = ordered.get(m.orderedSeq);
      rows.push({
        key: `${a.arenaId}-${m.orderedSeq}`,
        arenaId: a.arenaId,
        arena: a.name ?? `#${a.arenaId}`,
        outcome: m.type === "REFUND" ? "refunded" : m.outcome,
        attacker: o?.kind === "agent" ? "bot" : "human",
        amount: m.type === "ATTEMPT_RESULT" ? (m.bountyPaid ?? null) : null,
        text: o?.text ?? null,
        at: it.consensusTimestamp,
      });
    }
  }
  return rows
    .sort((x, y) => (x.at < y.at ? 1 : -1))
    .slice(0, limit)
    .map(({ at: _at, ...r }) => r);
}
