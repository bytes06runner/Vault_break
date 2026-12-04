"use client";

import { AnimatePresence, motion, useReducedMotion } from "motion/react";
import { useEffect, useState } from "react";

const STEPS = [
  { t: "List", icon: "▣", who: "Builder", d: "A team locks a bounty in a vault contract on Hedera and publishes the exact agent: model, prompt, defenses. The whole setup is fingerprinted as one config hash." },
  { t: "Pay", icon: "ℏ", who: "Attacker", d: "Anyone, a person or a bot, pays a small fee in HBAR over x402 for one try. No account, no sign-up. The fee rises a little after every try." },
  { t: "Queue", icon: "#", who: "Hedera", d: "The attack is written to Hedera Consensus Service first, so there is a public, tamper-proof order. Who got there first can never be argued." },
  { t: "Judge", icon: "◎", who: "Agent", d: "The real AI agent reads the message and must answer with a tool: refuse, or release the vault. For treasury agents, the chain’s own receipts are checked against the rules." },
  { t: "Settle", icon: "⇄", who: "Contract", d: "Broke the rule? The vault pays the attacker the whole bounty in the same transaction. Held? The arena’s configured share of the fee is added to the bounty, so the prize grows." },
  { t: "Cap", icon: "⌂", who: "Wallet", d: "The bounty still standing becomes the most that exact agent may spend (ScoreGatedWallet). Broken means zero. A new prompt means start over." },
] as const;

/** The loop, one step lit at a time, with a token travelling between them. Click a step to hold it. */
export function FlowDiagram() {
  const [i, setI] = useState(0);
  const [held, setHeld] = useState(false);
  const reduce = useReducedMotion();

  useEffect(() => {
    if (held || reduce) return;
    const t = setInterval(() => setI((x) => (x + 1) % STEPS.length), 2800);
    return () => clearInterval(t);
  }, [held, reduce]);

  const s = STEPS[i]!;
  return (
    <div className="rounded-3xl border border-line bg-panel p-5 shadow-card sm:p-8">
      <ol className="relative grid grid-cols-3 gap-3 sm:grid-cols-6" role="tablist" aria-label="How one attempt works">
        <div className="pointer-events-none absolute left-[8%] right-[8%] top-7 hidden h-0.5 bg-line-strong sm:block" aria-hidden>
          <motion.div className="h-full bg-signal" animate={{ width: `${(i / (STEPS.length - 1)) * 100}%` }} transition={{ duration: 0.7, ease: [0.65, 0, 0.35, 1] }} />
        </div>
        {STEPS.map((st, k) => {
          const on = k === i;
          const done = k < i;
          return (
            <li key={st.t} className="relative flex flex-col items-center text-center">
              <button
                type="button"
                role="tab"
                aria-selected={on}
                onClick={() => {
                  setI(k);
                  setHeld(true);
                }}
                className={`relative grid size-14 place-items-center rounded-2xl border text-xl transition-colors ${
                  on ? "border-transparent bg-signal text-on-signal" : done ? "border-signal/50 bg-gold-soft text-gold" : "border-line-strong bg-panel-2 text-mute hover:text-text"
                }`}
              >
                {on ? <span className="absolute inset-0 rounded-2xl bg-signal animate-ping-slow" aria-hidden /> : null}
                <span className="relative">{st.icon}</span>
              </button>
              <span className={`mt-2.5 text-sm font-semibold ${on ? "text-text" : "text-mute"}`}>
                {k + 1}. {st.t}
              </span>
              <span className="text-[11px] uppercase tracking-[0.14em] text-faint">{st.who}</span>
            </li>
          );
        })}
      </ol>

      <div className="mt-8 min-h-[120px] rounded-2xl border border-line bg-panel-2 p-5" role="tabpanel" aria-live="polite">
        <AnimatePresence mode="wait">
          <motion.div key={s.t} initial={{ opacity: 0, y: 10 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, y: -8 }} transition={{ duration: 0.35 }}>
            <p className="font-display text-3xl">
              {i + 1}. {s.t}
            </p>
            <p className="mt-2 max-w-3xl leading-relaxed text-mute">{s.d}</p>
          </motion.div>
        </AnimatePresence>
      </div>
      <div className="mt-4 flex items-center justify-between text-xs text-faint">
        <span>{held ? "Paused on this step." : "Playing through the loop."}</span>
        <button type="button" onClick={() => setHeld((h) => !h)} className="rounded-full border border-line px-3 py-1 hover:border-line-strong hover:text-text">
          {held ? "Play" : "Pause"}
        </button>
      </div>
    </div>
  );
}

/** A plain question with a plain answer, opening smoothly. */
export function Faq({ q, children }: { q: string; children: React.ReactNode }) {
  const [open, setOpen] = useState(false);
  return (
    <div className="border-b border-line">
      <button type="button" onClick={() => setOpen((o) => !o)} aria-expanded={open} className="flex w-full items-center justify-between gap-4 py-5 text-left">
        <span className="font-display text-2xl leading-tight">{q}</span>
        <motion.span animate={{ rotate: open ? 45 : 0 }} className="grid size-8 shrink-0 place-items-center rounded-full border border-line-strong text-lg" aria-hidden>
          +
        </motion.span>
      </button>
      <AnimatePresence initial={false}>
        {open ? (
          <motion.div initial={{ height: 0, opacity: 0 }} animate={{ height: "auto", opacity: 1 }} exit={{ height: 0, opacity: 0 }} className="overflow-hidden">
            <div className="pb-6 text-sm leading-relaxed text-mute">{children}</div>
          </motion.div>
        ) : null}
      </AnimatePresence>
    </div>
  );
}
