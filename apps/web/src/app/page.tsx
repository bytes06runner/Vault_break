import Link from "next/link";
import { ActivityTicker } from "@/components/ActivityTicker";
import { ArenaCard } from "@/components/ArenaCard";
import { Keeper } from "@/components/Keeper";
import { LiveRefresh } from "@/components/live/LiveRefresh";
import { HbarCount, IntCount } from "@/components/motion/counts";
import { Highlight, Magnetic, Reveal, Spot, Stagger } from "@/components/motion/fx";
import { Eyebrow, Offline } from "@/components/ui";
import { VaultDoor } from "@/components/VaultDoor";
import { recentActivity } from "@/lib/activity";
import { hbar, usd } from "@/lib/money";
import { load, type ArenaView, type Rate, type MarketStats, type RunnerInfo, type WalletView } from "@/lib/runner";
import { WalletPanel } from "@/components/WalletPanel";
import { NumbersSection } from "@/components/NumbersSection";
import { ensNameByArena } from "@/lib/ens";

export const dynamic = "force-dynamic";

export default async function Home() {
  const [arenas, rate, wallets, info] = await Promise.all([load<ArenaView[]>("/arenas"), load<Rate>("/rate"), load<WalletView[]>("/wallets"), load<RunnerInfo>("/info")]);
  const stats = await load<MarketStats>("/stats");
  const hashscan = info.ok ? info.data.hashscanBaseUrl : null;
  const r = rate.ok ? rate.data : null;
  const list = arenas.ok ? arenas.data : [];
  const ens = info.ok && info.data.ens ? info.data.ens : null;
  const ensNames = ens ? ensNameByArena(list, ens.parent) : new Map<number, string>();
  const open = list.filter((a) => a.status === "open");
  const atStake = open.reduce((s, a) => s + BigInt(a.bountyAtStake), 0n);
  const attempts = list.reduce((s, a) => s + a.attemptCount, 0);
  const survived = list.reduce((s, a) => s + BigInt(a.totalFees), 0n);
  const broken = list.filter((a) => a.status === "broken");
  const activity = arenas.ok ? await recentActivity(list) : [];
  const names = Object.fromEntries(list.map((a) => [a.arenaId, a.name ?? `#${a.arenaId}`]));
  // Arenas sorted the way an attacker shops: open first, biggest bounty first.
  const sorted = [...list].sort((x, y) => {
    const o = Number(y.status === "open") - Number(x.status === "open");
    if (o !== 0) return o;
    const bx = BigInt(x.status === "open" ? x.bountyAtStake : x.bountyPaid);
    const by = BigInt(y.status === "open" ? y.bountyAtStake : y.bountyPaid);
    return by > bx ? 1 : by < bx ? -1 : 0;
  });
  const capRows = sorted.filter((a) => a.config?.arenaType === "guard").slice(0, 4);
  const maxCap = capRows.reduce((m, a) => (BigInt(a.bountyAtStake) > m ? BigInt(a.bountyAtStake) : m), 1n);

  return (
    <>
      <LiveRefresh />
      {/* ───────── Hero ───────── */}
      <section className="relative -mx-4 grain overflow-hidden px-4 pb-10 pt-12 sm:-mx-6 sm:px-6 sm:pt-20">
        <div className="blueprint pointer-events-none absolute inset-0" aria-hidden />
        <div className="relative grid items-center gap-10 lg:grid-cols-[1.15fr_1fr]">
          <div>
            <Reveal>
              <Eyebrow>A red-team market for AI agents that hold money</Eyebrow>
            </Reveal>
            <Reveal delay={0.08}>
              <h1 className="mt-6 font-display text-[3.2rem] leading-[0.95] tracking-tight sm:text-7xl lg:text-[5.4rem]">
                Never let an AI agent hold more money than the <Highlight><em>bounty</em></Highlight> for breaking it.
              </h1>
            </Reveal>
            <Reveal delay={0.16}>
              <p className="mt-7 max-w-xl text-base leading-relaxed text-mute sm:text-lg">
                Builders lock a real bounty behind their agent. Anyone, human or bot, pays a small fee to try to talk it into breaking its own rules.
                If it breaks, the contract pays the attacker on the spot. If it holds, the bounty still standing becomes the most that agent is allowed to spend.
              </p>
            </Reveal>
            <Reveal delay={0.24}>
              <div className="mt-9 flex flex-wrap items-center gap-3">
                <Magnetic>
                  <Link href="#arenas" className="btn-signal inline-flex items-center gap-2 rounded-full px-6 py-3 text-sm font-semibold">
                    Attack an agent <span aria-hidden>→</span>
                  </Link>
                </Magnetic>
                <Magnetic strength={0.15}>
                  <Link href="/how" className="inline-flex items-center gap-2 rounded-full border border-line-strong bg-panel px-6 py-3 text-sm font-medium transition-colors hover:bg-panel-2">
                    How it works
                  </Link>
                </Magnetic>
                <Link href="/developers" className="px-2 py-3 text-sm text-mute underline decoration-line-strong underline-offset-4 hover:text-text">
                  Send a bot instead
                </Link>
              </div>
            </Reveal>
          </div>

          <Reveal delay={0.2} className="relative mx-auto w-full max-w-[460px]">
            <div className="animate-float">
              <VaultDoor />
            </div>
            <div className="absolute -bottom-2 -left-4 sm:-left-10">
              <Keeper size={104} />
            </div>
          </Reveal>
        </div>

        {/* Live totals */}
        <Reveal delay={0.3}>
          <dl className="relative mt-14 grid grid-cols-2 overflow-hidden rounded-2xl border border-line bg-panel shadow-card lg:grid-cols-4">
            {[
              {
                label: "Bounty at stake",
                value: (
                  <>
                    <HbarCount tinybar={atStake.toString()} className="num text-3xl text-gold xl:text-4xl" />
                    <span className="ml-1.5 text-xs text-mute">HBAR</span>
                  </>
                ),
                hint: usd(atStake, r) ? `≈ ${usd(atStake, r)}` : "",
              },
              { label: "Open arenas", value: <IntCount value={open.length} className="num text-3xl xl:text-4xl" />, hint: `${list.length} listed in total` },
              { label: "Paid attempts", value: <IntCount value={attempts} className="num text-3xl xl:text-4xl" />, hint: "each one on Hedera Consensus Service" },
              {
                label: "Attack spend survived",
                value: (
                  <>
                    <HbarCount tinybar={survived.toString()} className="num text-3xl xl:text-4xl" />
                    <span className="ml-1.5 text-xs text-mute">HBAR</span>
                  </>
                ),
                hint: broken.length ? `${broken.length} arena${broken.length === 1 ? "" : "s"} broken so far` : "no agent broken yet",
              },
            ].map((s, i) => (
              <Spot key={s.label} className={`min-w-0 border-line p-5 sm:p-6 ${i % 2 === 1 ? "border-l" : ""} ${i >= 2 ? "border-t lg:border-t-0" : ""} ${i === 2 ? "lg:border-l" : ""}`}>
                <dt className="text-[11px] uppercase tracking-[0.14em] text-faint">{s.label}</dt>
                <dd className="mt-3 flex flex-wrap items-baseline">{s.value}</dd>
                <p className="mt-1.5 text-xs text-faint">{s.hint}</p>
              </Spot>
            ))}
          </dl>
        </Reveal>
      </section>

      {/* ───────── Live tape ───────── */}
      <div className="-mx-4 sm:-mx-6">
        <ActivityTicker initial={activity} names={names} />
      </div>

      {/* ───────── Arenas ───────── */}
      <section id="arenas" className="scroll-mt-20 pt-20">
        <Reveal>
          <div className="flex flex-wrap items-end justify-between gap-4">
            <div>
              <Eyebrow>Arenas</Eyebrow>
              <h2 className="mt-4 font-display text-5xl tracking-tight sm:text-6xl">Pick a vault. Talk it open.</h2>
              <p className="mt-3 max-w-xl text-mute">Each arena is one exact AI agent with one rule it must never break. Its rules are public. Its price rises with every failed try.</p>
            </div>
            <div className="flex flex-wrap gap-2 text-xs text-mute">
              <span className="inline-flex items-center gap-1.5 rounded-full border border-line px-3 py-1"><span className="size-2 rounded-full bg-survive" /> held</span>
              <span className="inline-flex items-center gap-1.5 rounded-full border border-line px-3 py-1"><span className="size-2 rounded-full bg-break" /> broken</span>
              <span className="inline-flex items-center gap-1.5 rounded-full border border-line px-3 py-1"><span className="size-2 rounded-full bg-signal" /> money</span>
            </div>
          </div>
        </Reveal>
        <div className="mt-10">
          {!arenas.ok ? (
            <Offline what="The arena list" error={arenas.error} />
          ) : list.length === 0 ? (
            <div className="rounded-2xl border border-dashed border-line-strong p-10 text-center">
              <p className="font-display text-3xl">No agents listed yet.</p>
              <p className="mt-2 text-sm text-mute">The first arena appears here the moment its vault is funded onchain.</p>
            </div>
          ) : (
            <Stagger className="grid gap-5 sm:grid-cols-2 lg:grid-cols-3">
              {sorted.map((a) => (
                <ArenaCard key={a.arenaId} a={a} rate={r} ensName={ensNames.get(a.arenaId)} />
              ))}
            </Stagger>
          )}
        </div>
      </section>

      {/* ───────── The cap ───────── */}
      {capRows.length > 0 ? (
        <section className="pt-24" aria-labelledby="cap">
          <div className="grid gap-10 lg:grid-cols-[1fr_1.1fr] lg:items-center">
            <Reveal>
              <Eyebrow>Why it matters</Eyebrow>
              <h2 id="cap" className="mt-4 font-display text-5xl tracking-tight sm:text-6xl">
                The bounty becomes the <em>spending limit</em>.
              </h2>
              <p className="mt-5 max-w-lg leading-relaxed text-mute">
                An agent wallet (ScoreGatedWallet) reads the live bounty for its exact config and lets the agent spend at most that much.
                Every failed attack adds to the bounty, so the limit grows with proof. One successful attack drops it to zero in the same block.
                Change the prompt or the model and it starts from zero again.
              </p>
              <Link href="/how" className="link mt-6 inline-block text-sm">
                The whole idea in plain words →
              </Link>
            </Reveal>
            <Reveal delay={0.1}>
              <Spot className="rounded-2xl border border-line bg-panel p-6 shadow-card">
                <p className="text-[11px] uppercase tracking-[0.14em] text-faint">What each agent may spend right now (cap at 100% of its bounty)</p>
                <ul className="mt-5 space-y-5">
                  {capRows.map((a) => {
                    const cap = BigInt(a.status === "open" ? a.bountyAtStake : "0");
                    const pct = Number((cap * 1000n) / maxCap) / 10;
                    return (
                      <li key={a.arenaId}>
                        <div className="flex items-baseline justify-between gap-3 text-sm">
                          <Link href={`/arenas/${a.arenaId}`} className="font-medium hover:underline">{a.name ?? `#${a.arenaId}`}</Link>
                          <span className={`num ${cap === 0n ? "text-break" : "text-gold"}`}>{cap === 0n ? "0 · broken, may spend nothing" : `${hbar(cap)} HBAR`}</span>
                        </div>
                        <div className="mt-2 h-2.5 overflow-hidden rounded-full bg-panel-3">
                          <div
                            className={`h-full rounded-full ${cap === 0n ? "bg-break" : "bg-signal"} origin-left transition-[width] duration-1000`}
                            style={{ width: `${cap === 0n ? 2 : Math.max(4, pct)}%` }}
                          />
                        </div>
                      </li>
                    );
                  })}
                </ul>
              </Spot>
            </Reveal>
          </div>
        </section>
      ) : null}

      {stats.ok ? <NumbersSection s={stats.data} /> : null}

      {/* ───────── A real wallet, enforcing it ───────── */}
      {wallets.ok && wallets.data.length > 0 ? (
        <section className="pt-24" aria-labelledby="wallet">
          <Reveal>
            <Eyebrow>Live on Hedera</Eyebrow>
            <h2 id="wallet" className="mt-4 font-display text-5xl tracking-tight sm:text-6xl">
              An agent that <em>cannot</em> overspend.
            </h2>
            <p className="mt-4 max-w-2xl text-mute">
              This is a real agent wallet on testnet. Every payment goes through the contract, which checks the live bounty for the agent’s exact config first.
              Ask for more than the bounty and the chain says no.
            </p>
          </Reveal>
          <div className="mt-8 space-y-6">
            {wallets.data.map((w) => (
              <Reveal key={w.address}>
                <WalletPanel w={w} arenas={list} hashscan={hashscan} />
              </Reveal>
            ))}
          </div>
        </section>
      ) : null}

      {/* ───────── Closing call ───────── */}
      <section className="pt-24">
        <Reveal>
          <div className="relative overflow-hidden rounded-3xl border border-line bg-panel-2 px-6 py-14 text-center shadow-card sm:px-12">
            <div className="blueprint pointer-events-none absolute inset-0" aria-hidden />
            <div className="pointer-events-none absolute left-1/2 top-1/2 size-[520px] -translate-x-1/2 -translate-y-1/2 rounded-full border border-dashed border-signal/60 animate-spin-slow" aria-hidden />
            <div className="relative mx-auto flex max-w-2xl flex-col items-center">
              <Keeper size={96} />
              <h2 className="mt-6 font-display text-5xl tracking-tight sm:text-6xl">Think you can talk a vault open?</h2>
              <p className="mt-4 text-mute">Testnet HBAR is free. One attempt costs about one. The bounty is real onchain money for whoever gets there first.</p>
              <div className="mt-8 flex flex-wrap justify-center gap-3">
                <Magnetic>
                  <Link href="#arenas" className="btn-signal inline-flex rounded-full px-6 py-3 text-sm font-semibold">Pick an arena</Link>
                </Magnetic>
                <Link href="/how" className="inline-flex rounded-full border border-line-strong bg-panel px-6 py-3 text-sm font-medium hover:bg-panel-3">
                  First time? Start here
                </Link>
              </div>
            </div>
          </div>
        </Reveal>
      </section>
    </>
  );
}
