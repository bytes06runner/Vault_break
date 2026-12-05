"use client";

import { motion, useReducedMotion } from "motion/react";
import { useEffect, useState } from "react";
import { hbar } from "@/lib/money";

/** Half-dial: how much of today's limit is still spendable. Empty and red when the limit is zero. */
export function CapGauge({ limit, remaining, unit = "hbar" }: { limit: string; remaining: string; unit?: "hbar" | "usd" }) {
  const fmt = (v: string) => (unit === "usd" ? `$${(Number(v) / 100).toFixed(2)}` : hbar(v));
  const reduce = useReducedMotion();
  const l = BigInt(limit);
  const r = BigInt(remaining);
  const frac = l === 0n ? 0 : Number((r * 1000n) / l) / 1000;
  const R = 90;
  const len = Math.PI * R;
  const locked = l === 0n;
  return (
    <div className="w-full min-w-0 max-w-[260px] text-center">
      <svg viewBox="0 8 220 112" className="block w-full" aria-hidden>
        <path d={`M20 110 A${R} ${R} 0 0 1 200 110`} fill="none" stroke="var(--panel3)" strokeWidth="16" strokeLinecap="round" />
        <motion.path
          d={`M20 110 A${R} ${R} 0 0 1 200 110`}
          fill="none"
          stroke={locked ? "var(--break)" : "var(--signal)"}
          strokeWidth="16"
          strokeLinecap="round"
          strokeDasharray={len}
          initial={{ strokeDashoffset: len }}
          animate={{ strokeDashoffset: len * (1 - (locked ? 0.002 : frac)) }}
          transition={{ duration: reduce ? 0 : 1.4, ease: [0.16, 1, 0.3, 1] }}
        />
        {Array.from({ length: 11 }, (_, i) => {
          const a = Math.PI - (i * Math.PI) / 10;
          return <line key={i} x1={110 + Math.cos(a) * 70} y1={110 - Math.sin(a) * 70} x2={110 + Math.cos(a) * 64} y2={110 - Math.sin(a) * 64} stroke="var(--dim)" strokeWidth="1.2" />;
        })}
      </svg>
      <div className="mt-2 space-y-1 wrap-anywhere">
        {locked ? (
          <p className="font-display text-4xl leading-none text-break">Locked</p>
        ) : (
          <p className="num flex flex-wrap items-baseline justify-center gap-x-2 gap-y-1">
            <span className="min-w-0 text-3xl leading-none text-gold">{fmt(remaining)}</span>{" "}
            <span className="whitespace-nowrap text-sm text-mute">{unit === "usd" ? "left" : "ℏ left"}</span>
          </p>
        )}
        <p className="text-[11px] uppercase tracking-[0.14em] text-faint">of {fmt(limit)}{unit === "usd" ? "" : " ℏ"} this window</p>
      </div>
    </div>
  );
}

/** "3 min ago", kept fresh on the client. `at` is a Hedera consensus timestamp (seconds.nanos). */
export function RelTime({ at }: { at: string }) {
  const ms = Math.floor(Number(at.split(".")[0]) * 1000);
  const [now, setNow] = useState<number | null>(null);
  useEffect(() => {
    setNow(Date.now());
    const t = setInterval(() => setNow(Date.now()), 30_000);
    return () => clearInterval(t);
  }, []);
  if (now === null) return <>{new Date(ms).toISOString().slice(11, 16)} UTC</>;
  const s = Math.max(0, Math.round((now - ms) / 1000));
  const txt = s < 60 ? "just now" : s < 3600 ? `${Math.round(s / 60)} min ago` : s < 86_400 ? `${Math.round(s / 3600)} h ago` : `${Math.round(s / 86_400)} d ago`;
  return <time dateTime={new Date(ms).toISOString()}>{txt}</time>;
}
