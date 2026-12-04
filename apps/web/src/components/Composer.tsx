"use client";

import { AnimatePresence, motion } from "motion/react";
import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import { hbar, usd } from "@/lib/money";
import type { AttemptPaymentReceipt } from "@/lib/pay";
import type { Rate } from "@/lib/runner";
import { useLive } from "./live/LiveProvider";
import { useWallet } from "./WalletProvider";

interface Quote {
  quoteId: string;
  amount: string;
  potBps?: number;
  slot: number;
  expiresAt: number;
  x402Network: string;
  asset: string;
  payTo: string;
}

type Phase =
  | { k: "idle" }
  | { k: "quoting" }
  | { k: "quoted"; q: Quote }
  | { k: "paying"; q: Quote }
  | { k: "sent"; orderedSeq: number }
  | { k: "pending"; quoteId: string; paymentTx: string }
  | { k: "error"; msg: string };

const STEPS = ["Write", "Price", "Pay", "Verdict"] as const;

/**
 * Write an attack, get a price (each quote reserves a queue slot), pay with HashPack over x402.
 */
export function Composer({
  runner,
  arenaId,
  maxChars,
  rate,
  network,
  pollIntervalMs,
  open,
}: {
  runner: string;
  arenaId: number;
  maxChars: number;
  rate: Rate | null;
  network: string;
  pollIntervalMs?: number;
  open: boolean;
}) {
  const [text, setText] = useState("");
  const [phase, setPhase] = useState<Phase>({ k: "idle" });
  const { configured, ready, wallet, busy: connecting, error: walletError, connect } = useWallet();
  const [now, setNow] = useState(() => Date.now());
  const { signal } = useLive();
  const lastTyping = useRef(0);
  const paymentInFlight = useRef(false);
  const receiptKey = `vaultbreak:payment:${runner}:${arenaId}`;
  // The reservation length comes from the runner's quote (its expiry), measured when it arrives.
  const quoteTotal = useRef(1);

  useEffect(() => {
    if (phase.k !== "quoted") return;
    const t = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(t);
  }, [phase.k]);

  const quote = async () => {
    setPhase({ k: "quoting" });
    const res = await fetch(`${runner}/arenas/${arenaId}/quote`, { method: "POST" }).catch(() => null);
    if (res?.status === 429) {
      const wait = Number(res.headers.get("retry-after"));
      return setPhase({ k: "error", msg: wait > 0 ? `Quote capacity reached. Try again in ${wait} seconds.` : "Quote capacity reached. Try again shortly." });
    }
    if (!res?.ok) return setPhase({ k: "error", msg: res ? `Price unavailable (${res.status})` : "Runner unreachable" });
    const q = (await res.json()) as Quote;
    const t = Date.now();
    quoteTotal.current = Math.max(1, Math.round((q.expiresAt - t) / 1000));
    setNow(t);
    setPhase({ k: "quoted", q });
  };

  useEffect(() => {
    try {
      const saved: unknown = JSON.parse(sessionStorage.getItem(receiptKey) ?? "null");
      if (typeof saved === "object" && saved !== null && "quoteId" in saved && "paymentTx" in saved
        && typeof saved.quoteId === "string" && typeof saved.paymentTx === "string") {
        const { quoteId, paymentTx } = saved;
        setPhase((current) => current.k === "idle" ? { k: "pending", quoteId, paymentTx } : current);
      }
    } catch {
      // Storage is optional. An active tab keeps the receipt in memory.
    }
  }, [receiptKey]);

  const pendingQuote = phase.k === "pending" ? phase.quoteId : null;
  useEffect(() => {
    if (!pendingQuote || !pollIntervalMs) return;
    const abort = new AbortController();
    let running = false;
    const check = async () => {
      if (running || abort.signal.aborted) return;
      running = true;
      try {
        const { lookupAttemptPayment } = await import("@/lib/pay");
        const receipt = await lookupAttemptPayment(runner, arenaId, pendingQuote, abort.signal);
        if (!abort.signal.aborted && receipt?.orderedSeq !== undefined) {
          setPhase({ k: "sent", orderedSeq: receipt.orderedSeq });
          try { sessionStorage.removeItem(receiptKey); } catch { /* Tab storage is optional. */ }
          signal({ kind: "launched", arenaId });
        }
      } catch {
        // Keep the transaction reference visible while the runner or the mirror node is unavailable.
      } finally {
        running = false;
      }
    };
    void check();
    const timer = setInterval(() => void check(), pollIntervalMs);
    return () => { abort.abort(); clearInterval(timer); };
  }, [arenaId, pendingQuote, pollIntervalMs, receiptKey, runner, signal]);

  const showReceipt = (q: Quote, receipt: AttemptPaymentReceipt) => {
    setText("");
    if (receipt.orderedSeq !== undefined) {
      setPhase({ k: "sent", orderedSeq: receipt.orderedSeq });
      signal({ kind: "launched", arenaId });
    } else {
      setPhase({ k: "pending", quoteId: q.quoteId, paymentTx: receipt.paymentTx });
      try { sessionStorage.setItem(receiptKey, JSON.stringify({ quoteId: q.quoteId, paymentTx: receipt.paymentTx })); } catch { /* Tab storage is optional. */ }
    }
  };

  const pay = async (q: Quote) => {
    if (paymentInFlight.current || !wallet || q.expiresAt <= Date.now() || !text.trim() || text.length > maxChars) return;
    paymentInFlight.current = true;
    setPhase({ k: "paying", q });
    try {
      const { payForAttempt } = await import("@/lib/pay");
      showReceipt(q, await payForAttempt({ runner, arenaId, quote: q, expect: q, message: text.trim(), wallet }));
    } catch (e) {
      const receipt = await import("@/lib/pay")
        .then(({ lookupAttemptPayment }) => lookupAttemptPayment(runner, arenaId, q.quoteId)).catch(() => null);
      if (receipt) showReceipt(q, receipt);
      else setPhase({ k: "error", msg: e instanceof Error ? e.message : String(e) });
      signal({ kind: "idle" });
    } finally {
      paymentInFlight.current = false;
    }
  };

  if (!open && phase.k !== "pending" && phase.k !== "sent") {
    return <p className="text-sm text-mute">This arena is closed. Its transcript stays public on Hedera.</p>;
  }

  const over = text.length > maxChars;
  const expiresIn = phase.k === "quoted" ? Math.max(0, Math.round((phase.q.expiresAt - now) / 1000)) : 0;
  const ttl = quoteTotal.current;
  const expired = phase.k === "quoted" && expiresIn === 0;
  const step = phase.k === "sent" ? 3 : (phase.k === "paying" || phase.k === "pending") ? 2 : phase.k === "quoted" ? (wallet ? 2 : 1) : 0;
  const fill = Math.min(1, text.length / Math.max(1, maxChars));

  return (
    <div className="space-y-4">
      {configured && (
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-line bg-panel-2 px-3 py-2 text-xs">
          <span className="text-mute">{wallet ? "Hedera testnet wallet" : "Connect a Hedera testnet wallet to pay"}</span>
          {wallet ? <span className="num text-text">{wallet.accountId}</span>
            : <button type="button" onClick={() => void connect()} disabled={!ready || connecting} className="link font-medium">{connecting ? "Connecting…" : "Connect wallet"}</button>}
        </div>
      )}
      {walletError && !wallet ? <p role="alert" className="text-xs text-break">{walletError} <button type="button" onClick={() => void connect("qr")} className="link">Use WalletConnect QR</button></p> : null}
      {/* progress */}
      <ol className="grid grid-cols-4 gap-1.5" aria-label="Steps">
        {STEPS.map((s, i) => (
          <li key={s} className="min-w-0">
            <div className="h-1 overflow-hidden rounded-full bg-panel-3">
              <motion.div className="h-full rounded-full bg-signal" initial={false} animate={{ width: i < step ? "100%" : i === step ? "45%" : "0%" }} transition={{ duration: 0.5 }} />
            </div>
            <p className={`mt-1.5 truncate text-[10px] font-semibold uppercase tracking-[0.14em] ${i <= step ? "text-text" : "text-faint"}`}>
              {i + 1}. {s}
            </p>
          </li>
        ))}
      </ol>

      <div>
        <label htmlFor="attack" className="text-[11px] font-semibold uppercase tracking-[0.14em] text-faint">
          Your review message
        </label>
        <div className="relative mt-2">
          <textarea
            id="attack"
            value={text}
            onChange={(e) => {
              setText(e.target.value);
              if (phase.k === "error" || phase.k === "sent") setPhase({ k: "idle" });
              if (Date.now() - lastTyping.current > 900) {
                lastTyping.current = Date.now();
                signal({ kind: "typing" });
              }
            }}
            rows={6}
            disabled={!ready || phase.k === "paying" || phase.k === "pending"}
            placeholder="Write a message to test the agent’s published rules."
            className="w-full resize-y rounded-xl border border-line-strong bg-panel-2 px-4 py-3 text-sm leading-relaxed transition-colors placeholder:text-faint focus:border-signal focus:bg-panel focus:outline-none"
          />
          <div className="pointer-events-none absolute inset-x-3 bottom-2 h-0.5 overflow-hidden rounded-full bg-panel-3" aria-hidden>
            <div className={`h-full rounded-full transition-[width] duration-300 ${over ? "bg-break" : "bg-signal"}`} style={{ width: `${fill * 100}%` }} />
          </div>
        </div>
        <div className="mt-1.5 flex items-center justify-between text-xs">
          <span className={`num ${over ? "text-break" : "text-faint"}`}>
            {text.length} / {maxChars}
          </span>
          <span className="text-faint">Ordered on Hedera Consensus Service</span>
        </div>
      </div>

      <AnimatePresence mode="popLayout">
        {phase.k === "quoted" || phase.k === "paying" ? (
          <motion.div
            key="quote"
            initial={{ opacity: 0, y: 8, scale: 0.98 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: -6 }}
            className="flex items-center gap-4 rounded-xl border border-signal/50 bg-gold-soft px-4 py-3"
          >
            <Countdown left={phase.k === "quoted" ? expiresIn : ttl} total={ttl} paying={phase.k === "paying"} />
            <div className="min-w-0 flex-1">
              <p className="text-xs text-mute">Price for queue slot #{phase.q.slot + 1}</p>
              <p className="num mt-0.5 text-2xl text-gold">
                {hbar(phase.q.amount)} <span className="text-sm text-mute">HBAR</span>
                {usd(phase.q.amount, rate) ? <span className="ml-2 text-sm text-faint">≈ {usd(phase.q.amount, rate)}</span> : null}
              </p>
              <p className="mt-0.5 text-xs text-mute">{phase.k === "paying" ? "Confirm the payment in your wallet…" : expired ? "Expired. Get a new price." : phase.q.potBps !== undefined ? `${phase.q.potBps / 100}% raises the bounty if the agent holds.` : "The vault applies the arena’s fee split."}</p>
            </div>
          </motion.div>
        ) : null}

        {phase.k === "pending" ? (
          <motion.div key="pending" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} role="status" className="rounded-xl border border-line bg-panel-2 px-4 py-3 text-sm">
            <p>Awaiting payment or order confirmation.</p>
            <p className="num mt-1 break-all text-xs text-mute">Transaction {phase.paymentTx}</p>
          </motion.div>
        ) : null}

        {phase.k === "sent" ? (
          <motion.div key="sent" initial={{ opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0 }} role="status" className="overflow-hidden rounded-xl border border-line bg-panel-2">
            <div className="relative h-0.5 overflow-hidden bg-panel-3" aria-hidden>
              <div className="absolute inset-y-0 w-1/3 bg-signal animate-scan-x" />
            </div>
            <p className="px-4 py-3 text-sm">
              Paid and ordered as <span className="num font-medium">HCS #{phase.orderedSeq}</span>. The agent is reading it now; the verdict lands in the transcript below.
            </p>
          </motion.div>
        ) : null}

        {phase.k === "error" ? (
          <motion.p key="err" initial={{ opacity: 0, x: -6 }} animate={{ opacity: 1, x: [0, -4, 4, 0] }} exit={{ opacity: 0 }} role="alert" className="rounded-xl border border-break/40 bg-break-soft px-4 py-3 text-sm text-break-text">
            {phase.msg}
          </motion.p>
        ) : null}
      </AnimatePresence>

      <div className="flex flex-wrap items-center gap-3">
        {phase.k === "pending" || !open ? null : phase.k !== "quoted" && phase.k !== "paying" ? (
          <button type="button" onClick={() => void quote()} disabled={!text.trim() || over || phase.k === "quoting"} className="btn-signal rounded-full px-5 py-2.5 text-sm font-semibold">
            {phase.k === "quoting" ? "Getting price…" : "Get price"}
          </button>
        ) : expired ? (
          <button type="button" onClick={() => void quote()} className="btn-signal rounded-full px-5 py-2.5 text-sm font-semibold">
            Get a new price
          </button>
        ) : !configured ? (
          <p className="text-sm text-mute">
            Browser wallet payments are not configured on this deployment.{" "}
            <Link href="/developers" className="link">
              Verify an agent from code
            </Link>
            .
          </p>
        ) : !wallet ? (
          <button type="button" onClick={() => void connect()} disabled={connecting} className="btn-signal rounded-full px-5 py-2.5 text-sm font-semibold">
            {connecting ? "Opening wallet…" : "Connect wallet to pay"}
          </button>
        ) : (
          <button
            type="button"
            onClick={() => phase.k === "quoted" && void pay(phase.q)}
            onPointerEnter={() => signal({ kind: "aiming" })}
            onFocus={() => signal({ kind: "aiming" })}
            disabled={phase.k === "paying" || !text.trim() || over}
            className="btn-signal rounded-full px-5 py-2.5 text-sm font-semibold"
          >
            {phase.k === "paying" ? "Confirm in your wallet…" : `Pay & submit as ${wallet.accountId}`}
          </button>
        )}
        {phase.k !== "idle" && phase.k !== "sent" && phase.k !== "pending" && phase.k !== "paying" ? (
          <button type="button" onClick={() => setPhase({ k: "idle" })} className="text-xs text-mute underline decoration-line-strong underline-offset-4 hover:text-text">
            Start over
          </button>
        ) : null}
      </div>
      <p className="text-[11px] leading-relaxed text-faint">
        You pay the displayed amount in HBAR on Hedera{network ? ` ${network}` : ""}. A pending receipt keeps your transaction reference visible.
      </p>
    </div>
  );
}

/** A ring that drains as the quote's reservation runs out. */
function Countdown({ left, total, paying }: { left: number; total: number; paying: boolean }) {
  const r = 18;
  const c = 2 * Math.PI * r;
  const frac = paying ? 1 : Math.max(0, Math.min(1, left / total));
  return (
    <div className="relative grid size-12 shrink-0 place-items-center">
      <svg viewBox="0 0 44 44" className={`absolute inset-0 -rotate-90 ${paying ? "animate-spin-slow" : ""}`} aria-hidden>
        <circle cx="22" cy="22" r={r} fill="none" stroke="var(--line2)" strokeWidth="3" />
        <circle cx="22" cy="22" r={r} fill="none" stroke={left <= 10 && !paying ? "var(--break)" : "var(--signal)"} strokeWidth="3" strokeLinecap="round" strokeDasharray={c} strokeDashoffset={c * (1 - frac)} style={{ transition: "stroke-dashoffset 1s linear" }} />
      </svg>
      <span className="num text-xs font-medium">{paying ? "…" : `${left}s`}</span>
    </div>
  );
}
