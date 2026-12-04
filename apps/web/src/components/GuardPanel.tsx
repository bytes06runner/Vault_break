import { shortHash } from "@/lib/money";
import type { GuardView } from "@/lib/runner";
import { CapGauge } from "./WalletBits";

const usd = (cents: string) => `$${(Number(cents) / 100).toFixed(2)}`;
function units(raw: string, decimals: number): string {
  const v = Number(raw) / 10 ** decimals;
  return v.toLocaleString("en-US", { maximumFractionDigits: decimals > 6 ? 5 : 2 });
}

const leaseLabels: Record<NonNullable<GuardView["lease"]>["state"], string> = {
  active: "Allowance active",
  expired: "Allowance expired",
  future: "Observation is ahead of the treasury chain",
  invalid: "No valid allowance",
  unavailable: "ENS allowance unavailable",
  unbound: "Treasury configuration not bound",
};

const utc = (seconds: number) => new Date(seconds * 1000).toISOString().replace("T", " ").replace(".000Z", " UTC");

/**
 * The Uniswap treasury's guard: every swap the agent makes goes through it, is valued at the Chainlink
 * price and is refused on chain once it would pass the limit the contract reads from the agent's ENS name.
 */
export function GuardPanel({ g, stale = false, explorer, ensAppUrl }: { g: GuardView; stale?: boolean; explorer: string | null; ensAppUrl: string | null }) {
  const locked = BigInt(g.capCents) === 0n;
  return (
    <section className="overflow-hidden rounded-2xl border border-line bg-panel shadow-card">
      <header className="flex flex-wrap items-center justify-between gap-3 border-b border-line px-5 py-3.5">
        <h2 className="text-[11px] font-semibold uppercase tracking-[0.16em] text-mute">Uniswap guard · capped by the bounty</h2>
        {stale ? <span role="status" className="text-xs text-break">Showing last reading · refresh unavailable</span> : null}
        {explorer ? (
          <a className="num text-xs text-link underline decoration-link/40 underline-offset-4" href={`${explorer}/address/${g.address}`} target="_blank" rel="noreferrer">
            CappedTreasury {shortHash(g.address, 4)} ↗
          </a>
        ) : null}
      </header>
      <div className="grid gap-5 p-5 sm:grid-cols-[220px_1fr] sm:items-center">
        <div className="flex justify-center">
          <CapGauge limit={g.capCents} remaining={g.remainingCents} unit="usd" />
        </div>
        <div className="space-y-3 text-sm">
          <p className="leading-relaxed text-mute">
            This agent&apos;s treasury lives in a contract. It can swap only through Uniswap&apos;s Universal Router, and only while the USD value of its swaps stays under its limit, which the contract
            reads on chain from{" "}
            {ensAppUrl ? (
              <a className="num link" href={`${ensAppUrl.replace(/\/+$/, "")}/${g.capName}`} target="_blank" rel="noreferrer">
                {g.capName}
              </a>
            ) : (
              <span className="num">{g.capName}</span>
            )}{" "}
            (<span className="num">{g.capKey}</span>). Over-limit swaps revert.{g.lease ? " An inactive allowance blocks swaps." : ""}
          </p>
          {g.lease ? (
            <p className="text-xs">
              <span className={locked ? "text-break" : "text-survive"}>
                {stale ? `Last status · ${leaseLabels[g.lease.state]}` : g.lease.state === "active" && locked ? "Zero allowance" : leaseLabels[g.lease.state]}
              </span>
              {g.lease.expiresAt !== null ? (
                <span className="num text-faint"> · {g.lease.state === "expired" ? "Expired" : "Expires"} {utc(g.lease.expiresAt)}</span>
              ) : null}
              {g.lease.sourceBlock ? <span className="num text-faint"> · Hedera block {g.lease.sourceBlock}</span> : null}
            </p>
          ) : null}
          <dl className="num grid grid-cols-3 gap-3 text-xs">
            <div>
              <dt className="text-faint">Limit (from ENS)</dt>
              <dd className={`mt-1 text-base ${locked ? "text-break" : "text-gold"}`}>{usd(g.capCents)}</dd>
            </div>
            <div>
              <dt className="text-faint">Swapped this window</dt>
              <dd className="mt-1 text-base">{usd(g.spentCents)}</dd>
            </div>
            <div>
              <dt className="text-faint">May still swap</dt>
              <dd className="mt-1 text-base">{usd(g.remainingCents)}</dd>
            </div>
          </dl>
          <p className="num text-xs text-faint">Holds {g.holdings.map((h) => `${units(h.balance, h.decimals)} ${h.symbol}`).join(" · ")}</p>
        </div>
      </div>
    </section>
  );
}
