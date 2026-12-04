"use client";

import { useRouter } from "next/navigation";
import { useRef } from "react";
import { useLiveEvents } from "./LiveProvider";

/**
 * Re-reads the page's server data (bounty, attempts, fees) when a real result arrives, so the
 * numbers move on their own. Several results close together cause one refresh.
 */
export function LiveRefresh({ arenaId }: { arenaId?: number }) {
  const router = useRouter();
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  useLiveEvents(() => {
    if (timer.current) clearTimeout(timer.current);
    timer.current = setTimeout(() => router.refresh(), REFRESH_DEBOUNCE_MS);
  }, arenaId);
  return null;
}

/** Lets the chain write land before re-reading; also merges bursts of results. */
const REFRESH_DEBOUNCE_MS = 1500;
