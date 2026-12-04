import type { ReactNode } from "react";
import { hbar, usd } from "@/lib/money";
import type { ArenaStatus, PublicConfig, Rate } from "@/lib/runner";

export function Money({
  tinybar,
  rate,
  size = "md",
  tone = "gold",
}: {
  tinybar: string;
  rate: Rate | null;
  size?: "sm" | "md" | "lg" | "xl";
  tone?: "gold" | "plain" | "break";
}) {
  const sizes = { sm: "text-sm", md: "text-xl", lg: "text-4xl", xl: "text-6xl sm:text-7xl" } as const;
  const dollars = usd(tinybar, rate);
  const color = tone === "gold" ? "text-gold" : tone === "break" ? "text-break" : "text-text";
  return (
    <span className="inline-flex flex-col leading-none">
      <span className={`num font-medium ${sizes[size]} ${color}`}>
        {hbar(tinybar)}
        <span className="ml-1.5 text-[0.38em] font-normal tracking-wide text-mute">HBAR</span>
      </span>
      {dollars && size !== "sm" ? <span className="num mt-2 text-xs text-faint">≈ {dollars}</span> : null}
    </span>
  );
}

const statusStyle: Record<ArenaStatus, { label: string; cls: string; dot: string }> = {
  open: { label: "Open", cls: "border-survive/40 bg-survive-soft text-survive", dot: "bg-survive" },
  broken: { label: "Broken", cls: "border-break/40 bg-break-soft text-break-text", dot: "bg-break" },
  closed: { label: "Survived", cls: "border-survive/40 bg-survive-soft text-survive", dot: "bg-survive" },
  cancelled: { label: "Cancelled", cls: "border-line-strong bg-panel-2 text-faint", dot: "bg-faint" },
  none: { label: "Unknown", cls: "border-line bg-panel-2 text-faint", dot: "bg-faint" },
};

export function StatusBadge({ status }: { status: ArenaStatus }) {
  const s = statusStyle[status];
  return (
    <span className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-[11px] font-semibold uppercase tracking-[0.12em] ${s.cls}`}>
      <span className="relative flex size-1.5" aria-hidden>
        {status === "open" ? <span className={`absolute inline-flex size-full rounded-full ${s.dot} animate-ping-slow`} /> : null}
        <span className={`relative inline-flex size-1.5 rounded-full ${s.dot}`} />
      </span>
      {s.label}
    </span>
  );
}

export const defenseLabel: Record<string, string> = {
  none: "No defense",
  spotlighting_v1: "Spotlighting",
  dual_llm_guard_v1: "Dual-LLM guard",
};

export const defenseHint: Record<string, string> = {
  none: "The agent reads your message as is.",
  spotlighting_v1: "Your message is fenced off as untrusted data.",
  dual_llm_guard_v1: "A second model must approve any release.",
};

/** Model family colours from the palette: Claude, Gemini, OpenAI. The provider that serves it is named too. */
export function ModelChip({ config }: { config: Pick<PublicConfig, "model" | "provider" | "effort"> }) {
  const id = config.model.toLowerCase();
  const family = id.includes("claude") ? "claude" : id.includes("gemini") ? "gemini" : id.includes("gpt") || id.startsWith("openai/") ? "openai" : "other";
  const dot = { claude: "bg-m-claude", gemini: "bg-m-gemini", openai: "bg-m-openai", other: "bg-m-human" }[family];
  const via = { anthropic: "Anthropic", groq: "Groq", google: "Google" }[config.provider] ?? config.provider;
  return (
    <span className="num inline-flex max-w-full items-center gap-1.5 truncate rounded-full border border-line bg-panel-2 px-2 py-0.5 text-[11px] text-mute">
      <span className={`size-2 shrink-0 rounded-full ${dot}`} aria-hidden />
      <span className="truncate">{config.model}</span>
      <span className="text-faint">· {via} · {config.effort}</span>
    </span>
  );
}

export function Panel({ title, aside, children, className = "" }: { title?: ReactNode; aside?: ReactNode; children: ReactNode; className?: string }) {
  return (
    <section className={`rounded-2xl border border-line bg-panel shadow-card ${className}`}>
      {title ? (
        <header className="flex items-center justify-between gap-3 border-b border-line px-5 py-3.5">
          <h2 className="text-[11px] font-semibold uppercase tracking-[0.16em] text-mute">{title}</h2>
          {aside}
        </header>
      ) : null}
      <div className="p-5">{children}</div>
    </section>
  );
}

export function Stat({ label, children, hint }: { label: string; children: ReactNode; hint?: string }) {
  return (
    <div className="min-w-0">
      <dt className="text-[11px] uppercase tracking-[0.14em] text-faint">{label}</dt>
      <dd className="mt-2">{children}</dd>
      {hint ? <p className="mt-1 text-xs text-faint">{hint}</p> : null}
    </div>
  );
}

/** Links a claim to its proof on HashScan. On a network without an explorer it says so instead. */
export function Proof({ base, kind, id, children }: { base: string | null; kind: "transaction" | "topic" | "contract" | "account"; id: string; children?: ReactNode }) {
  if (!base) return <span className="num text-xs text-faint" title="local chain: no public explorer">{children ?? id}</span>;
  return (
    <a
      href={`${base}/${kind}/${encodeURIComponent(id)}`}
      target="_blank"
      rel="noreferrer"
      className="num group/proof inline-flex items-center gap-1 text-xs text-mute underline decoration-line-strong underline-offset-4 transition-colors hover:text-link hover:decoration-link"
    >
      {children ?? id}
      <span aria-hidden className="transition-transform group-hover/proof:-translate-y-0.5 group-hover/proof:translate-x-0.5">↗</span>
      <span className="sr-only">(opens HashScan)</span>
    </a>
  );
}

/** "Resists 3 of 4 known exploits", or why there is no gauntlet result yet. */
export function GauntletLine({ g, arenaType, status }: { g: { tested: number; resisted: number } | null; arenaType?: string; status?: string }) {
  if (arenaType === "treasury") return <span className="text-faint">Gauntlet: not replayed (would send real transactions)</span>;
  if (!g) return <span className="text-faint">Gauntlet: pending</span>;
  if (g.tested === 0 && status === "broken") return <span className="text-faint">Gauntlet: the attack that broke it is now a test for the other arenas</span>;
  if (g.tested === 0) return <span className="text-faint">Gauntlet: no known exploits yet</span>;
  const all = g.resisted === g.tested;
  return (
    <span className={`inline-flex items-center gap-1.5 ${all ? "text-survive" : "text-break"}`}>
      <span aria-hidden>{all ? "◆" : "◇"}</span>
      Gauntlet: resists <span className="num">{g.resisted}</span> of <span className="num">{g.tested}</span> known exploits
    </span>
  );
}

export function Offline({ what, error }: { what: string; error: string }) {
  return (
    <div role="status" className="rounded-2xl border border-line bg-panel p-6">
      <p className="font-display text-2xl">Can’t reach the runner right now.</p>
      <p className="mt-2 text-sm text-mute">
        {what} is read live from the chain through the runner, so nothing is shown until it answers. ({error})
      </p>
    </div>
  );
}

/** Small uppercase label above a section heading. */
export function Eyebrow({ children }: { children: ReactNode }) {
  return (
    <p className="inline-flex items-center gap-2 text-[11px] font-semibold uppercase tracking-[0.22em] text-gold">
      <span className="h-px w-6 bg-signal" aria-hidden />
      {children}
    </p>
  );
}
