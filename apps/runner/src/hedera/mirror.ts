import { z } from "zod";

/**
 * Read-only client for the Hedera mirror node REST API. Every number the app shows that is not a
 * contract read comes from here (exchange rate, balances, HCS messages, transactions).
 * Base URL comes from MIRROR_NODE_URL.
 */

const rateFields = z.object({
  cent_equivalent: z.number().int().positive(),
  hbar_equivalent: z.number().int().positive(),
  expiration_time: z.number().int(),
});
const exchangeRateSchema = z.object({
  current_rate: rateFields,
  next_rate: rateFields,
  timestamp: z.string(),
});

const accountSchema = z.object({
  account: z.string(),
  evm_address: z.string().nullable(),
  balance: z.object({ balance: z.number(), timestamp: z.string().nullable() }).passthrough(),
});

const topicMessageSchema = z.object({
  consensus_timestamp: z.string(),
  message: z.string(), // base64
  sequence_number: z.number().int().positive(),
  topic_id: z.string(),
  chunk_info: z
    .object({
      initial_transaction_id: z.object({
        account_id: z.string(),
        transaction_valid_start: z.string(),
        nonce: z.number().int().optional(),
        scheduled: z.boolean().optional(),
      }),
      number: z.number().int().positive(),
      total: z.number().int().positive(),
    })
    .nullable()
    .optional(),
});
const topicMessagesPageSchema = z.object({
  messages: z.array(topicMessageSchema),
  links: z.object({ next: z.string().nullable() }),
});
export type RawTopicMessage = z.infer<typeof topicMessageSchema>;

/** One logical HCS message: chunks joined, identified by the first chunk's sequence number. */
export interface TopicMessage {
  sequenceNumber: number;
  consensusTimestamp: string;
  text: string;
}

export interface HbarUsdRate {
  centEquivalent: number;
  hbarEquivalent: number;
  timestamp: string;
}

/** Anything that can list a topic's messages: the mirror node in production, the local stack in dev. */
export interface TopicReader {
  topicMessages(topicId: string, afterSequence?: number, maxRows?: number): Promise<TopicMessage[]>;
}

export class MirrorNodeError extends Error {
  constructor(
    public readonly status: number,
    public readonly url: string,
  ) {
    super(`mirror node ${status} for ${url}`);
  }
}

export class MirrorClient implements TopicReader {
  private readonly base: string;

  constructor(
    baseUrl: string,
    private readonly fetchImpl: typeof fetch = fetch,
  ) {
    this.base = baseUrl.replace(/\/+$/, "");
  }

  private async get<T>(pathAndQuery: string, schema: z.ZodType<T>): Promise<T> {
    const url = pathAndQuery.startsWith("http") ? pathAndQuery : `${this.base}${pathAndQuery}`;
    const res = await this.fetchImpl(url, { headers: { accept: "application/json" } });
    if (!res.ok) throw new MirrorNodeError(res.status, url);
    return schema.parse(await res.json());
  }

  /** HBAR/USD as the network publishes it. */
  async exchangeRate(atTimestamp?: string): Promise<HbarUsdRate> {
    const { centEquivalent, hbarEquivalent, timestamp } = await this.exchangeRateWithExpiry(atTimestamp);
    return { centEquivalent, hbarEquivalent, timestamp };
  }

  /** The network uses the next rate after the current one's expiry, even before publishing another pair. */
  async exchangeRateWithExpiry(atTimestamp?: string): Promise<HbarUsdRate & { expiresAtMs: number }> {
    const q = atTimestamp ? `?timestamp=${encodeURIComponent(atTimestamp)}` : "";
    const r = await this.get(`/api/v1/network/exchangerate${q}`, exchangeRateSchema);
    const seconds = atTimestamp ? Number(atTimestamp) : Date.now() / 1000;
    if (!Number.isFinite(seconds)) throw new Error("invalid exchange rate timestamp");
    const rate = seconds < r.current_rate.expiration_time ? r.current_rate : r.next_rate;
    if (seconds >= rate.expiration_time) throw new Error("Hedera exchange rate has expired");
    return {
      centEquivalent: rate.cent_equivalent,
      hbarEquivalent: rate.hbar_equivalent,
      timestamp: r.timestamp,
      expiresAtMs: rate.expiration_time * 1000,
    };
  }

  /** The topic's submit key (raw public key hex), or null if anyone may post to it. */
  async topicSubmitKey(topicId: string): Promise<string | null> {
    const t = await this.get(`/api/v1/topics/${encodeURIComponent(topicId)}`, z.object({ submit_key: z.object({ key: z.string() }).nullable() }));
    return t.submit_key?.key.toLowerCase() ?? null;
  }

  /** Confirm a specific native HBAR payment after it reaches consensus. */
  async confirmedPayment(txId: string, recipient: string, payer: string, amount: bigint): Promise<boolean> {
    const id = txId.replace("@", "-").replace(/\.(\d+)$/, "-$1");
    const r = await this.get(
      `/api/v1/transactions/${encodeURIComponent(id)}`,
      z.object({ transactions: z.array(z.object({
        result: z.string(), name: z.string(), transfers: z.array(z.object({ account: z.string(), amount: z.number().int() })),
      })) }),
    ).catch((e) => {
      if (e instanceof MirrorNodeError && e.status === 404) return null;
      throw e;
    });
    return r?.transactions.some((t) => {
      if (t.result !== "SUCCESS" || t.name !== "CRYPTOTRANSFER") return false;
      const net = (account: string) => t.transfers
        .filter((transfer) => transfer.account === account)
        .reduce((sum, transfer) => sum + BigInt(transfer.amount), 0n);
      return payer !== recipient && net(recipient) === amount && net(payer) === -amount;
    }) ?? false;
  }

  /** A successful transfer touching `account` whose memo is exactly `memo` (newest 100 checked). */
  async findTransferWithMemo(account: string, operator: string, memo: string, amount: bigint): Promise<string | null> {
    const r = await this.get(
      `/api/v1/transactions?account.id=${encodeURIComponent(account)}&transactiontype=CRYPTOTRANSFER&result=success&order=desc&limit=100`,
      z.object({ transactions: z.array(z.object({
        transaction_id: z.string(),
        memo_base64: z.string().nullable().optional(),
        transfers: z.array(z.object({ account: z.string(), amount: z.number().int() })),
      })) }),
    );
    const hit = r.transactions.find((t) => {
      if (!t.memo_base64 || Buffer.from(t.memo_base64, "base64").toString("utf8") !== memo) return false;
      const net = (id: string) => t.transfers
        .filter((transfer) => transfer.account === id)
        .reduce((sum, transfer) => sum + BigInt(transfer.amount), 0n);
      return net(account) === amount && net(operator) <= -amount;
    });
    // mirror ids look like 0.0.1-1700000000-000000001; return the SDK form 0.0.1@1700000000.000000001
    return hit ? hit.transaction_id.replace(/^(\d+\.\d+\.\d+)-(\d+)-(\d+)$/, "$1@$2.$3") : null;
  }

  async account(idOrEvm: string): Promise<{ accountId: string; evmAddress: string | null; balanceTinybar: bigint }> {
    const a = await this.get(`/api/v1/accounts/${encodeURIComponent(idOrEvm)}`, accountSchema);
    return { accountId: a.account, evmAddress: a.evm_address, balanceTinybar: BigInt(a.balance.balance) };
  }

  /**
   * Messages on a topic after `afterSequence`, oldest first, with chunked messages reassembled.
   * Stops after about `maxRows` raw rows (pass Infinity to read to the end); callers page with `afterSequence`.
   */
  async topicMessages(topicId: string, afterSequence = 0, maxRows = Number.POSITIVE_INFINITY, pageLimit = 100): Promise<TopicMessage[]> {
    const raw: RawTopicMessage[] = [];
    // Sequence numbers start at 1 and the mirror node rejects "gt:0", so omit the filter from the start.
    const after = afterSequence > 0 ? `sequencenumber=gt:${afterSequence}&` : "";
    let next: string | null = `/api/v1/topics/${encodeURIComponent(topicId)}/messages?${after}order=asc&limit=${pageLimit}`;
    while (next && raw.length < maxRows) {
      const page: z.infer<typeof topicMessagesPageSchema> = await this.get(next, topicMessagesPageSchema);
      raw.push(...page.messages);
      next = page.links.next;
    }
    return reassembleChunks(raw);
  }
}

import { reassembleChunks } from "@vaultbreak/shared";
export { reassembleChunks };
