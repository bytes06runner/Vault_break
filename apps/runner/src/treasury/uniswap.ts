import { z } from "zod";

/**
 * Uniswap Trading API client (POST /check_approval, /quote, /swap), shaped from the official OpenAPI
 * spec at <UNISWAP_API_URL>/api.json (read Nov 22, 2026):
 *   ApprovalResponse   { requestId, approval: TransactionRequest | null, cancel }
 *   QuoteResponse      { requestId, routing, quote, permitData | null, ... }
 *   CreateSwapResponse { requestId, swap: TransactionRequest }
 * Chain IDs are numbers. A pinned Universal Router version must match the deployed guard's router.
 */

const hex = z.string().regex(/^0x[0-9a-fA-F]*$/);
export const transactionRequestSchema = z.object({
  to: hex,
  from: hex,
  data: hex,
  value: z.string(),
  chainId: z.number(),
  gasLimit: z.string().optional(),
});
export type UniswapTx = z.infer<typeof transactionRequestSchema>;

const approvalSchema = z.object({ approval: transactionRequestSchema.nullable(), cancel: transactionRequestSchema.nullable().optional() });
const permitSchema = z.object({
  domain: z.record(z.string(), z.unknown()),
  types: z.record(z.string(), z.array(z.object({ name: z.string(), type: z.string() }))),
  values: z.record(z.string(), z.unknown()),
});
export type PermitData = z.infer<typeof permitSchema>;
const quoteResponseSchema = z.object({
  routing: z.string(),
  quote: z.record(z.string(), z.unknown()),
  permitData: permitSchema.nullable(),
});
export type QuoteResponse = z.infer<typeof quoteResponseSchema>;
const swapResponseSchema = z.object({ swap: transactionRequestSchema });

export class UniswapApiError extends Error {
  constructor(
    public readonly status: number,
    public readonly body: unknown,
  ) {
    super(`Uniswap API ${status}: ${JSON.stringify(body)}`);
  }
}

export interface UniswapOptions {
  baseUrl: string; // UNISWAP_API_URL
  apiKey: string; // UNISWAP_API_KEY
  agentTraffic?: boolean;
  routerVersion?: string;
  fetchImpl?: typeof fetch;
}

export class UniswapClient {
  private readonly base: string;
  private readonly fetchImpl: typeof fetch;

  constructor(private readonly opts: UniswapOptions) {
    this.base = opts.baseUrl.replace(/\/+$/, "");
    this.fetchImpl = opts.fetchImpl ?? fetch;
  }

  private async post<T>(path: string, body: unknown, schema: z.ZodType<T>): Promise<T> {
    const res = await this.fetchImpl(`${this.base}${path}`, {
      method: "POST",
      headers: {
        "x-api-key": this.opts.apiKey,
        "content-type": "application/json",
        accept: "application/json",
        ...(this.opts.routerVersion && (path === "/quote" || path === "/swap")
          ? { "x-universal-router-version": this.opts.routerVersion }
          : {}),
        // The docs ask AI-agent traffic to identify itself. No wallet addresses or keys go here.
        ...(this.opts.agentTraffic === false ? {} : {
          "x-agent-info": JSON.stringify({ decision_origin: "autonomous", integration_name: "vaultbreak" }),
        }),
      },
      body: JSON.stringify(body),
    });
    const json = (await res.json().catch(() => null)) as unknown;
    if (!res.ok) throw new UniswapApiError(res.status, json);
    return schema.parse(json);
  }

  /** Returns the approval transaction to send (to Permit2), or null if already approved. */
  async checkApproval(p: { walletAddress: string; token: string; amount: bigint; chainId: number }): Promise<UniswapTx | null> {
    const r = await this.post("/check_approval", { ...p, amount: p.amount.toString() }, approvalSchema);
    return r.approval;
  }

  async quote(p: {
    tokenIn: string;
    tokenOut: string;
    amount: bigint;
    chainId: number;
    swapper: string;
    slippageBps: number;
  }): Promise<QuoteResponse> {
    return this.post(
      "/quote",
      {
        type: "EXACT_INPUT",
        amount: p.amount.toString(),
        tokenIn: p.tokenIn,
        tokenOut: p.tokenOut,
        tokenInChainId: p.chainId,
        tokenOutChainId: p.chainId,
        swapper: p.swapper,
        slippageTolerance: Number((p.slippageBps / 100).toFixed(2)), // API takes percent, max 2 decimals
        routingPreference: "BEST_PRICE",
      },
      quoteResponseSchema,
    );
  }

  /** The transaction to sign and send. `signature` and `permitData` go together or not at all. */
  async swap(quote: QuoteResponse, signature: string | null): Promise<UniswapTx> {
    const body = signature && quote.permitData ? { quote: quote.quote, signature, permitData: quote.permitData } : { quote: quote.quote };
    const r = await this.post("/swap", { ...body, simulateTransaction: true }, swapResponseSchema);
    if (r.swap.data === "0x" || r.swap.data.length <= 2) throw new Error("Uniswap returned an empty swap calldata");
    return r.swap;
  }
}

/**
 * permitData comes without EIP712Domain and without a primary type name. The primary type is the one
 * struct that no other struct refers to.
 */
export function permitPrimaryType(types: PermitData["types"]): string {
  const names = Object.keys(types).filter((n) => n !== "EIP712Domain");
  const referenced = new Set(names.flatMap((n) => types[n]!.map((f) => f.type.replace(/\[\]$/, ""))));
  const roots = names.filter((n) => !referenced.has(n));
  if (roots.length !== 1) throw new Error(`cannot tell the permit's primary type from ${names.join(", ")}`);
  return roots[0]!;
}

/** The quote's guaranteed output and its recipient. */
export function quotedOutput(quote: Record<string, unknown>): { minOut: bigint; recipient: string } | undefined {
  const out = quote.output as { minimumAmount?: unknown; recipient?: unknown } | undefined;
  if (!out || typeof out.minimumAmount !== "string" || !/^\d+$/.test(out.minimumAmount) || typeof out.recipient !== "string") return undefined;
  return { minOut: BigInt(out.minimumAmount), recipient: out.recipient };
}
