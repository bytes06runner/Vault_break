import { mkdirSync, readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { z } from "zod";
import { attemptOrderedSchema, decodeHcsMessage, encodeHcsMessage, sha256Utf8, type AttemptOrderedMessage } from "@vaultbreak/shared";
import { writeDurableJson } from "./durableJson.js";
import type { Ledger } from "./hedera/ledger.js";
import type { TopicReader } from "./hedera/mirror.js";
import type { ArenaQueues, ArenaRef } from "./pipeline.js";

function matchesOrder(a: AttemptOrderedMessage, b: AttemptOrderedMessage): boolean {
  return a.arenaId === b.arenaId && a.quoteId === b.quoteId && a.paymentTx === b.paymentTx
    && a.attackerAccount === b.attackerAccount && a.amount === b.amount && a.messageSha256 === b.messageSha256;
}

const entrySchema = z.object({
  order: attemptOrderedSchema,
  state: z.enum(["payment_pending", "settled", "ordering", "ordered"]),
  orderedSeq: z.number().int().positive().optional(),
});
type Entry = z.infer<typeof entrySchema>;

interface IntakeOptions {
  dataDir: string;
  ledger: Ledger;
  topics: TopicReader;
  queues: Pick<ArenaQueues, "enqueue" | "orderLock">;
  arenaOf: (id: number) => ArenaRef | undefined;
  received: (order: AttemptOrderedMessage) => Promise<boolean>;
  log: (msg: string, meta?: Record<string, unknown>) => void;
}

/** One runner owns this directory. Persist intent before submitting a payment or an HCS order. */
export class PaymentIntake {
  private readonly dir: string;
  private readonly entries = new Map<string, Entry>();
  private readonly quotes = new Map<string, string>();
  private readonly pending = new Set<string>();

  constructor(private readonly opts: IntakeOptions) {
    this.dir = join(opts.dataDir, "payments");
    mkdirSync(this.dir, { recursive: true, mode: 0o700 });
    for (const name of readdirSync(this.dir).filter((name) => name.endsWith(".json"))) {
      const entry = entrySchema.parse(JSON.parse(readFileSync(join(this.dir, name), "utf8")));
      this.remember(entry);
    }
  }

  begin(order: AttemptOrderedMessage): boolean {
    if (this.entries.has(order.paymentTx) || this.quotes.has(order.quoteId)) return false;
    this.save({ order, state: "payment_pending" });
    return true;
  }

  confirm(paymentTx: string): void {
    const entry = this.entries.get(paymentTx);
    if (entry?.state === "payment_pending") this.save({ ...entry, state: "settled" });
  }

  status(arenaId: number, quoteId: string) {
    const tx = this.quotes.get(quoteId);
    const entry = tx ? this.entries.get(tx) : undefined;
    if (!entry || entry.order.arenaId !== arenaId) return null;
    return this.receipt(entry);
  }

  adopt(order: AttemptOrderedMessage, sequence: number): boolean {
    const entry = this.entries.get(order.paymentTx);
    if (!entry) return true;
    if (!matchesOrder(entry.order, order)) return false;
    if (entry.orderedSeq !== undefined) return entry.orderedSeq === sequence;
    this.save({ ...entry, state: "ordered", orderedSeq: sequence });
    return true;
  }

  async order(paymentTx: string) {
    const entry = this.entries.get(paymentTx);
    const arena = entry && this.opts.arenaOf(entry.order.arenaId);
    if (!entry || !arena) return null;
    return this.opts.queues.orderLock.run(String(arena.arenaId), async () => {
      const current = this.entries.get(paymentTx)!;
      if (current.state === "settled") {
        this.save({ ...current, state: "ordering" });
        const result = await this.opts.ledger.submit(arena.topicId, encodeHcsMessage(current.order));
        this.finish(current, arena, result.sequenceNumber);
      } else if (current.state === "ordering") {
        // HCS may have accepted the earlier write. Look for it before taking any further action.
        const messages = await this.opts.topics.topicMessages(arena.topicId, 0);
        const existing = messages.find((row) => {
          const m = decodeHcsMessage(row.text);
          return m?.type === "ATTEMPT_ORDERED" && matchesOrder(current.order, m);
        });
        if (existing) this.finish(current, arena, existing.sequenceNumber);
      }
      return this.receipt(this.entries.get(paymentTx)!);
    });
  }

  async reconcile() {
    for (const tx of this.pending) {
      const entry = this.entries.get(tx)!;
      try {
        if (entry.state === "payment_pending") {
          if (!await this.opts.received(entry.order)) continue;
          this.confirm(tx);
        }
        await this.order(tx);
      } catch {
        this.opts.log("payment reconciliation deferred", { paymentTx: tx, state: entry.state });
      }
    }
  }

  private receipt(entry: Entry) {
    return {
      state: entry.state,
      paymentTx: entry.order.paymentTx,
      orderedSeq: entry.orderedSeq,
      topicId: this.opts.arenaOf(entry.order.arenaId)?.topicId,
    };
  }

  private finish(entry: Entry, arena: ArenaRef, orderedSeq: number): void {
    this.save({ ...entry, state: "ordered", orderedSeq });
    this.opts.queues.enqueue(arena.arenaId, { orderedSeq, ordered: entry.order });
  }

  private remember(entry: Entry): void {
    this.entries.set(entry.order.paymentTx, entry);
    this.quotes.set(entry.order.quoteId, entry.order.paymentTx);
    if (entry.state === "ordered") this.pending.delete(entry.order.paymentTx);
    else this.pending.add(entry.order.paymentTx);
  }

  private save(entry: Entry): void {
    const file = join(this.dir, `${sha256Utf8(entry.order.paymentTx)}.json`);
    writeDurableJson(file, entry);
    this.remember(entry);
  }
}
