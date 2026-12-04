import { AccountId, Client, Hbar, TransactionId, TransferTransaction } from "@hiero-ledger/sdk";

/**
 * Builds the HBAR transfer an x402 Hedera "exact" payment carries, frozen for ONE node.
 *
 * Why one node: Hedera wallets connected over WalletConnect (HashPack via hedera-wallet-connect)
 * sign the body of the first node only and copy that signature onto every other node's body.
 * Each node's body is different, so a multi-node transaction comes back with invalid signatures
 * and the facilitator rejects it (`invalid_exact_hedera_payload_signature_invalid`, seen live on
 * Nov 22, 2026). With a single node, the one signature covers the whole transaction.
 * The facilitator pays the network fee and submits to that node.
 *
 * Browser-safe: no Node built-ins. Used by the web app; tested live against the facilitator.
 */
export interface TransferParams {
  network: string; // testnet | mainnet | previewnet
  from: string; // payer account id
  payTo: string; // x402 payTo account id
  amountTinybar: bigint;
  feePayer: string; // facilitator fee payer (PaymentRequirements.extra.feePayer)
  /** Node to freeze for; a random node of the network when omitted. */
  nodeAccountId?: string;
}

export function buildSingleNodeTransfer(p: TransferParams): TransferTransaction {
  if (p.amountTinybar <= 0n) throw new Error("amount must be positive");
  const client = Client.forName(p.network);
  try {
    const nodes = [...new Set(Object.values(client.network).map((a) => a.toString()))];
    const node = p.nodeAccountId ?? nodes[Math.floor(Math.random() * nodes.length)];
    if (!node) throw new Error(`no nodes known for network ${p.network}`);
    return new TransferTransaction()
      .addHbarTransfer(AccountId.fromString(p.from), Hbar.fromTinybars((-p.amountTinybar).toString()))
      .addHbarTransfer(AccountId.fromString(p.payTo), Hbar.fromTinybars(p.amountTinybar.toString()))
      .setTransactionId(TransactionId.generate(AccountId.fromString(p.feePayer)))
      .setNodeAccountIds([AccountId.fromString(node)])
      .freezeWith(client);
  } finally {
    client.close();
  }
}

export function transactionToBase64(bytes: Uint8Array): string {
  let s = "";
  for (const b of bytes) s += String.fromCharCode(b);
  return btoa(s);
}
