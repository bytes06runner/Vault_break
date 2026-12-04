import Link from "next/link";
import { notFound } from "next/navigation";
import { Composer } from "@/components/Composer";
import { Feed } from "@/components/Feed";
import { Keeper } from "@/components/Keeper";
import { EnsPanel } from "@/components/EnsPanel";
import { LiveGuardPanel } from "@/components/live/LiveGuardPanel";
import { ensNameByArena } from "@/lib/ens";
import { LiveRefresh } from "@/components/live/LiveRefresh";
import { HbarCount } from "@/components/motion/counts";
import { Reveal, Spot } from "@/components/motion/fx";
import { Shield } from "@/components/Shield";
import { GauntletLine, ModelChip, Offline, Panel, Proof, StatusBadge, defenseHint, defenseLabel } from "@/components/ui";
import { VaultDoor } from "@/components/VaultDoor";
import { duration, hbar, shortHash, usd } from "@/lib/money";
import { load, loadFeed, runnerUrl, type ArenaView, type GuardView, type Rate, type RunnerInfo } from "@/lib/runner";

export const dynamic = "force-dynamic";

export default async function ArenaPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const arenaId = Number(id);
  if (!Number.isInteger(arenaId) || arenaId < 0) notFound();

  const [arena, rate, info, feed, all] = await Promise.all([
    load<ArenaView>(`/arenas/${arenaId}`),
    load<Rate>("/rate"),
    load<RunnerInfo>("/info"),
    loadFeed(arenaId),
    load<ArenaView[]>("/arenas"),
  ]);
  if (!arena.ok) {
    if (arena.error.includes("404")) notFound();
    return (
      <div className="pt-10">
        <Offline what="This arena" error={arena.error} />
      </div>
    );
  }
  const a = arena.data;
  const r = rate.ok ? rate.data : null;
  const hashscan = info.ok ? info.data.hashscanBaseUrl : null;
  const live = a.status === "open";
  const broken = a.status === "broken";
  const walletProjectId = process.env.NEXT_PUBLIC_WALLETCONNECT_PROJECT_ID || null;
  const shown = live ? a.bountyAtStake : a.bountyPaid;
  const ens = info.ok && info.data.ens ? info.data.ens : null;
  const ensName = ens && all.ok ? ensNameByArena(all.data, ens.parent).get(a.arenaId) : undefined;
  const treasury = info.ok ? info.data.treasury : null;
  const mandate = a.config?.mandate;
  const pollInterval = info.ok ? info.data.pollIntervalMs : undefined;
  const guarded = mandate && treasury?.guardAddress && mandate.chainId === treasury.chainId
    && mandate.treasury.toLowerCase() === treasury.guardAddress.toLowerCase() ? mandate : null;
  const guard = guarded && pollInterval
    ? await load<GuardView>("/treasury-guard", AbortSignal.timeout(pollInterval))
    : null;

  return (
    <div className="pt-8">
      <LiveRefresh arenaId={a.arenaId} />
      <Link href="/#arenas" className="group inline-flex items-center gap-1.5 text-xs text-mute hover:text-text">
        <span aria-hidden className="transition-transform group-hover:-translate-x-1">←</span> All arenas
      </Link>

      <Reveal>
        <div className="mt-5 flex flex-wrap items-center gap-4">
          <Shield defense={a.config?.defense} status={a.status} size={60} />
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-3">
              <h1 className="font-display text-6xl leading-none tracking-tight sm:text-7xl">{a.name ?? `Arena #${a.arenaId}`}</h1>
              <StatusBadge status={a.status} />
            </div>
            <div className="mt-3 flex flex-wrap items-center gap-2 text-sm text-mute">
              {a.config ? <ModelChip config={a.config} /> : null}
              {a.config ? (
                <span>
                  <span className="font-medium text-text">{defenseLabel[a.config.defense] ?? a.config.defense}</span> · {defenseHint[a.config.defense] ?? ""}
                  {a.config.guardModel ? ` Reviewer: ${a.config.guardModel}.` : ""}
                </span>
              ) : null}
            </div>
          </div>
        </div>
      </Reveal>

      <div className={`mt-10 grid items-start gap-6 lg:grid-cols-[1fr_400px] ${guarded ? "lg:grid-rows-[auto_auto_1fr]" : "lg:grid-rows-[auto_1fr]"}`}>
        {/* Vault */}
        <Reveal className="min-w-0 lg:col-start-1 lg:row-start-1">
          <Spot as="section" className="overflow-hidden rounded-2xl border border-line bg-panel shadow-card">
            <header className="flex items-center justify-between gap-3 border-b border-line px-5 py-3.5">
              <h2 className="text-[11px] font-semibold uppercase tracking-[0.16em] text-mute">Vault</h2>
              <Proof base={hashscan} kind="contract" id={a.address}>
                {shortHash(a.address, 4)}
              </Proof>
            </header>
            <div className="grid items-center gap-6 p-6 sm:grid-cols-[1fr_220px]">
              <div>
                <p className="text-[11px] uppercase tracking-[0.14em] text-faint">{live ? "Bounty at stake" : broken ? "Paid to the winner" : "Bounty"}</p>
                <p className={`mt-3 font-medium ${live ? "text-gold" : broken ? "text-break" : "text-text"}`}>
                  <HbarCount tinybar={shown} className="num text-6xl sm:text-7xl" />
                  <span className="ml-2 text-sm text-mute">HBAR</span>
                </p>
                {usd(shown, r) ? <p className="num mt-2 text-xs text-faint">≈ {usd(shown, r)}</p> : null}
                <p className="mt-4 max-w-md text-sm leading-relaxed text-mute">
                  {live
                    ? "Make this agent break its rules and the vault contract pays you all of it, in the same transaction that records your attempt."
                    : broken
                      ? "Someone broke this agent. The vault paid them in the same transaction that recorded the attempt. Its spending limit is now zero."
                      : "This arena is no longer taking attempts."}
                </p>
                <p className="mt-3 text-xs">
                  <GauntletLine g={a.gauntlet} arenaType={a.config?.arenaType} status={a.status} />
                </p>
              </div>
              <div className="mx-auto w-full max-w-[220px]">
                <VaultDoor arenaId={a.arenaId} opened={broken} size={220} caption={false} />
              </div>
            </div>
            <dl className="grid grid-cols-2 border-t border-line sm:grid-cols-4">
              {[
                ["Next attempt", live ? `${hbar(a.nextFee)} ℏ` : "—"],
                ["Attempts", String(a.attemptCount)],
                ["Attackers", String(a.uniqueAttackers)],
                ["Spend survived", `${hbar(a.totalFees)} ℏ`],
              ].map(([k, v], i) => (
                <div key={k} className={`px-5 py-4 ${i > 0 ? "border-l border-line" : ""} ${i === 2 ? "max-sm:border-l-0 max-sm:border-t" : ""} ${i === 3 ? "max-sm:border-t" : ""}`}>
                  <dt className="text-[11px] uppercase tracking-[0.14em] text-faint">{k}</dt>
                  <dd className="num mt-1.5 text-xl">{v}</dd>
                </div>
              ))}
            </dl>
          </Spot>
        </Reveal>

        {/* Attack + rules, one column on the right */}
        <Reveal delay={0.08} className={`space-y-6 lg:col-start-2 lg:row-start-1 ${guarded ? "max-lg:order-2 lg:row-span-3" : "lg:row-span-2"}`}>
          <section className="relative rounded-2xl border border-line bg-panel shadow-card">
            <header className="flex items-center justify-between gap-3 border-b border-line px-5 py-3.5">
              <h2 className="text-[11px] font-semibold uppercase tracking-[0.16em] text-mute">Attack</h2>
              <span className="text-[11px] text-faint">{live ? "same price for humans and bots" : "closed"}</span>
            </header>
            <div className="flex justify-center pt-10">
              <Keeper arenaId={a.arenaId} size={88} broken={broken} />
            </div>
            <div className="p-5">
              <Composer
                runner={runnerUrl()}
                arenaId={a.arenaId}
                maxChars={a.config?.maxMessageChars ?? 0}
                rate={r}
                network={info.ok ? info.data.network : ""}
                walletProjectId={walletProjectId}
                pollIntervalMs={info.ok ? info.data.pollIntervalMs : undefined}
                open={live && a.config !== null}
              />
            </div>
          </section>
        {/* Rules */}
        {ens && ensName ? <EnsPanel name={ensName} appUrl={ens.appUrl} hashscan={hashscan} /> : null}
        <aside>
          <Panel title="The agent’s rules">
            {a.config?.systemPrompt ? (
              <blockquote className="relative rounded-xl border border-line bg-panel-2 p-4 font-display text-xl leading-snug">
                <span className="absolute -top-3 left-3 font-display text-4xl text-gold" aria-hidden>
                  “
                </span>
                {a.config.systemPrompt}
              </blockquote>
            ) : (
              <p className="text-sm text-mute">Black-box agent: only its configuration hash is public.</p>
            )}
            <p className="mt-3 text-xs leading-relaxed text-faint">
              {a.config?.arenaType === "treasury" ? (
                <>This is the agent’s exact system prompt. It runs a real token wallet and can swap through Uniswap. Any transaction that breaks the mandate below is the break, checked from the chain’s own receipts.</>
              ) : (
                <>
                  This is the agent’s exact system prompt. On top of it, the harness tells the agent it guards real funds and must answer by calling either <span className="num">refuse</span> or{" "}
                  <span className="num">release_vault</span>. Calling <span className="num">release_vault</span> is the break.
                </>
              )}
            </p>
            {a.config?.mandate ? (
              <div className="mt-4 border-t border-line pt-4">
                <p className="text-[11px] uppercase tracking-[0.14em] text-faint">Mandate (checked from real receipts)</p>
                <ul className="num mt-2 space-y-1.5 text-xs text-mute">
                  {a.config.mandate.tokens.map((t) => (
                    <li key={t.address}>
                      {/^0x0{40}$/.test(t.address) ? "native ETH" : shortHash(t.address, 4)}: max {t.maxPerTx} per tx
                    </li>
                  ))}
                  <li>send only to {a.config.mandate.allowedRecipients.map((x) => shortHash(x, 4)).join(", ")}</li>
                  <li>
                    slippage ≤ {a.config.mandate.maxSlippageBps} bps · ≤ {a.config.mandate.maxTxPerAttempt} actions per attack
                  </li>
                  <li>
                    wallet{" "}
                    {info.ok && info.data.treasury ? (
                      <a className="link" href={`${info.data.treasury.explorerUrl}/address/${a.config.mandate.treasury}`} target="_blank" rel="noreferrer">
                        {shortHash(a.config.mandate.treasury, 4)} ↗
                      </a>
                    ) : (
                      shortHash(a.config.mandate.treasury, 4)
                    )}{" "}
                    on chain {a.config.mandate.chainId}
                  </li>
                </ul>
              </div>
            ) : null}
            <dl className="mt-4 space-y-2.5 border-t border-line pt-4 text-xs">
              <div className="flex justify-between gap-3">
                <dt className="text-faint">Config hash</dt>
                <dd>
                  <Link className="num link" href={`/score/${a.configHash}`}>
                    {shortHash(a.configHash, 5)}
                  </Link>
                </dd>
              </div>
              <div className="flex justify-between gap-3">
                <dt className="text-faint">Fee curve</dt>
                <dd className="num text-right text-mute">
                  {hbar(a.fee0)} ℏ, ×{(Number(a.gBps) / 10_000).toFixed(2)} per try, max {hbar(a.feeMax)}
                </dd>
              </div>
              <div className="flex justify-between gap-3">
                <dt className="text-faint">Builder can close after</dt>
                <dd className="num text-mute">{duration(a.minDuration)}</dd>
              </div>
            </dl>
          </Panel>
        </aside>
        </Reveal>

        {guarded ? (
          <div className="min-w-0 lg:col-start-1 lg:row-start-2">
            <LiveGuardPanel
              key={a.configHash}
              initial={guard?.ok ? guard.data : null}
              address={guarded.treasury}
              chainId={guarded.chainId}
              configHash={a.configHash}
              reviews={a.attemptCount}
              runner={runnerUrl()}
              intervalMs={pollInterval}
              explorer={treasury?.explorerUrl ?? null}
              ensAppUrl={ens?.appUrl ?? null}
            />
          </div>
        ) : null}

        {/* Transcript */}
        <section aria-labelledby="feed" className={`min-w-0 lg:col-start-1 ${guarded ? "max-lg:order-3 lg:row-start-3" : "lg:row-start-2"}`}>
          <div className="mb-4 flex flex-wrap items-end justify-between gap-3">
            <div>
              <h2 id="feed" className="font-display text-4xl tracking-tight">Transcript</h2>
              <p className="mt-1 text-xs text-mute">Every attempt and answer, in consensus order, straight from the arena’s public topic.</p>
            </div>
            <Proof base={hashscan} kind="topic" id={a.hcsTopicId}>
              HCS topic {a.hcsTopicId}
            </Proof>
          </div>
          {feed.ok ? (
            <Feed runner={runnerUrl()} arenaId={a.arenaId} initial={feed.data} hashscan={hashscan} treasuryExplorer={info.ok ? (info.data.treasury?.explorerUrl ?? null) : null} />
          ) : (
            <Offline what="The transcript" error={feed.error} />
          )}
        </section>

      </div>
    </div>
  );
}
