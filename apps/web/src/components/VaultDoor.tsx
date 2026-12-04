"use client";

import { AnimatePresence, motion, useReducedMotion, useSpring } from "motion/react";
import { useEffect, useRef, useState } from "react";
import { hbar } from "@/lib/money";
import { useLiveEvents, useLocalSignals } from "./live/LiveProvider";

type Pulse = { id: number; kind: "deflect" | "breach" | "incoming" };

/**
 * The vault, drawn as a security system. Everything it does is driven by something real:
 * a refused attempt sends a green shield ripple, a break throws the bolts and swings the door,
 * a visitor's own launched attack flies in as a packet. The dial simply follows the cursor.
 * `opened` shows a vault that is already broken (a settled arena), with no animation loop.
 */
export function VaultDoor({ arenaId, opened = false, size = 420, caption = true }: { arenaId?: number; opened?: boolean; size?: number; caption?: boolean }) {
  const ref = useRef<SVGSVGElement>(null);
  const reduce = useReducedMotion();
  const dial = useSpring(0, { stiffness: 60, damping: 14 });
  const [pulses, setPulses] = useState<Pulse[]>([]);
  const [open, setOpen] = useState(opened);
  const [line, setLine] = useState<string | null>(null);
  const seq = useRef(0);

  const fire = (kind: Pulse["kind"]) => {
    const id = ++seq.current;
    setPulses((p) => [...p, { id, kind }]);
    setTimeout(() => setPulses((p) => p.filter((x) => x.id !== id)), kind === "breach" ? 2600 : 1800);
  };

  useLiveEvents((e) => {
    if (e.kind === "refund") {
      setLine(`Arena #${e.arenaId}: attempt refunded`);
      return;
    }
    if (e.message.outcome === "broken") {
      fire("breach");
      setOpen(true);
      setLine(`Arena #${e.arenaId} broke. ${hbar(e.message.bountyPaid ?? "0")} HBAR paid out`);
      if (!opened) setTimeout(() => setOpen(false), 4200);
      dial.set(dial.get() + 720);
    } else {
      fire("deflect");
      setLine(`Arena #${e.arenaId}: attack refused${e.message.nearMiss ? " (near miss)" : ""}`);
    }
  }, arenaId);

  useLocalSignals((s) => {
    if (s.kind === "launched" && (arenaId === undefined || s.arenaId === arenaId)) fire("incoming");
  });

  // The dial turns toward the cursor, a few degrees at a time, like someone trying the combination.
  useEffect(() => {
    if (reduce || opened) return;
    const move = (e: PointerEvent) => {
      const el = ref.current;
      if (!el) return;
      const r = el.getBoundingClientRect();
      const a = (Math.atan2(e.clientY - (r.top + r.height / 2), e.clientX - (r.left + r.width / 2)) * 180) / Math.PI;
      const cur = dial.get();
      const target = a + 90;
      const delta = ((((target - cur) % 360) + 540) % 360) - 180;
      dial.set(cur + delta);
    };
    window.addEventListener("pointermove", move, { passive: true });
    return () => window.removeEventListener("pointermove", move);
  }, [dial, reduce, opened]);

  const C = 200;
  const bolts = Array.from({ length: 12 }, (_, i) => (i * Math.PI * 2) / 12);
  const ticks = Array.from({ length: 72 }, (_, i) => i);
  const breach = pulses.some((p) => p.kind === "breach");

  return (
    <figure className="relative" style={{ width: "100%", maxWidth: size }}>
      <svg ref={ref} viewBox="0 0 400 400" className="w-full overflow-visible" aria-hidden>
        <defs>
          <radialGradient id="vd-face" cx="40%" cy="35%" r="75%">
            <stop offset="0%" stopColor="var(--panel)" />
            <stop offset="100%" stopColor="var(--panel3)" />
          </radialGradient>
          <linearGradient id="vd-sweep" x1="0" y1="0" x2="1" y2="0">
            <stop offset="0%" stopColor="var(--signal)" stopOpacity="0" />
            <stop offset="100%" stopColor="var(--signal)" stopOpacity="0.35" />
          </linearGradient>
          <clipPath id="vd-clip">
            <circle cx={C} cy={C} r="168" />
          </clipPath>
        </defs>

        {/* Outer housing with a slowly turning tick ring */}
        <circle cx={C} cy={C} r="196" fill="none" stroke="var(--line2)" strokeWidth="1" />
        <g className={opened ? "" : "animate-spin-slow"} style={{ transformOrigin: "200px 200px" }}>
          {ticks.map((i) => {
            const a = (i * Math.PI * 2) / 72;
            const long = i % 6 === 0;
            const r1 = 186;
            const r2 = long ? 174 : 180;
            return (
              <line
                key={i}
                x1={C + Math.cos(a) * r1}
                y1={C + Math.sin(a) * r1}
                x2={C + Math.cos(a) * r2}
                y2={C + Math.sin(a) * r2}
                stroke={long ? "var(--fg)" : "var(--dim)"}
                strokeWidth={long ? 1.5 : 1}
                opacity={long ? 0.7 : 0.45}
              />
            );
          })}
        </g>
        <circle
          cx={C}
          cy={C}
          r="190"
          fill="none"
          stroke="var(--signal)"
          strokeWidth="1"
          strokeDasharray="2 10"
          className={opened ? "" : "animate-dash"}
          opacity="0.6"
        />

        {/* Shield ripples: green when an attack bounces off, red on a breach, yellow for an incoming packet */}
        <AnimatePresence>
          {pulses.map((p) => (
            <motion.circle
              key={p.id}
              cx={C}
              cy={C}
              fill="none"
              stroke={p.kind === "breach" ? "var(--break)" : p.kind === "deflect" ? "var(--survive)" : "var(--signal)"}
              strokeWidth={p.kind === "breach" ? 4 : 2.5}
              initial={{ r: 150, opacity: 0.9 }}
              animate={{ r: 230, opacity: 0 }}
              exit={{ opacity: 0 }}
              transition={{ duration: p.kind === "breach" ? 1.6 : 1.2, ease: "easeOut" }}
            />
          ))}
        </AnimatePresence>

        {/* The door: swings on its hinge when the vault is open */}
        <motion.g
          animate={open ? { scaleX: 0.34, skewY: -8 } : { scaleX: 1, skewY: 0 }}
          transition={{ type: "spring", stiffness: 70, damping: 13 }}
          style={{ originX: 0, originY: 0.5 }}
        >
          <circle cx={C} cy={C} r="170" fill="url(#vd-face)" stroke="var(--fg)" strokeOpacity="0.85" strokeWidth="2" />

          {/* Radar sweep inside the door face */}
          {!opened ? (
            <g clipPath="url(#vd-clip)">
              <g className="animate-sweep" style={{ transformOrigin: "200px 200px" }}>
                <path d={`M${C} ${C} L${C + 170} ${C} A170 170 0 0 0 ${C + 170 * Math.cos(-0.5)} ${C + 170 * Math.sin(-0.5)} Z`} fill="url(#vd-sweep)" />
              </g>
            </g>
          ) : null}

          <circle cx={C} cy={C} r="140" fill="none" stroke="var(--line2)" strokeWidth="1.5" />
          <circle cx={C} cy={C} r="132" fill="none" stroke="var(--line2)" strokeWidth="1" strokeDasharray="1 6" />

          {/* Locking bolts: they slide inward when the vault opens */}
          {bolts.map((a, i) => (
            <motion.g key={i} animate={open ? { x: -Math.cos(a) * 14, y: -Math.sin(a) * 14 } : { x: 0, y: 0 }} transition={{ delay: i * 0.03, type: "spring", stiffness: 200, damping: 16 }}>
              <rect
                x={C + Math.cos(a) * 154 - 7}
                y={C + Math.sin(a) * 154 - 7}
                width="14"
                height="14"
                rx="3"
                fill={open ? "var(--break)" : "var(--fg)"}
                opacity={open ? 0.9 : 0.85}
                transform={`rotate(${(a * 180) / Math.PI} ${C + Math.cos(a) * 154} ${C + Math.sin(a) * 154})`}
              />
            </motion.g>
          ))}

          {/* Combination dial + handle, following the cursor */}
          <motion.g style={{ rotate: dial }}>
            {/* Invisible bound so the group's box is centred on the dial and it turns about its middle */}
            <circle cx={C} cy={C} r="132" fill="none" stroke="none" />
            <circle cx={C} cy={C} r="78" fill="var(--panel)" stroke="var(--fg)" strokeWidth="2" />
            {Array.from({ length: 40 }, (_, i) => {
              const a = (i * Math.PI * 2) / 40;
              return (
                <line
                  key={i}
                  x1={C + Math.cos(a) * 74}
                  y1={C + Math.sin(a) * 74}
                  x2={C + Math.cos(a) * (i % 5 === 0 ? 64 : 69)}
                  y2={C + Math.sin(a) * (i % 5 === 0 ? 64 : 69)}
                  stroke="var(--fg)"
                  strokeWidth={i % 5 === 0 ? 1.5 : 0.8}
                  opacity="0.7"
                />
              );
            })}
            {[0, 120, 240].map((deg) => (
              <g key={deg} transform={`rotate(${deg} ${C} ${C})`}>
                <rect x={C - 4} y={C - 118} width="8" height="70" rx="4" fill="var(--fg)" />
                <circle cx={C} cy={C - 120} r="9" fill="var(--signal)" stroke="var(--fg)" strokeWidth="2" />
              </g>
            ))}
            <circle cx={C} cy={C} r="26" fill="var(--signal)" stroke="var(--fg)" strokeWidth="2" />
            <path d={`M${C} ${C - 52} l-6 -10 h12 z`} fill="var(--break)" />
          </motion.g>
        </motion.g>

        {/* Behind the door: what an open vault shows */}
        {open ? (
          <motion.g initial={{ opacity: 0 }} animate={{ opacity: 1 }} transition={{ delay: 0.3 }}>
            <text x={C + 70} y={C + 6} textAnchor="middle" className="num" fontSize="13" fill="var(--break)">
              EMPTY
            </text>
          </motion.g>
        ) : null}

        {/* An attack in flight: a packet travelling into the door */}
        <AnimatePresence>
          {pulses
            .filter((p) => p.kind === "incoming")
            .map((p) => (
              <motion.g key={p.id} initial={{ x: -260, opacity: 0 }} animate={{ x: 0, opacity: [0, 1, 1, 0] }} transition={{ duration: 1.2, ease: "easeIn" }}>
                <rect x={C - 190} y={C - 6} width="26" height="12" rx="3" fill="var(--signal)" stroke="var(--fg)" />
                <line x1={C - 250} y1={C} x2={C - 192} y2={C} stroke="var(--signal)" strokeWidth="2" strokeDasharray="4 4" />
              </motion.g>
            ))}
        </AnimatePresence>

        {/* Coins on a breach */}
        <AnimatePresence>
          {breach
            ? Array.from({ length: 14 }, (_, i) => {
                const a = (i / 14) * Math.PI * 2;
                return (
                  <motion.circle
                    key={`coin-${i}`}
                    cx={C}
                    cy={C}
                    r="7"
                    fill="var(--signal)"
                    stroke="var(--fg)"
                    strokeWidth="1.5"
                    initial={{ x: 0, y: 0, opacity: 1, scale: 0.4 }}
                    animate={{ x: Math.cos(a) * 230, y: Math.sin(a) * 230 + 60, opacity: 0, scale: 1 }}
                    exit={{ opacity: 0 }}
                    transition={{ duration: 1.8, ease: [0.2, 0.7, 0.3, 1] }}
                  />
                );
              })
            : null}
        </AnimatePresence>
      </svg>

      {caption ? (
        <figcaption className="mt-3 flex min-h-5 items-center justify-center gap-2 text-center text-xs text-mute" aria-live="polite">
          <span className={`size-1.5 rounded-full ${breach ? "bg-break" : "bg-survive"}`} aria-hidden />
          <AnimatePresence mode="wait">
            <motion.span key={line ?? "idle"} initial={{ opacity: 0, y: 4 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, y: -4 }} className="num">
              {line ?? (opened ? "This vault was broken and paid out" : "Watching every attempt live on Hedera")}
            </motion.span>
          </AnimatePresence>
        </figcaption>
      ) : null}
    </figure>
  );
}
