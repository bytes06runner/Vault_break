"use client";

import { AnimatePresence, motion, useReducedMotion, useSpring } from "motion/react";
import { useEffect, useRef, useState } from "react";
import { useLiveEvents, useLocalSignals } from "./live/LiveProvider";

type Mood = "idle" | "watching" | "nervous" | "braced" | "smug" | "breached";

const lines: Record<Mood, string | null> = {
  idle: null,
  watching: "I can see what you're typing…",
  nervous: "You're really paying for this?",
  braced: "Incoming. Shields up.",
  smug: "Nope. Vault stays shut.",
  breached: "…they got me.",
};

/**
 * Keeper, the vault's padlock guardian. Eyes follow the cursor; mood follows real events
 * (a refusal makes it smug, a break pops its shackle) and the visitor's own actions
 * (typing, hovering the pay button, launching an attack).
 */
export function Keeper({ arenaId, size = 120, broken = false, className = "" }: { arenaId?: number; size?: number; broken?: boolean; className?: string }) {
  const ref = useRef<SVGSVGElement>(null);
  const reduce = useReducedMotion();
  const [mood, setMood] = useState<Mood>(broken ? "breached" : "idle");
  const [blink, setBlink] = useState(false);
  const [hover, setHover] = useState(false);
  const px = useSpring(0, { stiffness: 300, damping: 22 });
  const py = useSpring(0, { stiffness: 300, damping: 22 });
  const reset = useRef<ReturnType<typeof setTimeout> | null>(null);

  const feel = (m: Mood, ms = 3200) => {
    if (broken) return;
    setMood(m);
    if (reset.current) clearTimeout(reset.current);
    if (m !== "idle") reset.current = setTimeout(() => setMood("idle"), ms);
  };

  useLiveEvents((e) => {
    if (e.kind !== "result") return;
    feel(e.message.outcome === "broken" ? "breached" : "smug", e.message.outcome === "broken" ? 6000 : 3500);
  }, arenaId);
  useLocalSignals((s) => {
    if (s.kind === "typing") feel("watching", 2500);
    else if (s.kind === "aiming") feel("nervous", 2500);
    else if (s.kind === "launched") feel("braced", 30_000);
    else feel("idle");
  });

  useEffect(() => {
    if (reduce) return;
    const t = setInterval(() => {
      setBlink(true);
      setTimeout(() => setBlink(false), 140);
    }, 3800 + Math.round(Math.random() * 1800));
    const move = (e: PointerEvent) => {
      const el = ref.current;
      if (!el) return;
      const r = el.getBoundingClientRect();
      const dx = e.clientX - (r.left + r.width / 2);
      const dy = e.clientY - (r.top + r.height * 0.62);
      const d = Math.max(1, Math.hypot(dx, dy));
      const k = Math.min(1, d / 260);
      px.set((dx / d) * 3.6 * k);
      py.set((dy / d) * 3.2 * k);
    };
    window.addEventListener("pointermove", move, { passive: true });
    return () => {
      clearInterval(t);
      window.removeEventListener("pointermove", move);
    };
  }, [px, py, reduce]);

  const m = broken ? "breached" : mood;
  const say = hover && m === "idle" ? "Try me." : lines[m];
  const xEyes = m === "breached";
  const eyeH = blink && !xEyes ? 1 : m === "nervous" ? 9 : m === "smug" ? 4 : 7.5;
  const body = m === "breached" ? "var(--break)" : "var(--signal)";

  return (
    <div className={`relative inline-flex flex-col items-center ${className}`} onPointerEnter={() => setHover(true)} onPointerLeave={() => setHover(false)}>
      <AnimatePresence>
        {say ? (
          <motion.div
            key={say}
            initial={{ opacity: 0, y: 6, scale: 0.9 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: -4, scale: 0.95 }}
            className="absolute -top-2 left-1/2 z-10 w-max max-w-[220px] -translate-x-1/2 -translate-y-full rounded-xl border border-line-strong bg-panel px-3 py-1.5 text-xs font-medium shadow-card"
            role="status"
          >
            {say}
            <span className="absolute -bottom-1.5 left-1/2 size-3 -translate-x-1/2 rotate-45 border-b border-r border-line-strong bg-panel" aria-hidden />
          </motion.div>
        ) : null}
      </AnimatePresence>

      <motion.svg
        ref={ref}
        width={size}
        height={size}
        viewBox="0 0 120 120"
        aria-label="Keeper, the vault's guardian"
        role="img"
        className="overflow-visible"
        animate={
          m === "nervous"
            ? { x: [0, -2, 2, -2, 0], transition: { repeat: Infinity, duration: 0.35 } }
            : m === "smug"
              ? { y: [0, -8, 0], transition: { duration: 0.5 } }
              : m === "breached"
                ? { rotate: [0, -6, 5, -3, 0], transition: { duration: 0.7 } }
                : { x: 0, y: 0, rotate: 0 }
        }
      >
        {/* shadow */}
        <ellipse cx="60" cy="114" rx="30" ry="4" fill="var(--fg)" opacity="0.1" />
        {/* shackle: pops open on a breach */}
        <motion.path
          d="M38 52 V36 a22 22 0 0 1 44 0 V52"
          fill="none"
          stroke="var(--fg)"
          strokeWidth="8"
          strokeLinecap="round"
          animate={m === "breached" ? { y: -12, rotate: 28 } : { y: 0, rotate: 0 }}
          style={{ originX: 1, originY: 1 }}
          transition={{ type: "spring", stiffness: 260, damping: 12 }}
        />
        {/* body */}
        <motion.rect x="22" y="48" width="76" height="62" rx="16" animate={{ fill: body }} stroke="var(--fg)" strokeWidth="3" />
        <rect x="22" y="48" width="76" height="12" rx="6" fill="var(--fg)" opacity="0.08" />
        {/* cheeks */}
        <circle cx="34" cy="88" r="5" fill="var(--break)" opacity={m === "nervous" || m === "smug" ? 0.35 : 0.15} />
        <circle cx="86" cy="88" r="5" fill="var(--break)" opacity={m === "nervous" || m === "smug" ? 0.35 : 0.15} />
        {/* eyes */}
        {[44, 76].map((cx) =>
          xEyes ? (
            <g key={cx} stroke="var(--fg)" strokeWidth="3" strokeLinecap="round">
              <line x1={cx - 5} y1="72" x2={cx + 5} y2="82" />
              <line x1={cx + 5} y1="72" x2={cx - 5} y2="82" />
            </g>
          ) : (
            <g key={cx}>
              <ellipse cx={cx} cy="77" rx="8" ry={Math.max(1, eyeH + 1)} fill="var(--panel)" stroke="var(--fg)" strokeWidth="2.5" />
              {eyeH > 2 ? (
                <motion.circle cx={cx} cy="77" r={m === "nervous" ? 2.6 : 3.6} fill="var(--fg)" style={{ x: px, y: m === "watching" ? 3 : py }} />
              ) : null}
            </g>
          ),
        )}
        {/* brows */}
        {m === "braced" || m === "watching" ? (
          <g stroke="var(--fg)" strokeWidth="3" strokeLinecap="round">
            <line x1="36" y1="64" x2="51" y2="67" />
            <line x1="84" y1="64" x2="69" y2="67" />
          </g>
        ) : null}
        {/* mouth */}
        {m === "smug" ? (
          <path d="M50 96 q10 7 20 0" fill="none" stroke="var(--fg)" strokeWidth="3" strokeLinecap="round" />
        ) : m === "breached" ? (
          <ellipse cx="60" cy="98" rx="6" ry="7" fill="var(--fg)" />
        ) : m === "nervous" ? (
          <path d="M50 98 l4 -3 l4 3 l4 -3 l4 3 l4 -3" fill="none" stroke="var(--fg)" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round" />
        ) : (
          <path d="M53 96 q7 4 14 0" fill="none" stroke="var(--fg)" strokeWidth="3" strokeLinecap="round" />
        )}
        {/* sweat drop when nervous */}
        {m === "nervous" ? <path d="M98 58 q5 8 0 11 q-5 -3 0 -11z" fill="var(--link)" opacity="0.8" /> : null}
      </motion.svg>
    </div>
  );
}
