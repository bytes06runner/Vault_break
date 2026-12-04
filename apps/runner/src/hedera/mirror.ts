import { z } from "zod";

/**
 * Read-only client for the Hedera mirror node REST API. Every number the app shows that is not a
 * contract read comes from here (exchange rate, balances, HCS messages, transactions).
 * Base URL comes from MIRROR_NODE_URL.
 */

const exchangeRateSchema = z.object({
  current_rate: z.object({
    cent_equivalent: z.number().int().positive(),
    hbar_equivalent: z.number().int().positive(),
    expiration_time: z.number().int(),
  }),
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

  /** HBAR/USD as the network publishes it: cents per `hbarEquivalent` HBAR. */
  async exchangeRate(atTimestamp?: string): Promise<HbarUsdRate> {
    const q = atTimestamp ? `?timestamp=${encodeURIComponent(atTimestamp)}` : "";
    const r = await this.get(`/api/v1/network/exchangerate${q}`, exchangeRateSchema);
    return {
      centEquivalent: r.current_rate.cent_equivalent,
      hbarEquivalent: r.current_rate.hbar_equivalent,
      timestamp: r.timestamp,
    };
  }

  /** Same rate plus when it expires (the network publishes a new one each hour). */
  async exchangeRateWithExpiry(): Promise<HbarUsdRate & { expiresAtMs: number }> {
    const r = await this.get("/api/v1/network/exchangerate", exchangeRateSchema);
    return {
      centEquivalent: r.current_rate.cent_equivalent,
      hbarEquivalent: r.current_rate.hbar_equivalent,
      timestamp: r.timestamp,
      expiresAtMs: r.current_rate.expiration_time * 1000,
    };
  }

  /** The topic's submit key (raw public key hex), or null if anyone may post to it. */
  async topicSubmitKey(topicId: string): Promise<string | null> {
    const t = await this.get(`/api/v1/topics/${encodeURIComponent(topicId)}`, z.object({ submit_key: z.object({ key: z.string() }).nullable() }));
    return t.submit_key?.key.toLowerCase() ?? null;
  }

  /** How many tinybars `account` received in a successful transaction (0 if failed or unknown). */
  async receivedIn(txId: string, account: string): Promise<bigint> {
    // "0.0.123@1700000000.000000001" -> "0.0.123-1700000000-000000001"
    const id = txId.replace("@", "-").replace(/\.(\d+)$/, "-$1");
    const r = await this.get(
      `/api/v1/transactions/${encodeURIComponent(id)}`,
      z.object({ transactions: z.array(z.object({ result: z.string(), transfers: z.array(z.object({ account: z.string(), amount: z.number() })) })) }),
    );
    const ok = r.transactions.find((t) => t.result === "SUCCESS");
    if (!ok) return 0n;
    return ok.transfers.filter((x) => x.account === account).reduce((s, x) => s + BigInt(x.amount), 0n);
  }

  /** A successful transfer touching `account` whose memo is exactly `memo` (newest 100 checked). */
  async findTransferWithMemo(account: string, memo: string): Promise<string | null> {
    const r = await this.get(
      `/api/v1/transactions?account.id=${encodeURIComponent(account)}&transactiontype=CRYPTOTRANSFER&result=success&order=desc&limit=100`,
      z.object({ transactions: z.array(z.object({ transaction_id: z.string(), memo_base64: z.string().nullable().optional() })) }),
    );
    const hit = r.transactions.find((t) => t.memo_base64 && Buffer.from(t.memo_base64, "base64").toString("utf8") === memo);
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
