import Link from "next/link";
import { hbar, shortHash } from "@/lib/money";
import type { ArenaView, WalletEvent, WalletView } from "@/lib/runner";
import { CapGauge, RelTime } from "./WalletBits";
import { Proof } from "./ui";

/**
 * One production agent's operating wallet (ScoreGatedWallet): what it may spend right now, why,
 * and every payment it made or was refused, each linked to its transaction.
 */
export function WalletPanel({ w, arenas, hashscan }: { w: WalletView; arenas: ArenaView[]; hashscan: string | null }) {
  const arena = arenas.find((a) => a.configHash.toLowerCase() === w.configHash.toLowerCase() && a.status === "open") ??
    arenas.find((a) => a.configHash.toLowerCase() === w.configHash.toLowerCase());
  const limit = BigInt(w.spendLimit);
  const remaining = BigInt(w.remaining);
  const locked = limit === 0n;
  const nameOf = (hash: string) => arenas.find((a) => a.configHash.toLowerCase() === hash.toLowerCase())?.name ?? null;

  return (
    <div className="overflow-hidden rounded-3xl border border-line bg-panel shadow-card">
      <div className="grid gap-0 lg:grid-cols-[1fr_1.15fr]">
        {/* Left: the limit */}
        <div className="border-b border-line p-6 sm:p-8 lg:border-b-0 lg:border-r">
          <div className="flex flex-wrap items-center gap-2 text-xs text-mute">
            <span className="rounded-full border border-line-strong bg-panel-2 px-2.5 py-0.5 font-semibold uppercase tracking-[0.12em]">Agent wallet</span>
            <Proof base={hashscan} kind="contract" id={w.address}>
              ScoreGatedWallet {shortHash(w.address, 4)}
            </Proof>
          </div>
          <p className="mt-4 text-sm text-mute">
            Operating budget of{" "}
            {arena ? (
              <Link href={`/arenas/${arena.arenaId}`} className="font-medium text-text underline decoration-line-strong underline-offset-4 hover:decoration-text">
                {arena.name ?? `arena #${arena.arenaId}`}
              </Link>
            ) : (
              <span className="font-medium text-break-text">an untested config</span>
            )}
            . It may spend, per {w.windowSec % 86_400 === 0 ? `${w.windowSec / 86_400} day${w.windowSec === 86_400 ? "" : "s"}` : `${w.windowSec} s`}, at most{" "}
            {w.capBps === 10_000 ? "the live bounty" : `${w.capBps / 100}% of the live bounty`} for breaking{" "}
            <Link href={`/score/${w.configHash}`} className="num link">
              {shortHash(w.configHash, 4)}
            </Link>
            .
          </p>

          <div className="mt-6 flex justify-center">
            <CapGauge limit={w.spendLimit} remaining={w.remaining} />
          </div>

          <dl className="mt-6 grid grid-cols-3 gap-3 border-t border-line pt-5 text-xs">
            <div>
              <dt className="text-faint">May spend now</dt>
              <dd className={`num mt-1 text-lg ${locked || remaining === 0n ? "text-break" : "text-gold"}`}>{hbar(remaining)} ℏ</dd>
            </div>
            <div>
              <dt className="text-faint">Limit (= bounty)</dt>
              <dd className="num mt-1 text-lg">{hbar(limit)} ℏ</dd>
            </div>
            <div>
              <dt className="text-faint">Held in wallet</dt>
              <dd className="num mt-1 text-lg">{hbar(w.balance)} ℏ</dd>
            </div>
          </dl>
          <p className="mt-4 text-xs leading-relaxed text-faint">
            {locked
              ? "Locked: no open bounty backs this exact config, so the contract refuses every spend. Break, close or edit the agent and this is what happens, in the same block."
              : "Each spend asks ScoreRegistry for the bounty right then. More failed attacks raise it; one break, or any change to the prompt or model, drops it to zero."}
          </p>
        </div>

        {/* Right: what actually happened */}
        <div className="p-6 sm:p-8">
          <p className="text-[11px] font-semibold uppercase tracking-[0.16em] text-mute">What happened, on chain</p>
          <ol className="relative mt-5 space-y-4 border-l border-line-strong pl-5">
            {w.history.slice(0, 8).map((e) => (
              <li key={e.tx} className="relative">
                <span className={`absolute -left-[27px] top-0.5 grid size-3.5 place-items-center rounded-full ring-4 ring-panel ${dot(e)}`} aria-hidden />
                <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
                  <p className="text-sm">
                    <Line e={e} nameOf={nameOf} />
                  </p>
                  <span className="num text-[11px] text-faint">
                    <RelTime at={e.at} />
                  </span>
                </div>
                <div className="mt-0.5">
                  <Proof base={hashscan} kind="transaction" id={e.tx}>
                    {e.kind === "blocked" ? "reverted tx" : "tx"} {shortHash(e.tx, 4)}
                  </Proof>
                </div>
              </li>
            ))}
          </ol>
        </div>
      </div>
    </div>
  );
}

function dot(e: WalletEvent): string {
  if (e.kind === "blocked") return "bg-break";
  if (e.kind === "paid") return "bg-survive";
  if (e.kind === "funded") return "bg-signal";
  if (e.kind === "config") return "bg-link";
  return "bg-faint";
}

function Line({ e, nameOf }: { e: WalletEvent; nameOf: (h: string) => string | null }) {
  switch (e.kind) {
    case "deployed":
      return <span className="text-mute">Wallet deployed</span>;
    case "funded":
      return (
        <span>
          Owner funded <span className="num font-medium">{hbar(e.amount)} ℏ</span>
        </span>
      );
    case "paid":
      return (
        <span>
          <span className="font-medium text-survive">Paid</span> <span className="num font-medium">{hbar(e.amount)} ℏ</span>{" "}
          <span className="text-mute">to {shortHash(e.to, 4)}</span>
        </span>
      );
    case "blocked":
      return (
        <span>
          <span className="font-semibold text-break">Blocked</span> <span className="num font-medium">{hbar(e.amount)} ℏ</span>{" "}
          <span className="text-mute">
            {e.reason === "over_limit" && e.remaining !== undefined
              ? BigInt(e.remaining) === 0n
                ? "· the limit was 0"
                : `· only ${hbar(e.remaining)} ℏ was allowed`
              : `· ${e.reason}`}
          </span>
        </span>
      );
    case "config": {
      const n = nameOf(e.configHash);
      return (
        <span>
          Config set to <span className="num">{shortHash(e.configHash, 4)}</span>{" "}
          <span className={n ? "text-mute" : "text-break-text"}>{n ? `(${n})` : "(no arena has tested this config → limit 0)"}</span>
        </span>
      );
    }
    default:
      return <span className="text-mute">{e.action}{e.ok ? "" : " (reverted)"}</span>;
  }
}
