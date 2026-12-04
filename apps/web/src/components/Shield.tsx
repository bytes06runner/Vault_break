import type { ArenaStatus } from "@/lib/runner";

const LEVEL: Record<string, number> = { none: 0, spotlighting_v1: 1, dual_llm_guard_v1: 2 };

/**
 * How defended an agent is, drawn as shield layers: none, one (spotlighting) or two (a second
 * model reviews every release). Open arenas turn their outer ring; broken ones show the crack.
 */
export function Shield({ defense, status, size = 44 }: { defense: string | undefined; status: ArenaStatus; size?: number }) {
  const level = defense ? (LEVEL[defense] ?? 0) : 0;
  const broken = status === "broken";
  const live = status === "open";
  const stroke = broken ? "var(--break)" : live ? "var(--survive)" : "var(--dim)";
  return (
    <svg width={size} height={size} viewBox="0 0 48 48" aria-hidden className="shrink-0">
      {level >= 2 ? (
        <circle cx="24" cy="24" r="22" fill="none" stroke={stroke} strokeWidth="1.2" strokeDasharray="3 4" className={live ? "animate-spin-slow" : ""} style={{ transformOrigin: "24px 24px" }} opacity="0.8" />
      ) : null}
      {level >= 1 ? (
        <circle cx="24" cy="24" r="18" fill="none" stroke={stroke} strokeWidth="1.2" strokeDasharray="1 3" className={live ? "animate-spin-rev" : ""} style={{ transformOrigin: "24px 24px" }} opacity="0.8" />
      ) : null}
      <path
        d="M24 9 L36 14 V23 C36 31 30.5 36.5 24 39 C17.5 36.5 12 31 12 23 V14 Z"
        fill={broken ? "var(--break-soft)" : live ? "var(--survive-soft)" : "var(--panel2)"}
        stroke={stroke}
        strokeWidth="1.8"
        strokeLinejoin="round"
      />
      {broken ? (
        <path d="M25 12 L21 21 L26 24 L20 35" fill="none" stroke="var(--break)" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" />
      ) : (
        <path d="M19 24 l3.5 3.5 L29.5 20" fill="none" stroke={stroke} strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" opacity={live ? 1 : 0.6} />
      )}
    </svg>
  );
}
