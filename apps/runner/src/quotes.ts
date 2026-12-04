import { randomUUID } from "node:crypto";
import { nextFee, type FeeCurveParams } from "@vaultbreak/shared";

/**
 * Attempt prices. Two attackers asking at the same moment must not both be quoted the same fee, or
 * the second would underpay once the first is recorded. Each quote reserves the next queue slot and
 * is priced with the contract's own integer math for that slot.
 *
 *   slot  = attempts already onchain + attempts paid and waiting + live reservations
 *   price = nextFee stepped forward (slot - attemptCount) times
 *
 * A quote that expires frees nothing: later quotes keep their (higher) slots, so they may pay a
 * little more than the contract's nextFee. The contract accepts and splits the excess like any fee,
 * so a payment is never rejected for being too high.
 */
export interface Quote {
  id: string;
  arenaId: number;
  slot: number;
  amount: bigint; // tinybars
  expiresAt: number; // ms epoch
  state: "reserved" | "paying" | "paid";
}

export interface ChainFeeState extends FeeCurveParams {
  attemptCount: number;
  nextFee: bigint;
}

export class QuoteBook {
  private readonly quotes = new Map<string, Quote>();

  constructor(
    private readonly ttlMs: number,
    private readonly now: () => number = Date.now,
  ) {
    if (ttlMs <= 0) throw new Error("quote TTL must be > 0");
  }

  /** `queued` = attempts already paid and waiting to be processed for this arena. */
  reserve(arenaId: number, chain: ChainFeeState, queued: number): Quote {
    this.expire();
    // Every quote not yet in the queue holds its slot, including ones being paid right now.
    const live = [...this.quotes.values()].filter((q) => q.arenaId === arenaId).length;
    const slot = chain.attemptCount + queued + live;
    let amount = chain.nextFee;
    for (let i = chain.attemptCount; i < slot; i++) amount = nextFee(amount, chain);
    const q: Quote = {
      id: randomUUID(),
      arenaId,
      slot,
      amount,
      expiresAt: this.now() + this.ttlMs,
      state: "reserved",
    };
    this.quotes.set(q.id, q);
    return q;
  }

  /** A reserved, unexpired quote for this arena, or null. */
  get(id: string, arenaId: number): Quote | null {
    const q = this.quotes.get(id);
    if (!q || q.arenaId !== arenaId) return null;
    if (q.state === "reserved" && q.expiresAt <= this.now()) {
      this.quotes.delete(id);
      return null;
    }
    return q;
  }

  /**
   * Claims a reserved quote for one paid request, synchronously, before payment is verified or settled.
   * A second request with the same quote (double click, retry) gets null and pays nothing.
   */
  claim(id: string, arenaId: number): Quote | null {
    const q = this.get(id, arenaId);
    if (!q || q.state !== "reserved") return null;
    q.state = "paying";
    return q;
  }

  /** Payment did not go through: the quote can be used again until it expires. */
  release(id: string): void {
    const q = this.quotes.get(id);
    if (q?.state === "paying") q.state = "reserved";
  }

  /** Called once payment has settled. A paid quote can never be paid again. */
  markPaid(id: string): void {
    const q = this.quotes.get(id);
    if (!q || q.state !== "paying") throw new Error(`quote ${id} is not being paid`);
    q.state = "paid";
  }

  /** Paid quotes are only needed until the attempt is ordered on HCS. */
  forget(id: string): void {
    this.quotes.delete(id);
  }

  private expire(): void {
    const t = this.now();
    for (const [id, q] of this.quotes) if (q.state === "reserved" && q.expiresAt <= t) this.quotes.delete(id);
  }
}
