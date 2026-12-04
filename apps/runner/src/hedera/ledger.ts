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
import { HCS_MAX_CHUNKS } from "@vaultbreak/shared";

/** Hedera Consensus Service: create topics, submit messages, get their consensus sequence numbers. */
export interface Ledger {
  createTopic(memo: string): Promise<string>;
  submit(topicId: string, text: string): Promise<{ sequenceNumber: number; txId: string }>;
}

/** Native HBAR transfers from the operator account (refunds). */
export interface Payments {
  /** Idempotent within one call: retries reuse one transaction id, so Hedera can never execute it twice. */
  refund(toAccountId: string, tinybar: bigint, memo: string): Promise<string>;
  /** A refund already sent with this memo (from the mirror node), so a refund is never paid twice. */
  findRefund(toAccountId: string, memo: string): Promise<string | null>;
}

export interface HieroOptions {
  network: string; // HEDERA_NETWORK: testnet | mainnet | previewnet
  operatorId: string;
  operatorKey: string; // ECDSA hex
}

const REFUND_ATTEMPTS = 3;

export class HieroLedger implements Ledger, Payments {
  private readonly client: Client;
  private readonly key: PrivateKey;
  private readonly operatorId: AccountId;

  constructor(opts: HieroOptions) {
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
    const amount = Hbar.fromTinybars(tinybar.toString());
    // One transaction id for every retry: Hedera rejects duplicates, so this can never pay twice.
    const txId = TransactionId.generate(this.operatorId);
    const tx = new TransferTransaction()
      .addHbarTransfer(this.operatorId, amount.negated())
      .addHbarTransfer(AccountId.fromString(toAccountId), amount)
      .setTransactionMemo(memo.slice(0, 100))
      .setTransactionId(txId)
      .freezeWith(this.client);
    let last: unknown;
    for (let i = 0; i < attempts; i++) {
      try {
        const res = await tx.execute(this.client);
        await res.getReceipt(this.client);
        return txId.toString();
      } catch (e) {
        last = e;
        // It may have gone through despite the error (or be a duplicate of one that did): ask.
        const receipt = await new TransactionReceiptQuery().setTransactionId(txId).execute(this.client).catch(() => null);
        if (receipt?.status === Status.Success) return txId.toString();
      }
    }
    throw last;
  }

  async findRefund(): Promise<string | null> {
    throw new Error("HieroLedger has no mirror access; the runner wires findRefund to the mirror node");
  }

  close(): void {
    this.client.close();
  }
}
