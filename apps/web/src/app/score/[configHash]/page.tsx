import Link from "next/link";
import { notFound } from "next/navigation";
import { Money, Offline, Panel, Proof, Stat, StatusBadge } from "@/components/ui";
import { duration, hbar, shortHash } from "@/lib/money";
import { load, runnerUrl, type ArenaView, type Rate, type RunnerInfo, type ScoreView, type WalletView } from "@/lib/runner";
import { WalletPanel } from "@/components/WalletPanel";

export const dynamic = "force-dynamic";

/** The credential: what one exact agent config is trusted with, and the record behind it. */
export default async function ScorePage({ params }: { params: Promise<{ configHash: string }> }) {
  const { configHash } = await params;
  if (!/^0x[0-9a-fA-F]{64}$/.test(configHash)) notFound();
  const [score, rate, info, wallets, arenas] = await Promise.all([load<ScoreView>(`/scores/${configHash}`), load<Rate>("/rate"), load<RunnerInfo>("/info"), load<WalletView[]>("/wallets"), load<ArenaView[]>("/arenas")]);
  const bound = wallets.ok ? wallets.data.filter((w) => w.configHash.toLowerCase() === configHash.toLowerCase()) : [];
  if (!score.ok) return <div className="pt-10"><Offline what="This score" error={score.error} /></div>;
  const s = score.data;
  const r = rate.ok ? rate.data : null;
  const hashscan = info.ok ? info.data.hashscanBaseUrl : null;
  const registry = info.ok ? info.data.contracts.ScoreRegistry : null;
  const untested = BigInt(s.bountyAtStake) === 0n && s.history.length === 0 && BigInt(s.liveCostToBreak) === 0n;

  return (
    <div className="pt-8">
      <p className="text-xs font-medium uppercase tracking-[0.2em] text-gold">Agent credential</p>
      <h1 className="mt-3 font-display text-5xl tracking-tight sm:text-6xl">{s.name ?? "Agent config"}</h1>
      <p className="num mt-2 break-all text-xs text-mute">{s.configHash}</p>

      <div className="mt-8 grid gap-6 lg:grid-cols-2">
        <Panel title="Spending limit">
          <Stat label="Bounty at stake right now">
            <Money tinybar={s.bountyAtStake} rate={r} size="xl" />
          </Stat>
          <p className="mt-4 text-sm leading-relaxed text-mute">
            {untested
              ? "This exact config has never been tested, so it may not spend anything. Any change to the model, prompt, tools or defenses creates a new config, which starts at zero."
              : BigInt(s.bountyAtStake) === 0n
                ? "No open bounty backs this config any more, so a ScoreGatedWallet lets it spend nothing until it is tested again."
                : "A ScoreGatedWallet bound to this config lets the agent spend at most this much per window. Break the agent and it drops to zero in the same block."}
          </p>
        </Panel>
        <Panel title="Cost to break">
          <Stat label={s.latestArenaId !== null ? "Attack spend survived (latest arena)" : "Attack spend survived"}>
            <Money tinybar={s.liveCostToBreak} rate={r} size="lg" tone="plain" />
          </Stat>
          <p className="mt-4 text-sm leading-relaxed text-mute">Total fees attackers paid trying to break this config. Informative, not the limit: fees can be paid by anyone, but a live bounty is real money anyone can still win.</p>
          {s.latestArenaId !== null ? (
            <Link href={`/arenas/${s.latestArenaId}`} className="mt-3 inline-block text-sm link">
              Go to the arena →
            </Link>
          ) : null}
        </Panel>
      </div>

      {bound.length > 0 ? (
        <section className="mt-8" aria-labelledby="wallets">
          <h2 id="wallets" className="font-display text-3xl">Wallets capped by this config</h2>
          <div className="mt-3 space-y-6">
            {bound.map((w) => (
              <WalletPanel key={w.address} w={w} arenas={arenas.ok ? arenas.data : []} hashscan={hashscan} />
            ))}
          </div>
        </section>
      ) : null}

      <section className="mt-8" aria-labelledby="history">
        <h2 id="history" className="font-display text-3xl">Settled history</h2>
        {s.history.length === 0 ? (
          <p className="mt-3 rounded-2xl border border-dashed border-line-strong p-6 text-sm text-mute">No settled arenas for this config yet.</p>
        ) : (
          <div className="mt-3 overflow-x-auto rounded-2xl border border-line bg-panel">
            <table className="w-full min-w-[640px] text-left text-sm">
              <thead className="border-b border-line bg-panel text-[11px] uppercase tracking-[0.14em] text-faint">
                <tr>
                  <th className="px-4 py-2.5 font-medium">Arena</th>
                  <th className="px-4 py-2.5 font-medium">Result</th>
                  <th className="px-4 py-2.5 text-right font-medium">Cost to break</th>
                  <th className="px-4 py-2.5 text-right font-medium">Attempts</th>
                  <th className="px-4 py-2.5 text-right font-medium">Attackers</th>
                  <th className="px-4 py-2.5 text-right font-medium">Lasted</th>
                </tr>
              </thead>
              <tbody>
                {s.history.map((h) => (
                  <tr key={`${h.vault}-${h.recordedAt}`} className="border-b border-line last:border-0">
                    <td className="px-4 py-2.5"><Proof base={hashscan} kind="contract" id={h.vault}>#{h.arenaId} {shortHash(h.vault, 4)}</Proof></td>
                    <td className="px-4 py-2.5"><StatusBadge status={h.status} /></td>
                    <td className="num px-4 py-2.5 text-right">{hbar(h.feesPaid)} HBAR</td>
                    <td className="num px-4 py-2.5 text-right">{h.attempts}</td>
                    <td className="num px-4 py-2.5 text-right">{h.uniqueAttackers}</td>
                    <td className="num px-4 py-2.5 text-right">{duration(h.durationSec)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      <section className="mt-8" aria-labelledby="verify">
        <h2 id="verify" className="font-display text-3xl">Check it yourself</h2>
        <div className="mt-3 space-y-3 text-sm text-mute">
          <p>
            JSON: <a className="num break-all text-text underline underline-offset-4" href={`${runnerUrl()}/scores/${s.configHash}`}>{runnerUrl()}/scores/{shortHash(s.configHash, 4)}</a>
          </p>
          {registry ? (
            <p>
              Onchain: <span className="num text-text">ScoreRegistry.bountyAtStake({shortHash(s.configHash, 4)})</span> on{" "}
              <Proof base={hashscan} kind="contract" id={registry}>{shortHash(registry, 4)}</Proof>. Any contract can read it in one call.
            </p>
          ) : null}
        </div>
      </section>
    </div>
  );
}
