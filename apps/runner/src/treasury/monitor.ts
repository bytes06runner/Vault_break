import type { GuardView } from "./guardView.js";

export function treasuryMonitor(read: () => Promise<GuardView>, options: {
  cacheMs: number;
  timeoutMs: number;
  maxHeadAgeSec: number;
  expectRenewal: boolean;
  log: (error: unknown) => void;
  now?: () => number;
}) {
  const now = options.now ?? Date.now;
  let pending: Promise<GuardView> | undefined;
  let cached: { at: number; view: GuardView } | undefined;
  function snapshot(): Promise<GuardView> {
    if (cached && now() - cached.at < options.cacheMs) return Promise.resolve(cached.view);
    if (pending) return pending;
    let deadline: ReturnType<typeof setTimeout>;
    const timeout = new Promise<never>((_resolve, reject) => {
      deadline = setTimeout(() => reject(new Error("treasury snapshot exceeded its deadline")), options.timeoutMs);
    });
    pending = Promise.race([Promise.resolve().then(read), timeout]).then((view) => {
      cached = { at: now(), view };
      return view;
    }).catch((error: unknown) => {
      options.log(error);
      throw error;
    }).finally(() => {
      clearTimeout(deadline);
      pending = undefined;
    });
    return pending;
  }

  function recent(view: GuardView): boolean {
    return Math.abs(Math.floor(now() / 1000) - view.snapshot.timestamp) <= options.maxHeadAgeSec;
  }

  return {
    async view() {
      const view = await snapshot();
      if (!recent(view)) throw new Error("treasury RPC returned a stale or future chain head");
      return view;
    },
    async readiness() {
      const view = await snapshot().catch(() => null);
      const lease = view?.lease;
      const leaseCurrent = lease?.state === "active" && lease.expiresAt !== null && lease.expiresAt > Math.floor(now() / 1000);
      return {
        checks: {
          treasuryReadable: view !== null,
          treasuryHeadRecent: view !== null && recent(view),
          ...(options.expectRenewal ? { allowanceCurrent: leaseCurrent } : {}),
          ...(view?.pricingReady !== undefined ? { outputPricing: view.pricingReady } : {}),
        },
        block: view?.snapshot.block ?? null,
        leaseState: lease?.state ?? null,
      };
    },
  };
}
