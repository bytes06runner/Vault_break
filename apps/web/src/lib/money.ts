import { TINYBAR_PER_HBAR, formatHbar } from "@vaultbreak/shared/units";
import type { Rate } from "./runner";

/** "1,234.5" with thousands separators, from tinybars, no floating point. */
export function hbar(tinybar: string | bigint): string {
  const s = formatHbar(BigInt(tinybar));
  const [whole, frac] = s.split(".");
  const grouped = (whole ?? "0").replace(/\B(?=(\d{3})+(?!\d))/g, ",");
  return frac ? `${grouped}.${frac.slice(0, 4).replace(/0+$/, "")}`.replace(/\.$/, "") : grouped;
}

/**
 * USD from the network's own exchange rate: `centEquivalent` cents buy `hbarEquivalent` HBAR.
 * Integer math in cents; formatted only at the end.
 */
export function usd(tinybar: string | bigint, rate: Rate | null): string | null {
  if (!rate) return null;
  const cents = (BigInt(tinybar) * BigInt(rate.centEquivalent)) / (BigInt(rate.hbarEquivalent) * TINYBAR_PER_HBAR);
  const dollars = Number(cents) / 100;
  return dollars.toLocaleString("en-US", { style: "currency", currency: "USD", maximumFractionDigits: dollars < 10 ? 2 : 0 });
}

export function shortHash(h: string, keep = 6): string {
  return h.length <= keep * 2 + 2 ? h : `${h.slice(0, keep + 2)}…${h.slice(-keep)}`;
}

export function duration(sec: number): string {
  if (sec < 3600) return `${Math.max(1, Math.round(sec / 60))} min`;
  if (sec < 86_400) return `${Math.round(sec / 3600)} h`;
  return `${Math.round(sec / 86_400)} d`;
}
