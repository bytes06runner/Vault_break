"use client";

import { useEffect, useState } from "react";
import { GuardPanel } from "../GuardPanel";
import type { GuardView } from "@/lib/runner";

interface Props {
  initial: GuardView | null;
  address: string;
  chainId: number;
  configHash: string;
  reviews: number;
  runner: string;
  intervalMs?: number;
  explorer: string | null;
  ensAppUrl: string | null;
}

export function LiveGuardPanel({ initial, address, chainId, configHash, reviews, runner, intervalMs, explorer, ensAppUrl }: Props) {
  const [reading, setReading] = useState(initial);
  const [available, setAvailable] = useState(initial !== null);
  const [now, setNow] = useState<number | null>(null);
  useEffect(() => {
    if (!intervalMs || intervalMs <= 0) return;
    const abort = new AbortController();
    let running = false;
    const refresh = async () => {
      setNow(Date.now());
      if (running || abort.signal.aborted || document.visibilityState === "hidden") return;
      running = true;
      try {
        const signal = AbortSignal.any([abort.signal, AbortSignal.timeout(intervalMs)]);
        const res = await fetch(`${runner}/treasury-guard`, { cache: "no-store", signal });
        if (!res.ok) throw new Error("treasury read unavailable");
        const guard = await res.json() as GuardView;
        if (!abort.signal.aborted) {
          setReading(guard);
          setAvailable(true);
        }
      } catch {
        if (!abort.signal.aborted) setAvailable(false);
      } finally {
        running = false;
      }
    };
    const check = () => void refresh();
    const timer = setInterval(check, intervalMs);
    document.addEventListener("visibilitychange", check);
    check();
    return () => {
      abort.abort();
      clearInterval(timer);
      document.removeEventListener("visibilitychange", check);
    };
  }, [intervalMs, runner]);

  const correctDeployment = reading?.address?.toLowerCase() === address.toLowerCase() && reading.chainId === chainId;
  const guard = correctDeployment && reading.snapshot ? reading : null;
  const binding = guard?.snapshot.configHash;
  const otherConfig = !!binding && binding.toLowerCase() !== configHash.toLowerCase();
  const expiry = guard?.lease?.expiresAt;
  useEffect(() => {
    if (guard?.lease?.state !== "active" || expiry == null || !intervalMs) return;
    const delay = expiry * 1000 - Date.now();
    // Longer delays are covered by the normal poll, which also updates the clock.
    if (delay <= 0 || delay > intervalMs) return;
    const timer = setTimeout(() => setNow(Date.now()), delay);
    return () => clearTimeout(timer);
  }, [expiry, guard?.lease?.state, intervalMs]);
  const awaitingExpiry = guard?.lease?.state === "active" && expiry != null && now !== null && now >= expiry * 1000;
  const issue = otherConfig ? "The treasury is bound to a different configuration."
    : !guard ? "The latest treasury reading is unavailable."
    : !available ? "Showing the last verified reading. The latest refresh failed."
    : awaitingExpiry ? "The last active reading has aged past its expiry. Waiting for a newer chain reading."
    : null;

  return <GuardPanel g={otherConfig ? null : guard} issue={issue} reviews={reviews} explorer={explorer} ensAppUrl={ensAppUrl} />;
}
