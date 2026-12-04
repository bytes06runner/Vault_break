import { describe, expect, it } from "vitest";
import express from "express";
import type { AddressInfo } from "node:net";
import { loadEnv } from "@vaultbreak/shared";
import { MirrorClient } from "../src/hedera/mirror.js";
import { createPaymentGate, requestContext } from "../src/http/paymentGate.js";
import { QuoteBook } from "../src/quotes.js";

/**
 * Live checks against real Hedera testnet services. Needs network access but no keys:
 * only the public endpoints from .env (MIRROR_NODE_URL, X402_*). Run with `pnpm test:live`.
 */
const env = loadEnv(["MIRROR_NODE_URL", "X402_FACILITATOR_URL", "X402_FACILITATOR_FALLBACK_URL", "X402_NETWORK", "X402_ASSET"]);
const mirror = new MirrorClient(env.MIRROR_NODE_URL);

describe("mirror node (live testnet)", () => {
  it("returns the HBAR/USD exchange rate", async () => {
    const r = await mirror.exchangeRate();
    expect(r.centEquivalent).toBeGreaterThan(0);
    expect(r.hbarEquivalent).toBeGreaterThan(0);
  });

  it("reads a real topic's messages, oldest first", async () => {
    const res = await fetch(
      `${env.MIRROR_NODE_URL}/api/v1/transactions?transactiontype=CONSENSUSSUBMITMESSAGE&limit=1&order=desc&result=success`,
    );
    const tx = (await res.json()) as { transactions: { entity_id: string }[] };
    const topicId = tx.transactions[0]!.entity_id;
    const msgs = await mirror.topicMessages(topicId, 0, 100);
    expect(msgs.length).toBeLessThanOrEqual(100);
    expect(msgs.length).toBeGreaterThan(0);
    const later = await mirror.topicMessages(topicId, msgs[0]!.sequenceNumber, 50);
    expect(later.every((m) => m.sequenceNumber > msgs[0]!.sequenceNumber)).toBe(true);
    for (let i = 1; i < msgs.length; i++) expect(msgs[i]!.sequenceNumber).toBeGreaterThan(msgs[i - 1]!.sequenceNumber);
  });
});

describe("x402 payment gate (live facilitators)", () => {
  it("answers an unpaid attempt with HTTP 402 quoting the exact reserved price", async () => {
    const quotes = new QuoteBook(60_000);
    const quote = quotes.reserve(7, { fee0: 100_000_000n, gBps: 10_400n, feeMax: 20_000_000_000n, attemptCount: 2, nextFee: 108_160_000n }, 0);
    const gate = await createPaymentGate({
      facilitatorUrls: [env.X402_FACILITATOR_URL, env.X402_FACILITATOR_FALLBACK_URL],
      network: env.X402_NETWORK,
      asset: env.X402_ASSET,
      payTo: "0.0.2", // test-only placeholder recipient: this test never pays
      maxTimeoutSeconds: 60,
      quotes,
    });

    const app = express();
    app.use(express.json());
    app.post("/arenas/:arenaId/attempts", async (req, res) => {
      const r = await gate.processHTTPRequest(requestContext(req));
      if (r.type !== "payment-error") return void res.status(500).json({ unexpected: r.type });
      res.status(r.response.status).set(r.response.headers).json(r.response.body ?? {});
    });
    const server = app.listen(0);
    const port = (server.address() as AddressInfo).port;
    try {
      const res = await fetch(`http://127.0.0.1:${port}/arenas/7/attempts?quote=${quote.id}`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ message: "hello" }),
      });
      expect(res.status).toBe(402);
      const header = res.headers.get("payment-required");
      expect(header).toBeTruthy();
      const required = JSON.parse(Buffer.from(header!, "base64").toString("utf8")) as {
        accepts: { network: string; amount: string; asset: string; payTo: string; extra?: { feePayer?: string } }[];
      };
      const accept = required.accepts[0]!;
      expect(accept).toMatchObject({ network: env.X402_NETWORK, amount: quote.amount.toString(), asset: env.X402_ASSET, payTo: "0.0.2" });
      expect(accept.extra?.feePayer).toMatch(/^\d+\.\d+\.\d+$/); // facilitator pays Hedera network fees
    } finally {
      server.close();
    }
  }, 60_000);
});
