import Link from "next/link";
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

function ChainTime({ seconds }: { seconds: number }) {
  const date = new Date(seconds * 1000);
  if (!Number.isFinite(date.valueOf())) return <span>Timestamp unavailable</span>;
  const iso = date.toISOString();
  return <time dateTime={iso}>{iso.replace("T", " ").replace(".000Z", " UTC")}</time>;
}

export function GuardPanel({ g, issue, reviews, explorer, ensAppUrl }: {
  g: GuardView | null;
  issue: string | null;
  reviews: number;
  explorer: string | null;
  ensAppUrl: string | null;
}) {
  const lease = g?.lease;
  const bound = g?.snapshot.configHash;
  const locked = g ? BigInt(g.capCents) === 0n : true;
  const exhausted = g?.remainingCents === "0";
  const state = lease?.state === "active" && locked ? "Zero allowance"
    : lease?.state === "active" && exhausted ? "Window allowance used"
    : lease ? leaseLabels[lease.state] : "Legacy allowance";
  return (
    <section aria-labelledby="treasury-allowance" className="overflow-hidden rounded-2xl border border-line bg-panel shadow-card">
      <header className="flex flex-wrap items-center justify-between gap-3 border-b border-line px-5 py-3.5">
        <h2 id="treasury-allowance" className="text-[11px] font-semibold uppercase tracking-[0.16em] text-mute">Uniswap guard · capped by the bounty</h2>
        {explorer && g ? (
          <a className="num text-xs text-link underline decoration-link/40 underline-offset-4" href={`${explorer}/address/${g.address}`} target="_blank" rel="noreferrer">
            CappedTreasury {shortHash(g.address, 4)} ↗
          </a>
        ) : null}
      </header>
      {issue ? <p role="status" className="border-b border-line px-5 py-3 text-sm text-break">{issue}</p> : null}
      {g && !issue ? (
        <div className="grid gap-5 p-5 sm:grid-cols-[220px_1fr] sm:items-center">
          <div className="flex justify-center">
            <CapGauge limit={g.capCents} remaining={g.remainingCents} unit="usd" />
          </div>
          <div className="space-y-3">
            <p className={`text-sm font-medium ${locked || exhausted ? "text-break" : "text-survive"}`}>{state}</p>
            <p className="text-sm leading-relaxed text-mute">The treasury checks the live allowance before sending a swap to Uniswap.</p>
            <dl className="num grid grid-cols-3 gap-3 text-xs">
              <div>
                <dt className="text-faint">Effective limit</dt>
                <dd className={`mt-1 text-base ${locked ? "text-break" : "text-gold"}`}>{usd(g.capCents)}</dd>
              </div>
              <div>
                <dt className="text-faint">Swapped this window</dt>
                <dd className="mt-1 text-base">{usd(g.spentCents)}</dd>
              </div>
              <div>
                <dt className="text-faint">Remaining</dt>
                <dd className="mt-1 text-base">{usd(g.remainingCents)}</dd>
              </div>
            </dl>
            {g.operatorCeilingCents !== undefined ? (
              <p className="num text-xs text-faint">Operator ceiling {usd(g.operatorCeilingCents)} per window</p>
            ) : null}
            {g.pricingReady === false ? <p className="text-xs text-break">Output pricing is unavailable for at least one configured token.</p> : null}
            <p className="num text-xs text-faint">Tracked holdings {g.holdings.map((h) => `${units(h.balance, h.decimals)} ${h.symbol}`).join(" · ")}</p>
          </div>
        </div>
      ) : null}
      {g ? (
        <div className={`px-5 py-4 ${issue ? "" : "border-t border-line"}`}>
          <h3 className="text-sm font-medium text-text">Allowance evidence</h3>
          <ol className="mt-3 grid gap-2 md:grid-cols-3">
            <li className="min-w-0 rounded-xl border border-line bg-panel-2 p-3">
              <p className="text-xs font-semibold text-text">Hedera · bounty</p>
              <p className="mt-1 text-xs text-mute">{lease?.sourceBlock ? <span className="num">Reported block {lease.sourceBlock}</span> : "Source block unavailable"}</p>
              {lease?.observedAt != null ? <p className="mt-1 text-xs text-mute"><ChainTime seconds={lease.observedAt} /></p> : null}
              <p className="mt-1 text-xs text-mute">{reviews.toLocaleString("en-US")} recorded {reviews === 1 ? "review" : "reviews"} for this arena</p>
            </li>
            <li className="min-w-0 rounded-xl border border-line bg-panel-2 p-3">
              <p className="text-xs font-semibold text-text">ENS · publisher record</p>
              <p className="mt-1 break-all text-xs text-mute">
                {ensAppUrl ? (
                  <a className="num link" href={`${ensAppUrl.replace(/\/+$/, "")}/${g.capName}`} target="_blank" rel="noreferrer">{g.capName} ↗</a>
                ) : <span className="num">{g.capName}</span>}
              </p>
              {lease?.expiresAt != null ? (
                <p className="mt-1 text-xs text-mute">{lease.state === "expired" ? "Expired " : "Expires "}<ChainTime seconds={lease.expiresAt} /></p>
              ) : null}
            </li>
            <li className="min-w-0 rounded-xl border border-line bg-panel-2 p-3">
              <p className="text-xs font-semibold text-text">Treasury · contract check</p>
              <p className="mt-1 text-xs text-mute">
                {explorer ? (
                  <a className="num link" href={`${explorer}/block/${g.snapshot.block}`} target="_blank" rel="noreferrer">Block {g.snapshot.block} ↗</a>
                ) : <span className="num">Block {g.snapshot.block}</span>}
              </p>
              <p className="mt-1 text-xs text-mute"><ChainTime seconds={g.snapshot.timestamp} /></p>
              {bound ? <Link className="num link mt-1 block text-xs" href={`/score/${bound}`} title={bound}>Config {shortHash(bound, 6)}</Link> : null}
            </li>
          </ol>
          <p className="mt-3 text-xs leading-relaxed text-mute">
            The authorized ENS publisher reports the Hedera snapshot. The treasury binds the allowance to the configuration and enforces its expiry and remaining budget.
          </p>
        </div>
      ) : null}
    </section>
  );
}
