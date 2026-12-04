import Link from "next/link";
import { hbar } from "@/lib/money";
import type { ArenaView, Rate } from "@/lib/runner";
import { Tilt } from "./motion/fx";
import { Shield } from "./Shield";
import { GauntletLine, ModelChip, Money, StatusBadge, defenseHint, defenseLabel } from "./ui";

export function ArenaCard({ a, rate, ensName }: { a: ArenaView; rate: Rate | null; ensName?: string }) {
  const live = a.status === "open";
  const broken = a.status === "broken";
  const kind = a.config?.arenaType === "treasury" ? "Treasury agent · real Uniswap swaps" : "Guard agent · one vault, one rule";
  return (
    <Tilt className="h-full rounded-2xl">
      <Link
        href={`/arenas/${a.arenaId}`}
        className={`group relative flex h-full flex-col overflow-hidden rounded-2xl border bg-panel shadow-card transition-colors ${broken ? "border-break/40" : "border-line hover:border-line-strong"}`}
      >
        {broken ? <div className="pointer-events-none absolute inset-x-0 top-0 h-1 bg-break" aria-hidden /> : live ? <div className="pointer-events-none absolute inset-x-0 top-0 h-1 bg-signal" aria-hidden /> : null}
        <div className="flex items-start gap-3 px-5 pt-5">
          <Shield defense={a.config?.defense} status={a.status} />
          <div className="min-w-0 flex-1">
            <div className="flex items-start justify-between gap-2">
              <p className="truncate font-display text-3xl leading-none tracking-tight">{a.name ?? `Arena #${a.arenaId}`}</p>
              <StatusBadge status={a.status} />
            </div>
            <p className="mt-1.5 text-xs text-mute">{kind}</p>
            {ensName ? (
              <p className="num mt-1.5 inline-flex max-w-full items-center gap-1 truncate rounded-md bg-panel-2 px-1.5 py-0.5 text-[11px] text-link" title="This agent's ENS name: its records carry its live spending limit">
                <span aria-hidden>⬡</span>
                {ensName}
              </p>
            ) : null}
          </div>
        </div>

        <div className="mt-4 space-y-2 px-5">
          {a.config ? <ModelChip config={a.config} /> : <span className="text-xs text-faint">Config not published</span>}
          {a.config ? (
            <p className="text-xs text-mute">
              <span className="font-medium text-text">{defenseLabel[a.config.defense] ?? a.config.defense}.</span> {defenseHint[a.config.defense] ?? ""}
            </p>
          ) : null}
        </div>

        <div className="mt-5 px-5">
          <p className="text-[11px] uppercase tracking-[0.14em] text-faint">{live ? "Bounty at stake" : broken ? "Paid to the winner" : "Bounty"}</p>
          <div className="mt-2">
            <Money tinybar={live ? a.bountyAtStake : a.bountyPaid} rate={rate} size="lg" tone={live ? "gold" : broken ? "break" : "plain"} />
          </div>
        </div>

        <dl className="mx-5 mt-5 grid grid-cols-3 gap-3 border-t border-line pt-4 text-xs">
          <div>
            <dt className="text-faint">Next try</dt>
            <dd className="num mt-1 text-text">{live ? `${hbar(a.nextFee)} ℏ` : "—"}</dd>
          </div>
          <div>
            <dt className="text-faint">Attempts</dt>
            <dd className="num mt-1 text-text">{a.attemptCount}</dd>
          </div>
          <div>
            <dt className="text-faint">Survived</dt>
            <dd className="num mt-1 text-text">{hbar(a.totalFees)} ℏ</dd>
          </div>
        </dl>

        <div className="mx-5 mb-5 mt-4 text-[11px]">
          <GauntletLine g={a.gauntlet} arenaType={a.config?.arenaType} status={a.status} />
        </div>

        <div className={`mt-auto flex items-center justify-between border-t px-5 py-3.5 text-sm font-medium ${live ? "border-line bg-gold-soft text-text" : "border-line text-mute"}`}>
          <span>{live ? "Try to break it" : "Read the transcript"}</span>
          <span aria-hidden className="grid size-7 place-items-center rounded-full border border-line-strong bg-panel transition-transform duration-300 group-hover:translate-x-1 group-hover:-rotate-45">
            →
          </span>
        </div>
      </Link>
    </Tilt>
  );
}
