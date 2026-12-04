import { describe, expect, it, vi } from "vitest";
import type { GuardView } from "../src/treasury/guardView.js";
import { treasuryMonitor } from "../src/treasury/monitor.js";

const guard: GuardView = {
  address: "test-guard",
  chainId: 1,
  capName: "test.eth",
  capKey: "test-lease",
  router: "test-router",
  capCents: "100",
  snapshot: { block: "1", timestamp: 100, configHash: null },
  lease: { state: "active", observedAt: 95, expiresAt: 105, sourceBlock: "2" },
  spentCents: "25",
  remainingCents: "75",
  windowSec: 100,
  holdings: [],
};

describe("treasuryMonitor", () => {
  it("shares reads and separates an expired allowance from a stale RPC head", async () => {
    let now = 100_000;
    const read = vi.fn(async () => guard);
    const monitor = treasuryMonitor(read, {
      cacheMs: 1_000, timeoutMs: 100, maxHeadAgeSec: 10, expectRenewal: true, log: vi.fn(), now: () => now,
    });
    await Promise.all([monitor.view(), monitor.readiness()]);
    expect(read).toHaveBeenCalledTimes(1);
    now = 106_000;
    expect((await monitor.readiness()).checks).toEqual({
      treasuryReadable: true, treasuryHeadRecent: true, allowanceCurrent: false,
    });
    now = 111_000;
    await expect(monitor.view()).rejects.toThrow("stale or future");
    expect((await monitor.readiness()).checks.treasuryHeadRecent).toBe(false);
  });

  it("reports a timed-out RPC and allows the next shared read to recover", async () => {
    vi.useFakeTimers();
    try {
      const read = vi.fn<() => Promise<GuardView>>()
        .mockImplementationOnce(() => new Promise(() => {}))
        .mockResolvedValue(guard);
      const monitor = treasuryMonitor(read, {
        cacheMs: 1_000, timeoutMs: 40, maxHeadAgeSec: 10, expectRenewal: false, log: vi.fn(), now: () => 100_000,
      });
      const status = monitor.readiness();
      await vi.advanceTimersByTimeAsync(40);
      expect((await status).checks.treasuryReadable).toBe(false);
      await expect(monitor.view()).resolves.toEqual(guard);
      expect(read).toHaveBeenCalledTimes(2);
    } finally {
      vi.useRealTimers();
    }
  });
});
