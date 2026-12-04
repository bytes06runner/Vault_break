import { AccountId, Hbar, TransactionId, TransferTransaction } from "@hiero-ledger/sdk";
import type { PaymentPayload, PaymentRequirements } from "@x402/core/types";
import { describe, expect, it } from "vitest";
import { HBAR_ASSET_ID } from "@vaultbreak/shared";
import { normalizePaymentId, paymentIntent } from "../src/hedera/paymentIntent.js";

describe("Hedera payment identity", () => {
  const terms = { asset: HBAR_ASSET_ID, payTo: "0.0.456", amount: "750" } as PaymentRequirements;
  const transactionId = TransactionId.fromString("0.0.789@1811111111.000000042");
  const tx = new TransferTransaction()
    .setTransactionId(transactionId)
    .setNodeAccountIds([AccountId.fromString("0.0.3")])
    .addHbarTransfer("0.0.123", Hbar.fromTinybars(-750))
    .addHbarTransfer(terms.payTo, Hbar.fromTinybars(750))
    .freeze();
  const payload: PaymentPayload = { x402Version: 2, accepted: terms, payload: { transaction: Buffer.from(tx.toBytes()).toString("base64") } };

  it("derives the payer from the HBAR debit and keeps the facilitator's transaction id", () => {
    expect(paymentIntent(payload, terms)).toEqual({ paymentTx: transactionId.toString(), payer: "0.0.123" });
    expect(paymentIntent(payload, { ...terms, amount: "751" })).toBeNull();
  });

  it("normalizes the facilitator and mirror formats to the same payment id", () => {
    expect(normalizePaymentId("0.0.789-1811111111-000000042")).toBe(transactionId.toString());
    expect(normalizePaymentId("not-a-transaction")).toBeNull();
  });
});
