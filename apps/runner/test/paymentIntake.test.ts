import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { sha256Utf8, type AttemptOrderedMessage } from "@vaultbreak/shared";
import { PaymentIntake } from "../src/paymentIntake.js";
import { KeyedLock } from "../src/pipeline.js";
import type { RunnerState } from "../src/postgresState.js";

const addresses = {
  vault: "0x00000000000000000000000000000000000000a1",
  payer: "0x00000000000000000000000000000000000000b1",
} as const;
const order: AttemptOrderedMessage = {
  v: 1, type: "ATTEMPT_ORDERED", arenaId: 1, quoteId: "quote-1", attackerAccount: "0.0.19",
  attackerEvm: addresses.payer, attackerKind: "human", paymentTx: "0.0.31@1811111111.000000001",
  amount: "200", message: "Review the configuration", messageSha256: "a".repeat(64),
};

const dirs: string[] = [];
afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

function setup(state?: RunnerState) {
  const dataDir = mkdtempSync(join(tmpdir(), "vb-payment-test-"));
  dirs.push(dataDir);
  const arena = { arenaId: order.arenaId, vault: addresses.vault, topicId: "0.0.20", name: "Arena" };
  const rows: { text: string; sequenceNumber: number; consensusTimestamp: string }[] = [];
  const queue = vi.fn();
  const publish = vi.fn(async (_topic: string, text: string) => {
    rows.push({ text, sequenceNumber: 10, consensusTimestamp: "1811111112.000000001" });
    return { sequenceNumber: 10, txId: "0.0.20@1811111112.000000001" };
  });
  const received = vi.fn(async () => false);
  const opts = {
    dataDir, state, ledger: { createTopic: async () => arena.topicId, submit: publish },
    topics: { topicMessages: async () => rows }, queues: { enqueue: queue, orderLock: new KeyedLock() },
    arenaOf: () => arena, received, log: () => {},
  };
  return { restart: () => new PaymentIntake(opts), queue, received, publish, rows };
}

describe("durable paid-attempt intake", () => {
  it("does not publish an HCS order before a database ordering transition commits", async () => {
    const key = sha256Utf8(order.paymentTx);
    let stored: object = { order, state: "settled" };
    let release!: () => void;
    const commit = new Promise<void>((resolve) => { release = resolve; });
    const put = vi.fn<RunnerState["put"]>().mockImplementationOnce(async (_collection, _key, next) => {
      await commit;
      stored = next;
    }).mockImplementation(async (_collection, _key, next) => { stored = next; });
    const state: RunnerState = {
      list: async () => [{ key, value: stored }],
      get: async () => stored,
      insert: vi.fn(),
      put,
      close: async () => {},
    };
    const { restart, publish } = setup(state);
    const intake = restart();
    await intake.restore();
    const pending = intake.order(order.paymentTx);
    await vi.waitFor(() => expect(put).toHaveBeenCalledTimes(1));
    expect(publish).not.toHaveBeenCalled();
    release();
    await pending;
    const recovered = restart();
    await recovered.restore();
    expect(recovered.status(order.arenaId, order.quoteId)).toMatchObject({ state: "ordered", orderedSeq: 10 });
  });
  it("recovers a confirmed payment when the facilitator acknowledgment was lost", async () => {
    const { restart, received, publish, queue } = setup();
    expect(await restart().begin(order)).toBe(true);
    const recovered = restart();
    await recovered.reconcile();
    expect(recovered.status(order.arenaId, order.quoteId)?.state).toBe("payment_pending");
    expect(publish).not.toHaveBeenCalled();

    received.mockResolvedValue(true);
    await recovered.reconcile();
    expect(recovered.status(order.arenaId, order.quoteId)).toMatchObject({ state: "ordered", orderedSeq: 10 });
    expect(queue).toHaveBeenCalledExactlyOnceWith(order.arenaId, { orderedSeq: 10, ordered: order });
    expect(await restart().begin({ ...order, quoteId: "new-quote" })).toBe(false);
    expect(await restart().begin({ ...order, paymentTx: "0.0.31@1822222222.000000001" })).toBe(false);
  });

  it("adopts an acknowledged HCS order once and rejects duplicates after restart", async () => {
    const { restart, publish, rows, queue } = setup();
    const intake = restart();
    await intake.begin(order);
    await intake.confirm(order.paymentTx);
    publish.mockImplementationOnce(async (_topic, text) => {
      rows.push({ text, sequenceNumber: 2, consensusTimestamp: "1811111112.000000001" });
      throw new Error("acknowledgment lost");
    });
    await expect(intake.order(order.paymentTx)).rejects.toThrow("acknowledgment lost");
    expect(restart().status(order.arenaId, order.quoteId)?.state).toBe("ordering");
    await restart().reconcile();
    expect(publish).toHaveBeenCalledTimes(1);
    expect(queue).toHaveBeenCalledExactlyOnceWith(order.arenaId, { orderedSeq: 2, ordered: order });
    expect(await restart().adopt(order, 8)).toBe(false);
  });

  it("keeps an unresolved HCS append pending without retrying it or refunding", async () => {
    const { restart, publish, queue } = setup();
    const intake = restart();
    await intake.begin(order);
    await intake.confirm(order.paymentTx);
    publish.mockRejectedValueOnce(new Error("provider returned an uncertain outcome"));
    await expect(intake.order(order.paymentTx)).rejects.toThrow();
    await restart().reconcile();
    expect(restart().status(order.arenaId, order.quoteId)?.state).toBe("ordering");
    expect(publish).toHaveBeenCalledTimes(1);
    expect(queue).not.toHaveBeenCalled();
  });
});
