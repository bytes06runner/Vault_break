"use client";

import type { PaymentRequirements } from "@x402/core/types";
import { buildSingleNodeTransfer, transactionToBase64 } from "@vaultbreak/sdk/hederaTransfer";
import { HBAR_ASSET_ID } from "@vaultbreak/shared/units";

/**
 * Browser payments for an attempt: HashPack (via Hedera WalletConnect) signs the same partially
 * signed TransferTransaction that the x402 Hedera "exact" scheme builds in Node (payer -> payTo,
 * transaction id paid by the facilitator's fee payer). The facilitator adds its signature and submits.
 * Everything heavy is imported only when the user clicks Connect.
 */

/** How long the WalletConnect relay may take to accept the connection before we give up. */
const WALLET_INIT_TIMEOUT_MS = 15_000;
const RELAY_CHECK_MS = 250;
/** How long to listen for wallet extensions announcing themselves after init. */
const EXTENSION_DISCOVERY_MS = 1_000;

export interface WalletSession {
  accountId: string;
  network: string;
  disconnect: () => Promise<void>;
  /** x402 client signer backed by the wallet. */
  createPartiallySignedTransferTransaction: (r: PaymentRequirements) => Promise<string>;
}

export async function connectHashPack(opts: { projectId: string; network: string; appName: string; appUrl: string }): Promise<WalletSession> {
  const [{ DAppConnector, HederaJsonRpcMethod, HederaSessionEvent, HederaChainId }, { LedgerId }] = await Promise.all([
    import("@hashgraph/hedera-wallet-connect"),
    import("@hiero-ledger/sdk"),
  ]);
  const chain = opts.network === "mainnet" ? HederaChainId.Mainnet : HederaChainId.Testnet;
  const connector = new DAppConnector(
    { name: opts.appName, description: "Pay per attack attempt over x402", url: opts.appUrl, icons: [] },
    LedgerId.fromString(opts.network),
    opts.projectId,
    Object.values(HederaJsonRpcMethod),
    [HederaSessionEvent.ChainChanged, HederaSessionEvent.AccountsChanged],
    [chain],
  );
  // If the WalletConnect relay rejects this site (its domain is not on the project's allowlist), the
  // relay retries forever and the wallet dialog never gets a pairing link. The relay connects lazily
  // (when the dialog asks for a pairing), so watch it after starting the connection: if it has not
  // connected within the limit, close the dialog and say why. Once it is connected, wait for the user.
  const blocked = () => new Error(`could not reach WalletConnect from ${new URL(opts.appUrl).host}. The site owner may need to allow this domain in their WalletConnect project.`);
  await Promise.race([connector.init({ logger: "error" }), new Promise((_, reject) => setTimeout(() => reject(blocked()), WALLET_INIT_TIMEOUT_MS))]);
  // Browser wallets (HashPack's extension) announce themselves shortly after init. Prefer a direct
  // extension connection; fall back to the WalletConnect QR modal (mobile HashPack) if none answers.
  await new Promise((r) => setTimeout(r, EXTENSION_DISCOVERY_MS));
  const ext = connector.extensions.find((e) => e.available && /hashpack/i.test(e.name ?? "")) ?? connector.extensions.find((e) => e.available);
  const connecting = ext ? connector.connectExtension(ext.id) : connector.openModal();
  let watch: ReturnType<typeof setInterval> | undefined;
  const watchdog = new Promise<never>((_, reject) => {
    const started = Date.now();
    watch = setInterval(() => {
      if (connector.walletConnectClient?.core.relayer.connected) return clearInterval(watch);
      if (Date.now() - started > WALLET_INIT_TIMEOUT_MS) {
        clearInterval(watch);
        connector.walletConnectModal?.closeModal();
        reject(blocked());
      }
    }, RELAY_CHECK_MS);
  });
  try {
    await Promise.race([connecting, watchdog]);
  } finally {
    clearInterval(watch);
  }
  const signer = connector.signers[0];
  if (!signer) throw new Error("wallet connected without an account");
  const accountId = signer.getAccountId().toString();

  return {
    accountId,
    network: opts.network,
    disconnect: () => connector.disconnectAll(),
    async createPartiallySignedTransferTransaction(r) {
      const feePayer = r.extra?.feePayer;
      if (typeof feePayer !== "string") throw new Error("facilitator did not name a fee payer");
      if (r.asset !== HBAR_ASSET_ID) throw new Error("only HBAR payments are supported in the browser");
      // Frozen for a single node: the wallet signs one node's body (see hederaTransfer.ts).
      const tx = buildSingleNodeTransfer({ network: opts.network, from: accountId, payTo: r.payTo, amountTinybar: BigInt(r.amount), feePayer });
      const signed = await signer.signTransaction(tx);
      return transactionToBase64(signed.toBytes());
    },
  };
}


/**
 * Pays for one attempt with the connected wallet. Refuses to pay anything other than exactly the
 * quoted amount, in HBAR, to the runner's advertised payTo, on the runner's network.
 */
export interface AttemptPaymentReceipt {
  state: "payment_pending" | "settled" | "ordering" | "ordered";
  orderedSeq?: number;
  paymentTx: string;
  topicId?: string;
}

export async function lookupAttemptPayment(runner: string, arenaId: number, quoteId: string, signal?: AbortSignal) {
  const res = await fetch(`${runner}/arenas/${arenaId}/attempts/${encodeURIComponent(quoteId)}`, { cache: "no-store", signal });
  return res.ok ? await res.json() as AttemptPaymentReceipt : null;
}

export async function payForAttempt(opts: {
  runner: string;
  arenaId: number;
  quote: { quoteId: string; amount: string };
  expect: { x402Network: string; asset: string; payTo: string };
  message: string;
  wallet: WalletSession;
}): Promise<AttemptPaymentReceipt> {
  const [{ x402Client }, { wrapFetchWithPayment }, { ExactHederaScheme }] = await Promise.all([
    import("@x402/core/client"),
    import("@x402/fetch"),
    import("@x402/hedera/exact/client"),
  ]);
  const network = opts.expect.x402Network as `${string}:${string}`;
  const client = new x402Client()
    .register(network, new ExactHederaScheme(opts.wallet))
    // The x402 client's own cap: only this asset, never more than the quoted amount (atomic units).
    .setSpendControls({ allowedAssets: [{ network, asset: opts.expect.asset, maxAmountPerPayment: opts.quote.amount }] })
    .registerPolicy((_v, reqs) =>
      reqs.filter((r) => r.network === network && r.asset === opts.expect.asset && r.payTo === opts.expect.payTo && r.amount === opts.quote.amount),
    );
  const pay = wrapFetchWithPayment(fetch, client);
  const res = await pay(`${opts.runner}/arenas/${opts.arenaId}/attempts?quote=${encodeURIComponent(opts.quote.quoteId)}`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ message: opts.message, attackerKind: "human" }),
  });
  const body = (await res.json().catch(() => ({}))) as Partial<AttemptPaymentReceipt> & { error?: string };
  if (res.status !== 202 || !body.state || !body.paymentTx) {
    const reference = body.paymentTx ? `. Transaction ${body.paymentTx}` : "";
    throw new Error(`${body.error ?? `runner answered ${res.status}`}${reference}`);
  }
  return { state: body.state, paymentTx: body.paymentTx, orderedSeq: body.orderedSeq, topicId: body.topicId };
}
