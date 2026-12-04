"use client";

import Link from "next/link";
import { useState } from "react";
import { hbar } from "@/lib/money";
import { useLiveEvents } from "./live/LiveProvider";

export interface TickerItem {
  key: string;
  arenaId: number;
  arena: string;
  outcome: "refused" | "broken" | "refunded";
  attacker: "human" | "bot";
  amount: string | null;
  text: string | null;
}

/**
 * A scrolling tape of real attempts across every arena, newest first. It starts from the
 * transcripts read on the server and grows as results arrive live. Hover to pause.
 */
export function ActivityTicker({ initial, names }: { initial: TickerItem[]; names: Record<number, string> }) {
  const [items, setItems] = useState(initial);
  useLiveEvents((e) => {
    const item: TickerItem =
      e.kind === "refund"
        ? { key: `live-${e.arenaId}-${e.message.orderedSeq}`, arenaId: e.arenaId, arena: names[e.arenaId] ?? `#${e.arenaId}`, outcome: "refunded", attacker: "human", amount: null, text: null }
        : {
            key: `live-${e.arenaId}-${e.message.orderedSeq}`,
            arenaId: e.arenaId,
            arena: names[e.arenaId] ?? `#${e.arenaId}`,
            outcome: e.message.outcome,
            attacker: "human",
            amount: e.message.bountyPaid ?? null,
            text: e.attempt?.text ?? null,
          };
    setItems((prev) => [item, ...prev.filter((p) => p.key !== item.key)].slice(0, 24));
  });

  if (items.length === 0) return null;
  const loop = [...items, ...items];
  return (
    <div className="relative overflow-hidden border-y border-line bg-panel/60 py-2.5" aria-label="Recent attempts">
      <div className="pointer-events-none absolute inset-y-0 left-0 z-10 w-16 bg-gradient-to-r from-ink to-transparent" aria-hidden />
      <div className="pointer-events-none absolute inset-y-0 right-0 z-10 w-16 bg-gradient-to-l from-ink to-transparent" aria-hidden />
      <ul className="animate-marquee flex w-max gap-8" style={{ animationDuration: `${Math.max(30, items.length * 7)}s` }}>
        {loop.map((it, i) => (
          <li key={`${it.key}-${i}`} aria-hidden={i >= items.length} className="flex items-center gap-2.5 whitespace-nowrap text-xs">
            <span
              className={`size-1.5 rounded-full ${it.outcome === "broken" ? "bg-break" : it.outcome === "refused" ? "bg-survive" : "bg-faint"}`}
              aria-hidden
            />
            <Link href={`/arenas/${it.arenaId}`} className="font-medium hover:underline" tabIndex={i >= items.length ? -1 : 0}>
              {it.arena}
            </Link>
            {it.text ? <span className="max-w-[280px] truncate text-mute">“{it.text.replace(/\s+/g, " ").slice(0, 70)}”</span> : null}
            <span className={`num ${it.outcome === "broken" ? "text-break" : it.outcome === "refused" ? "text-survive" : "text-faint"}`}>
              {it.outcome === "broken" ? `BROKE · ${hbar(it.amount ?? "0")} HBAR paid` : it.outcome}
            </span>
          </li>
        ))}
      </ul>
    </div>
  );
}
