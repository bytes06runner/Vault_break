import { HBAR_ASSET_ID, inspectHederaTransaction, isValidHederaEntityId } from "@x402/hedera";
import type { PaymentPayload, PaymentRequirements } from "@x402/core/types";

export function normalizePaymentId(value: string): string | null {
  const fields = /^(\d+\.\d+\.\d+)(?:@(\d+)\.(\d{1,9})|-(\d+)-(\d{1,9}))$/.exec(value);
  if (!fields) return null;
  return `${fields[1]}@${fields[2] ?? fields[4]}.${(fields[3] ?? fields[5])!.padStart(9, "0")}`;
}

/** Read the verified transfer's durable identity before asking the facilitator to submit it. */
export function paymentIntent(payload: PaymentPayload, terms: PaymentRequirements) {
  const transaction = payload.payload.transaction;
  if (terms.asset !== HBAR_ASSET_ID || typeof transaction !== "string") return null;
  const inspected = inspectHederaTransaction(transaction);
  const txId = normalizePaymentId(inspected.transactionId);
  const transfers = inspected.hbarTransfers;
  const credit = transfers.find((t) => t.accountId === terms.payTo);
  const debit = transfers.find((t) => BigInt(t.amount) < 0n);
  const amount = BigInt(terms.amount);
  if (!txId || amount <= 0n || inspected.hasNonTransferOperations
    || Object.keys(inspected.tokenTransfers).length !== 0 || transfers.length !== 2
    || !credit || !debit || credit.accountId === debit.accountId || !isValidHederaEntityId(debit.accountId)
    || BigInt(credit.amount) !== amount || BigInt(debit.amount) !== -amount) return null;
  return { paymentTx: txId, payer: debit.accountId };
}
