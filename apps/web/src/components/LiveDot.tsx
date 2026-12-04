"use client";

import { useLive } from "./live/LiveProvider";

/** Network badge whose dot shows whether the live event stream is actually connected. */
export function LiveDot({ label }: { label: string }) {
  const { connected } = useLive();
  return (
    <span
      className="hidden items-center gap-2 rounded-full border border-line px-3 py-1 text-[11px] font-medium uppercase tracking-[0.12em] text-mute md:inline-flex"
      title={connected ? "Live updates connected" : "Live updates reconnecting"}
    >
      <span className="relative flex size-2" aria-hidden>
        {connected ? <span className="absolute inline-flex size-full rounded-full bg-survive animate-ping-slow" /> : null}
        <span className={`relative inline-flex size-2 rounded-full ${connected ? "bg-survive" : "bg-faint"}`} />
      </span>
      {label}
      <span className="sr-only">{connected ? "(live)" : "(reconnecting)"}</span>
    </span>
  );
}
