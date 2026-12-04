import type { Request } from "express";
import { HTTPFacilitatorClient, type HTTPAdapter, type HTTPRequestContext } from "@x402/core/http";
import { x402HTTPResourceServer, x402ResourceServer } from "@x402/core/server";
import type { Network } from "@x402/core/types";
import { ExactHederaScheme } from "@x402/hedera/exact/server";
import type { QuoteBook } from "../quotes.js";

/**
 * x402 on Hedera for attack attempts. The price of each attempt is the amount of the quote named in
 * `?quote=<id>`, so the 402 the client sees and the payment the facilitator verifies always agree.
 * The handler drives verify -> settle itself (instead of the Express middleware, which settles
 * after the handler runs), so an attempt is only queued once the HBAR has actually moved.
 */
export const ATTEMPT_ROUTE = "POST /arenas/:arenaId/attempts";

export interface PaymentGateOptions {
  facilitatorUrls: string[]; // primary first, then fallbacks
  network: string; // X402_NETWORK, e.g. hedera:testnet
  asset: string; // X402_ASSET, 0.0.0 = HBAR
  payTo: string; // operator account id
  maxTimeoutSeconds: number;
  quotes: QuoteBook;
}

export class ExpressAdapter implements HTTPAdapter {
  constructor(private readonly req: Request, private readonly publicBaseUrl?: string) {}
  getHeader(name: string) {
    return this.req.get(name);
  }
  getMethod() {
    return this.req.method;
  }
  getPath() {
    return this.req.path;
  }
  getUrl() {
    if (this.publicBaseUrl) return `${this.publicBaseUrl.replace(/\/+$/, "")}${this.req.originalUrl}`;
    return `${this.req.protocol}://${this.req.get("host") ?? ""}${this.req.originalUrl}`;
  }
  getAcceptHeader() {
    return this.req.get("accept") ?? "";
  }
  getUserAgent() {
    return this.req.get("user-agent") ?? "";
  }
  getQueryParams() {
    return this.req.query as Record<string, string | string[]>;
  }
  getQueryParam(name: string) {
    return this.req.query[name] as string | string[] | undefined;
  }
  getBody() {
    return this.req.body as unknown;
  }
}

export function requestContext(req: Request, publicBaseUrl?: string): HTTPRequestContext {
  return {
    adapter: new ExpressAdapter(req, publicBaseUrl),
    path: req.path,
    method: req.method,
    paymentHeader: req.get("payment-signature") ?? req.get("x-payment"),
  };
}

export function arenaIdFromPath(path: string): number {
  const m = /^\/arenas\/(\d+)\/attempts\/?$/.exec(path);
  if (!m) throw new Error(`not an attempt path: ${path}`);
  return Number(m[1]);
}

export async function createPaymentGate(opts: PaymentGateOptions): Promise<x402HTTPResourceServer> {
  if (opts.facilitatorUrls.length === 0) throw new Error("at least one facilitator URL is required");
  const network = opts.network as Network;
  const facilitators = opts.facilitatorUrls.map((url) => new HTTPFacilitatorClient({ url }));
  const resourceServer = new x402ResourceServer(facilitators).register(network, new ExactHederaScheme());
  const http = new x402HTTPResourceServer(resourceServer, {
    [ATTEMPT_ROUTE]: {
      accepts: {
        scheme: "exact",
        network,
        payTo: opts.payTo,
        maxTimeoutSeconds: opts.maxTimeoutSeconds,
        price: (ctx) => {
          const raw = ctx.adapter.getQueryParam?.("quote");
          const quoteId = Array.isArray(raw) ? raw[0] : raw;
          const quote = quoteId ? opts.quotes.get(quoteId, arenaIdFromPath(ctx.path)) : null;
          if (!quote || quote.state === "paid") throw new Error("quote missing, expired or already paid");
          return { asset: opts.asset, amount: quote.amount.toString() };
        },
      },
      description: "One paid attempt to make a Vaultbreak agent break its mandate",
      mimeType: "application/json",
    },
  });
  await http.initialize();
  return http;
}
