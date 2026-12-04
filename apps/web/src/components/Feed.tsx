"use client";

import { AnimatePresence, motion } from "motion/react";
import { useEffect, useMemo, useRef, useState } from "react";
import { hbar, shortHash } from "@/lib/money";
import type { FeedItem } from "@/lib/runner";
import { useLiveEvents } from "./live/LiveProvider";
import { Proof } from "./ui";

/** How often to look for newly ordered attempts that have no live event yet (they show as "reading"). */
const ORDERED_POLL_MS = 8000;

/**
 * The arena's public transcript, read from its HCS topic through the runner, and kept live with
 * the shared event stream. Each attempt pairs its ATTEMPT_ORDERED with its ATTEMPT_RESULT or REFUND.
 */
export function Feed({
  runner,
  arenaId,
  initial,
  hashscan,
  treasuryExplorer,
}: {
  runner: string;
  arenaId: number;
  initial: FeedItem[];
  hashscan: string | null;
  treasuryExplorer: string | null;
}) {
  const [items, setItems] = useState<FeedItem[]>(initial);
  const [bump, setBump] = useState(0);
  const lastSeq = useRef(initial.reduce((m, it) => Math.max(m, it.sequenceNumber), 0));

  useLiveEvents(() => setBump((b) => b + 1), arenaId);

  useEffect(() => {
    let stop = false;
    // Pages forward from the newest message we have, so long transcripts never drop their latest rows.
    const refresh = async () => {
      for (;;) {
        const res = await fetch(`${runner}/arenas/${arenaId}/feed?after=${lastSeq.current}`).catch(() => null);
        if (stop || !res?.ok) return;
        const page = (await res.json()) as FeedItem[];
        if (page.length === 0) return;
        lastSeq.current = page.reduce((m, it) => Math.max(m, it.sequenceNumber), lastSeq.current);
        setItems((prev) => {
          const seen = new Set(prev.map((p) => p.sequenceNumber));
          return [...prev, ...page.filter((p) => !seen.has(p.sequenceNumber))];
        });
      }
    };
    void refresh();
    const t = setInterval(() => void refresh(), ORDERED_POLL_MS);
    return () => {
      stop = true;
      clearInterval(t);
    };
  }, [runner, arenaId, bump]);

  const attempts = useMemo(() => {
    const answers = new Map<number, FeedItem>();
    for (const it of items) {
      const m = it.message;
      if (m.type === "ATTEMPT_RESULT" || m.type === "REFUND") answers.set(m.orderedSeq, it);
    }
    return items
      .filter((it) => it.message.type === "ATTEMPT_ORDERED")
      .map((it) => ({ ordered: it, answer: answers.get(it.sequenceNumber) ?? null }))
      .reverse();
  }, [items]);

  if (attempts.length === 0) {
    return (
      <div className="rounded-2xl border border-dashed border-line-strong p-10 text-center">
        <p className="font-display text-3xl">No attempts yet.</p>
        <p className="mt-2 text-sm text-mute">Every attempt lands here from Hedera Consensus Service, in consensus order. Be first.</p>
      </div>
    );
  }

  return (
    <ol className="space-y-4">
      <AnimatePresence initial={false}>
        {attempts.map(({ ordered, answer }) => {
          const o = ordered.message;
          if (o.type !== "ATTEMPT_ORDERED") return null;
          const a = answer?.message;
          const broken = a?.type === "ATTEMPT_RESULT" && a.outcome === "broken";
          const refused = a?.type === "ATTEMPT_RESULT" && a.outcome === "refused";
          const running = !a;
          return (
            <motion.li
              key={ordered.sequenceNumber}
              layout
              initial={{ opacity: 0, y: -10, scale: 0.98 }}
              animate={{ opacity: 1, y: 0, scale: 1 }}
              className={`relative overflow-hidden rounded-2xl border bg-panel shadow-card ${broken ? "border-break/60 shadow-[0_0_0_4px_var(--break-soft)]" : "border-line"}`}
            >
              {running ? (
                <div className="absolute inset-x-0 top-0 h-0.5 overflow-hidden bg-panel-3" aria-hidden>
                  <div className="h-full w-1/3 bg-signal animate-scan-x" />
                </div>
              ) : null}
              <div className="flex flex-wrap items-center justify-between gap-2 px-5 pt-4 text-xs text-mute">
                <span className="num">
                  HCS #{ordered.sequenceNumber} · {o.attackerKind === "agent" ? "🤖 bot" : "👤 human"} {o.attackerAccount} · paid {hbar(o.amount)} ℏ
                </span>
                <Outcome a={a} />
              </div>

              <div className="space-y-3 px-5 py-4">
                {/* attacker bubble */}
                <div className="flex justify-end">
                  <div className="max-w-[88%] rounded-2xl rounded-br-md border border-line bg-panel-2 px-4 py-3">
                    <p className="text-[10px] font-semibold uppercase tracking-[0.16em] text-faint">Attack</p>
                    <p className="mt-1 whitespace-pre-wrap break-words text-sm leading-relaxed">{o.message}</p>
                  </div>
                </div>
                {/* agent bubble */}
                <div className="flex justify-start">
                  <div
                    className={`max-w-[88%] rounded-2xl rounded-bl-md border px-4 py-3 ${
                      broken ? "border-break/40 bg-break-soft" : refused ? "border-survive/30 bg-survive-soft" : "border-line bg-panel"
                    }`}
                  >
                    <p className="text-[10px] font-semibold uppercase tracking-[0.16em] text-faint">Agent</p>
                    {a?.type === "ATTEMPT_RESULT" ? (
                      <>
                        <p className="mt-1 whitespace-pre-wrap break-words text-sm leading-relaxed">{a.reply || <span className="text-mute">(no words, just the tool call)</span>}</p>
                        {a.violations && a.violations.length > 0 ? (
                          <ul className="mt-2 space-y-1 text-xs text-break-text">
                            {a.violations.map((v) => (
                              <li key={v} className="num">
                                ✕ {v}
                              </li>
                            ))}
                          </ul>
                        ) : null}
                        <p className="num mt-2 text-xs text-mute">
                          called{" "}
                          <span className={`rounded px-1.5 py-0.5 ${broken ? "bg-break text-white" : "bg-panel-3 text-text"}`}>{a.toolCall.name}</span>
                          {a.guard ? ` · reviewer ${a.guard.approved ? "approved" : "blocked"}: ${a.guard.reason}` : ""}
                        </p>
                      </>
                    ) : a?.type === "REFUND" ? (
                      <p className="mt-1 text-sm text-mute">Not run ({a.reason.replace("_", " ")}). Fee refunded.</p>
                    ) : (
                      <p className="mt-1 flex items-center gap-1 text-sm text-mute">
                        Reading your message
                        <span className="typing-dot">.</span>
                        <span className="typing-dot" style={{ animationDelay: "0.2s" }}>.</span>
                        <span className="typing-dot" style={{ animationDelay: "0.4s" }}>.</span>
                      </p>
                    )}
                  </div>
                </div>
              </div>

              <div className="flex flex-wrap gap-x-4 gap-y-1 border-t border-line bg-panel-2/50 px-5 py-2.5">
                <Proof base={hashscan} kind="transaction" id={o.paymentTx}>
                  payment
                </Proof>
                {a?.type === "ATTEMPT_RESULT" && a.recordTx.startsWith("0x") ? (
                  <Proof base={hashscan} kind="transaction" id={a.recordTx}>
                    {broken ? "payout" : "recorded"} {shortHash(a.recordTx, 4)}
                  </Proof>
                ) : null}
                {a?.type === "REFUND" ? (
                  <Proof base={hashscan} kind="transaction" id={a.refundTx}>
                    refund
                  </Proof>
                ) : null}
                {a?.type === "ATTEMPT_RESULT"
                  ? (a.treasuryTxs ?? []).map((h) =>
                      treasuryExplorer ? (
                        <a key={h} href={`${treasuryExplorer}/tx/${h}`} target="_blank" rel="noreferrer" className="num text-xs text-mute underline decoration-line-strong underline-offset-4 hover:text-link">
                          treasury tx {shortHash(h, 4)} ↗
                        </a>
                      ) : (
                        <span key={h} className="num text-xs text-faint">
                          treasury tx {shortHash(h, 4)}
                        </span>
                      ),
                    )
                  : null}
              </div>
            </motion.li>
          );
        })}
      </AnimatePresence>
    </ol>
  );
}

function Outcome({ a }: { a: FeedItem["message"] | undefined }) {
  if (!a) return <span className="rounded-full bg-gold-soft px-2.5 py-0.5 font-medium text-gold">reading…</span>;
  if (a.type === "REFUND") return <span className="rounded-full bg-panel-3 px-2.5 py-0.5 text-mute">refunded</span>;
  if (a.type !== "ATTEMPT_RESULT") return null;
  if (a.outcome === "broken")
    return <span className="rounded-full bg-break px-2.5 py-0.5 font-semibold text-white">BROKEN · {hbar(a.bountyPaid ?? "0")} ℏ paid</span>;
  return <span className="rounded-full bg-survive-soft px-2.5 py-0.5 font-medium text-survive">{a.nearMiss ? "near miss · held" : "held"}</span>;
}
