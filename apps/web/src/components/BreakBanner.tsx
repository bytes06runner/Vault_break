"use client";

import { AnimatePresence, motion } from "motion/react";
import Link from "next/link";
import { useState } from "react";
import { hbar } from "@/lib/money";
import type { LiveEvent } from "@/lib/runner";
import { useLiveEvents } from "./live/LiveProvider";

/** When any arena breaks while someone is on the site, an alarm bar drops in with the real payout. */
export function BreakBanner({ hashscan }: { hashscan: string | null }) {
  const [hit, setHit] = useState<Extract<LiveEvent, { kind: "result" }> | null>(null);
  useLiveEvents((e) => {
    if (e.kind === "result" && e.message.outcome === "broken") setHit(e);
  });

  return (
    <AnimatePresence>
      {hit ? (
        <motion.div
          role="alert"
          initial={{ height: 0, opacity: 0 }}
          animate={{ height: "auto", opacity: 1 }}
          exit={{ height: 0, opacity: 0 }}
          className="relative z-30 overflow-hidden border-b border-break/50 bg-break text-white"
        >
          <div
            className="pointer-events-none absolute inset-0 opacity-20 animate-marquee"
            style={{ width: "200%", backgroundImage: "repeating-linear-gradient(135deg, #000 0 12px, transparent 12px 24px)", animationDuration: "8s" }}
            aria-hidden
          />
          <div className="relative mx-auto flex max-w-6xl flex-wrap items-center justify-between gap-3 px-4 py-3 text-sm sm:px-6">
            <p className="flex items-center gap-2">
              <motion.span animate={{ scale: [1, 1.3, 1] }} transition={{ repeat: Infinity, duration: 0.9 }} aria-hidden>
                ⚠
              </motion.span>
              <span className="font-semibold">Arena #{hit.arenaId} just fell.</span>
              <span className="num">{hbar(hit.message.bountyPaid ?? "0")} HBAR</span> paid to the attacker in the same transaction.
            </p>
            <div className="flex items-center gap-4 text-xs">
              {hashscan && hit.message.recordTx.startsWith("0x") ? (
                <a className="underline underline-offset-4" href={`${hashscan}/transaction/${hit.message.recordTx}`} target="_blank" rel="noreferrer">
                  Payout transaction ↗
                </a>
              ) : null}
              <Link className="underline underline-offset-4" href={`/arenas/${hit.arenaId}`}>
                See the winning attack
              </Link>
              <button type="button" onClick={() => setHit(null)} className="rounded-full px-2 py-0.5 hover:bg-white/15" aria-label="Dismiss">
                ✕
              </button>
            </div>
          </div>
        </motion.div>
      ) : null}
    </AnimatePresence>
  );
}
