"use client";

import { createContext, useCallback, useContext, useEffect, useRef, useState, type ReactNode } from "react";
import type { LiveEvent } from "@/lib/runner";

/**
 * One server-sent-events connection per tab, shared by everything that reacts to real attempts:
 * the vault door, Keeper, the activity ticker, the break banner and the transcript.
 * "local" signals (the visitor typing, paying) let the mascot react before the chain answers;
 * they never change any number on the page.
 */
export type LocalSignal = { kind: "typing" } | { kind: "aiming" } | { kind: "launched"; arenaId: number } | { kind: "idle" };

type Listener = (e: LiveEvent) => void;
type LocalListener = (s: LocalSignal) => void;

interface LiveCtx {
  connected: boolean;
  subscribe: (fn: Listener) => () => void;
  onLocal: (fn: LocalListener) => () => void;
  signal: (s: LocalSignal) => void;
}

const Ctx = createContext<LiveCtx | null>(null);

export function LiveProvider({ runner, children }: { runner: string; children: ReactNode }) {
  const [connected, setConnected] = useState(false);
  const listeners = useRef(new Set<Listener>());
  const locals = useRef(new Set<LocalListener>());

  useEffect(() => {
    const es = new EventSource(`${runner}/events`);
    const relay = (ev: MessageEvent<string>) => {
      try {
        const e = JSON.parse(ev.data) as LiveEvent;
        listeners.current.forEach((fn) => fn(e));
      } catch {
        // a malformed frame is ignored; the next one still arrives
      }
    };
    es.onopen = () => setConnected(true);
    es.onerror = () => setConnected(es.readyState === EventSource.OPEN);
    es.addEventListener("result", relay as EventListener);
    es.addEventListener("refund", relay as EventListener);
    return () => es.close();
  }, [runner]);

  const subscribe = useCallback((fn: Listener) => {
    listeners.current.add(fn);
    return () => void listeners.current.delete(fn);
  }, []);
  const onLocal = useCallback((fn: LocalListener) => {
    locals.current.add(fn);
    return () => void locals.current.delete(fn);
  }, []);
  const signal = useCallback((s: LocalSignal) => locals.current.forEach((fn) => fn(s)), []);

  return <Ctx.Provider value={{ connected, subscribe, onLocal, signal }}>{children}</Ctx.Provider>;
}

export function useLive(): LiveCtx {
  const c = useContext(Ctx);
  if (!c) throw new Error("useLive outside LiveProvider");
  return c;
}

/** Calls fn for every real result/refund event (optionally only for one arena). */
export function useLiveEvents(fn: Listener, arenaId?: number) {
  const { subscribe } = useLive();
  const ref = useRef(fn);
  ref.current = fn;
  useEffect(() => subscribe((e) => (arenaId === undefined || e.arenaId === arenaId) && ref.current(e)), [subscribe, arenaId]);
}

export function useLocalSignals(fn: LocalListener) {
  const { onLocal } = useLive();
  const ref = useRef(fn);
  ref.current = fn;
  useEffect(() => onLocal((s) => ref.current(s)), [onLocal]);
}
