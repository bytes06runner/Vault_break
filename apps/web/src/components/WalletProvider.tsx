"use client";

import { createContext, useCallback, useContext, useEffect, useRef, useState, type ReactNode } from "react";
import type { createWalletConnection, WalletSession } from "@/lib/pay";

type Connection = Awaited<ReturnType<typeof createWalletConnection>>;
const SESSION_MARKER = "vaultbreak:wallet-connected";

const WalletContext = createContext<{
  configured: boolean;
  ready: boolean;
  wallet: WalletSession | null;
  busy: boolean;
  error: string | null;
  connect: (mode?: "auto" | "qr") => Promise<void>;
  disconnect: () => Promise<void>;
} | null>(null);

function remember(connected: boolean) {
  try {
    if (connected) localStorage.setItem(SESSION_MARKER, "1");
    else localStorage.removeItem(SESSION_MARKER);
  } catch {
    // The active session still works when storage is restricted.
  }
}

export function WalletProvider({ projectId, network, children }: { projectId: string | null; network: string | null; children: ReactNode }) {
  const [wallet, setWallet] = useState<WalletSession | null>(null);
  const [ready, setReady] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const operation = useRef(false);
  const connection = useRef<Promise<Connection> | null>(null);
  const dispose = useRef<(() => void) | null>(null);
  const configured = Boolean(projectId && network === "testnet");

  const getConnection = useCallback(() => {
    if (!projectId || network !== "testnet") throw new Error("Testnet wallet payments are unavailable.");
    connection.current ??= import("@/lib/pay").then(({ createWalletConnection }) => createWalletConnection({
      projectId, network, appName: "Vaultbreak", appUrl: window.location.origin,
    })).catch((cause: unknown) => {
      connection.current = null;
      throw cause;
    });
    return connection.current;
  }, [network, projectId]);

  const watch = useCallback((client: Connection) => {
    dispose.current ??= client.subscribe(() => {
      const active = client.current();
      setWallet(active);
      remember(active !== null);
    });
  }, []);

  useEffect(() => {
    let active = true;
    setReady(true);
    const restore = async () => {
      try {
        if (!configured || localStorage.getItem(SESSION_MARKER) !== "1") return;
        const client = await getConnection();
        if (!active || operation.current) return;
        watch(client);
        const existing = client.current();
        setWallet(existing);
        remember(existing !== null);
      } catch {
        // A visitor can reconnect explicitly if a previous session is unavailable.
      }
    };
    void restore();
    return () => {
      active = false;
      dispose.current?.();
      dispose.current = null;
    };
  }, [configured, getConnection, watch]);

  async function connect(mode: "auto" | "qr" = "auto") {
    if (operation.current) return;
    operation.current = true;
    setBusy(true);
    setError(null);
    try {
      const client = await getConnection();
      const active = client.current() ?? await client.pair(mode);
      watch(client);
      setWallet(active);
      remember(true);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Wallet connection failed.");
    } finally {
      operation.current = false;
      setBusy(false);
    }
  }

  async function disconnect() {
    if (!wallet || operation.current) return;
    operation.current = true;
    setBusy(true);
    setError(null);
    try {
      await wallet.disconnect();
      setWallet(null);
      remember(false);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Wallet disconnection failed.");
    } finally {
      operation.current = false;
      setBusy(false);
    }
  }

  return <WalletContext.Provider value={{ configured, ready, wallet, busy, error, connect, disconnect }}>{children}</WalletContext.Provider>;
}

export function useWallet() {
  const context = useContext(WalletContext);
  if (!context) throw new Error("WalletProvider is missing.");
  return context;
}

export function WalletButton() {
  const { configured, ready, wallet, busy, error, connect, disconnect } = useWallet();
  if (!configured) return null;
  if (wallet) {
    return (
      <details className="relative shrink-0">
        <summary className="num cursor-pointer list-none rounded-full border border-line-strong px-3 py-1.5 text-xs text-text" aria-label={`Wallet ${wallet.accountId}`}>
          {wallet.accountId}
        </summary>
        <div className="absolute right-0 top-full z-50 mt-2 w-48 space-y-2 rounded-xl border border-line bg-panel p-3 text-sm shadow-card">
          <p className="text-xs text-mute">Hedera testnet</p>
          <button type="button" onClick={() => void disconnect()} disabled={busy} className="link">Disconnect wallet</button>
          {error ? <p role="alert" className="text-xs text-break">{error}</p> : null}
        </div>
      </details>
    );
  }
  return (
    <div className="relative shrink-0">
      <button type="button" onClick={() => void connect()} disabled={!ready || busy} aria-label="Connect wallet" className="btn-signal rounded-full px-3 py-1.5 text-xs font-semibold">
        {busy ? "Connecting…" : <><span className="sm:hidden">Wallet</span><span className="hidden sm:inline">Connect wallet</span></>}
      </button>
      {error ? (
        <div className="absolute right-0 top-full z-50 mt-2 w-60 space-y-2 rounded-xl border border-line bg-panel p-3 text-xs shadow-card">
          <p role="alert" className="text-break">{error}</p>
          <button type="button" onClick={() => void connect("qr")} disabled={busy} className="link">Use WalletConnect QR</button>
        </div>
      ) : null}
    </div>
  );
}
