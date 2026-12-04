"use client";

import { useEffect, useState } from "react";
import { GuardPanel } from "../GuardPanel";
import type { GuardView } from "@/lib/runner";

interface Props {
  initial: GuardView;
  runner: string;
  intervalMs?: number;
  explorer: string | null;
  ensAppUrl: string | null;
}

export function LiveGuardPanel({ initial, runner, intervalMs, explorer, ensAppUrl }: Props) {
  const [reading, setReading] = useState({ guard: initial, available: true });
  useEffect(() => {
    if (!intervalMs || intervalMs <= 0) return;
    const abort = new AbortController();
    let running = false;
    const refresh = async () => {
      if (running || abort.signal.aborted || document.visibilityState === "hidden") return;
      running = true;
      try {
        const res = await fetch(`${runner}/treasury-guard`, { cache: "no-store", signal: abort.signal });
        if (!res.ok) throw new Error("treasury read unavailable");
        const guard = await res.json() as GuardView;
        if (guard.address.toLowerCase() !== initial.address.toLowerCase()) throw new Error("treasury deployment changed");
        if (!abort.signal.aborted) setReading({ guard, available: true });
      } catch {
        if (!abort.signal.aborted) setReading((last) => ({ ...last, available: false }));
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
  }, [initial.address, intervalMs, runner]);

  return <GuardPanel g={reading.guard} stale={!reading.available} explorer={explorer} ensAppUrl={ensAppUrl} />;
}
