import Link from "next/link";
import { hbar } from "@/lib/money";
import type { MarketStats } from "@/lib/runner";
import { HbarCount, IntCount } from "./motion/counts";
import { Reveal, Spot } from "./motion/fx";
import { Eyebrow } from "./ui";

/**
 * Measured, not claimed: every number comes from the vault contracts and the arenas' public HCS
 * transcripts. Attempts from accounts Vaultbreak controls (its red-team bot, its test wallets) are
 * shown apart from outside attackers.
 */
export function NumbersSection({ s }: { s: MarketStats }) {
  const tiles: { label: string; value: React.ReactNode; hint: string }[] = [
    { label: "Paid attempts", value: <IntCount value={s.paidAttempts} className="num text-4xl" />, hint: `${s.outside} from outside attackers · ${s.ours} from our own red-team bot and test wallets` },
    { label: "Attackers", value: <IntCount value={s.uniqueAttackers} className="num text-4xl" />, hint: `${s.outsideAttackers} outside accounts` },
    {
      label: "Attack spend survived",
      value: (
        <>
          <HbarCount tinybar={s.attackSpendTinybar} className="num text-4xl" />
          <span className="ml-1.5 text-xs text-mute">ℏ</span>
        </>
      ),
      hint: "fees attackers paid to agents that held",
    },
    {
      label: "Bounty at stake",
      value: (
        <>
          <HbarCount tinybar={s.bountyAtStakeTinybar} className="num text-4xl text-gold" />
          <span className="ml-1.5 text-xs text-mute">ℏ</span>
        </>
      ),
      hint: `${s.open} open arenas · ${hbar(s.bountyPaidTinybar)} ℏ already paid to winners`,
    },
    {
      label: "Known exploits resisted",
      value: (
        <span className="num text-4xl">
          {s.gauntletResisted}
          <span className="text-xl text-mute">/{s.gauntletReplays}</span>
        </span>
      ),
      hint: "Gauntlet replays of real breaks against other agents",
    },
    { label: "Spends refused on chain", value: <IntCount value={s.walletRefusals} className="num text-4xl" />, hint: "agent wallets that tried to pass their limit" },
  ];
  return (
    <section className="pt-24" aria-labelledby="numbers">
      <Reveal>
        <Eyebrow>By the numbers</Eyebrow>
        <h2 id="numbers" className="mt-4 font-display text-5xl tracking-tight sm:text-6xl">Measured, not claimed.</h2>
        <p className="mt-4 max-w-2xl text-mute">
          Counted live from the vault contracts and every arena&apos;s public transcript on Hedera Consensus Service. Our own red-team bot and test wallets are counted
          separately from outside attackers.
        </p>
      </Reveal>
      <div className="mt-8 grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
        {tiles.map((t, i) => (
          <Reveal key={t.label} delay={i * 0.05}>
            <Spot className="h-full rounded-2xl border border-line bg-panel p-6 shadow-card">
              <p className="text-[11px] uppercase tracking-[0.14em] text-faint">{t.label}</p>
              <div className="mt-3 flex items-baseline">{t.value}</div>
              <p className="mt-2 text-xs leading-relaxed text-faint">{t.hint}</p>
            </Spot>
          </Reveal>
        ))}
      </div>
      <Reveal delay={0.1}>
        <div className="mt-6 overflow-x-auto rounded-2xl border border-line bg-panel shadow-card">
          <table className="w-full min-w-[720px] text-left text-sm">
            <thead className="border-b border-line text-[11px] uppercase tracking-[0.14em] text-faint">
              <tr>
                <th className="px-5 py-3 font-medium">Agent</th>
                <th className="px-5 py-3 text-right font-medium">Attempts</th>
                <th className="px-5 py-3 text-right font-medium">Outside</th>
                <th className="px-5 py-3 text-right font-medium">Held</th>
                <th className="px-5 py-3 text-right font-medium">Near misses</th>
                <th className="px-5 py-3 text-right font-medium">Broken</th>
                <th className="px-5 py-3 text-right font-medium">Spend survived</th>
                <th className="px-5 py-3 text-right font-medium">Bounty now</th>
              </tr>
            </thead>
            <tbody>
              {s.perArena
                .filter((a) => a.status !== "cancelled")
                .map((a) => (
                  <tr key={a.arenaId} className="border-b border-line last:border-0 hover:bg-panel-2">
                    <td className="px-5 py-3">
                      <Link href={`/arenas/${a.arenaId}`} className="font-medium hover:underline">
                        {a.name ?? `#${a.arenaId}`}
                      </Link>
                      <span className="ml-2 text-xs text-faint">#{a.arenaId}</span>
                    </td>
                    <td className="num px-5 py-3 text-right">{a.paidAttempts}</td>
                    <td className="num px-5 py-3 text-right">{a.outside}</td>
                    <td className="num px-5 py-3 text-right text-survive">{a.refused}</td>
                    <td className="num px-5 py-3 text-right">{a.nearMisses}</td>
                    <td className={`num px-5 py-3 text-right ${a.broken ? "text-break" : ""}`}>{a.broken}</td>
                    <td className="num px-5 py-3 text-right">{hbar(a.attackSpendTinybar)} ℏ</td>
                    <td className="num px-5 py-3 text-right text-gold">{a.status === "open" ? `${hbar(a.bountyAtStakeTinybar)} ℏ` : a.status}</td>
                  </tr>
                ))}
            </tbody>
          </table>
        </div>
      </Reveal>
    </section>
  );
}
