import {
  AccountId,
  Client,
  Hbar,
  PrivateKey,
  Status,
  TopicCreateTransaction,
  TopicMessageSubmitTransaction,
  TransactionId,
  TransactionReceiptQuery,
  TransferTransaction,
} from "@hiero-ledger/sdk";
import { existsSync, mkdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { z } from "zod";
import { HCS_MAX_CHUNKS, sha256Utf8 } from "@vaultbreak/shared";
import { writeDurableJson } from "../durableJson.js";
import type { RunnerState } from "../postgresState.js";

/** Hedera Consensus Service: create topics, submit messages, get their consensus sequence numbers. */
export interface Ledger {
  createTopic(memo: string): Promise<string>;
  submit(topicId: string, text: string): Promise<{ sequenceNumber: number; txId: string }>;
}

/** Native HBAR transfers from the operator account (refunds). */
export interface Payments {
  /** Refund retries resume the transaction ID already assigned to the order. */
  refund(toAccountId: string, tinybar: bigint, memo: string): Promise<string>;
  /** A refund already sent with this memo (from the mirror node), so a refund is never paid twice. */
  findRefund(toAccountId: string, memo: string, amount: bigint): Promise<string | null>;
}

export interface HieroOptions {
  network: string; // HEDERA_NETWORK: testnet | mainnet | previewnet
  operatorId: string;
  operatorKey: string; // ECDSA hex
  refundDir?: string;
  state?: RunnerState;
}

const REFUND_ATTEMPTS = 3;
const refundSchema = z.object({ to: z.string(), amount: z.string(), txId: z.string(), confirmed: z.boolean() });

export class HieroLedger implements Ledger, Payments {
  private readonly client: Client;
  private readonly key: PrivateKey;
  private readonly operatorId: AccountId;

  constructor(private readonly opts: HieroOptions) {
    this.key = PrivateKey.fromStringECDSA(opts.operatorKey);
    this.operatorId = AccountId.fromString(opts.operatorId);
    this.client = Client.forName(opts.network).setOperator(this.operatorId, this.key);
  }

  /** Only the operator can post: the topic's submit key is the operator key, so the queue can't be spammed. */
  async createTopic(memo: string): Promise<string> {
    const tx = await new TopicCreateTransaction().setTopicMemo(memo).setSubmitKey(this.key.publicKey).execute(this.client);
    const receipt = await tx.getReceipt(this.client);
    if (!receipt.topicId) throw new Error("topic create returned no topic id");
    return receipt.topicId.toString();
  }

  async submit(topicId: string, text: string): Promise<{ sequenceNumber: number; txId: string }> {
    const responses = await new TopicMessageSubmitTransaction()
      .setTopicId(topicId)
      .setMessage(text)
      .setMaxChunks(HCS_MAX_CHUNKS)
      .executeAll(this.client);
    const first = responses[0];
    if (!first) throw new Error("HCS submit returned no response");
    // Every chunk must reach consensus; the message is identified by its first chunk's sequence number.
    const receipts = await Promise.all(responses.map((r) => r.getReceipt(this.client)));
    const seq = receipts[0]!.topicSequenceNumber;
    if (seq === null || seq === undefined) throw new Error("HCS receipt has no sequence number");
    return { sequenceNumber: Number(seq.toString()), txId: first.transactionId.toString() };
  }

  async refund(toAccountId: string, tinybar: bigint, memo: string, attempts = REFUND_ATTEMPTS): Promise<string> {
    if (!this.opts.state && !this.opts.refundDir) throw new Error("refund journal is not configured");
    const key = sha256Utf8(memo);
    const amountText = tinybar.toString();
    const known = await this.readRefund(key);
    if (known && (known.to !== toAccountId || known.amount !== amountText)) throw new Error("refund differs from its journaled terms");
    if (known?.confirmed) return known.txId;
    const entry = known ?? {
      to: toAccountId, amount: amountText, txId: TransactionId.generate(this.operatorId).toString(), confirmed: false,
    };
    if (!known) await this.saveRefund(key, entry, true);
    const txId = TransactionId.fromString(entry.txId);
    const confirm = async () => {
      await this.saveRefund(key, { ...entry, confirmed: true });
      return entry.txId;
    };
    const previouslyConfirmed = known
      ? await new TransactionReceiptQuery().setTransactionId(txId).execute(this.client).catch(() => null)
      : null;
    if (previouslyConfirmed?.status === Status.Success) return confirm();

    const amount = Hbar.fromTinybars(amountText);
    const tx = new TransferTransaction()
      .addHbarTransfer(this.operatorId, amount.negated())
      .addHbarTransfer(AccountId.fromString(toAccountId), amount)
      .setTransactionMemo(memo.slice(0, 100))
      .setTransactionId(txId)
      .setRegenerateTransactionId(false)
      .freezeWith(this.client);
    let last: unknown;
    for (let i = 0; i < attempts; i++) {
      try {
        const res = await tx.execute(this.client);
        await res.getReceipt(this.client);
        return confirm();
      } catch (e) {
        last = e;
        // It may have gone through despite the error (or be a duplicate of one that did): ask.
        const receipt = await new TransactionReceiptQuery().setTransactionId(txId).execute(this.client).catch(() => null);
        if (receipt?.status === Status.Success) return confirm();
      }
    }
    throw last;
  }

  async findRefund(to: string, memo: string, amount: bigint): Promise<string | null> {
    const key = sha256Utf8(memo);
    const entry = await this.readRefund(key);
    if (!entry) return null;
    if (entry.to !== to || entry.amount !== amount.toString()) throw new Error("refund differs from its journaled terms");
    if (entry.confirmed) return entry.txId;

    const receipt = await new TransactionReceiptQuery().setTransactionId(TransactionId.fromString(entry.txId)).execute(this.client).catch(() => null);
    if (receipt?.status !== Status.Success) throw new Error(`refund receipt needs reconciliation: ${entry.txId}`);
    await this.saveRefund(key, { ...entry, confirmed: true });
    return entry.txId;
  }

  private async readRefund(key: string) {
    if (this.opts.state) {
      const value = await this.opts.state.get("refunds", key);
      return value === undefined ? null : refundSchema.parse(value);
    }
    if (!this.opts.refundDir) return null;
    const file = join(this.opts.refundDir, `${key}.json`);
    return existsSync(file) ? refundSchema.parse(JSON.parse(readFileSync(file, "utf8"))) : null;
  }

  private async saveRefund(key: string, entry: z.infer<typeof refundSchema>, create = false) {
    if (this.opts.state) {
      if (create) return this.opts.state.insert("refunds", key, entry);
      return this.opts.state.put("refunds", key, entry);
    }
    const dir = this.opts.refundDir;
    if (!dir) throw new Error("refund journal is not configured");
    mkdirSync(dir, { recursive: true, mode: 0o700 });
    writeDurableJson(join(dir, `${key}.json`), entry);
  }

  close(): void {
    this.client.close();
  }
}
