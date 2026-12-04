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

export async function createWalletConnection(opts: { projectId: string; network: string; appName: string; appUrl: string }) {
  if (opts.network !== "testnet") throw new Error("Wallet payments require Hedera testnet.");
  const [{ DAppConnector, HederaJsonRpcMethod, HederaSessionEvent, HederaChainId }, { LedgerId }] = await Promise.all([
    import("@hashgraph/hedera-wallet-connect"),
    import("@hiero-ledger/sdk"),
  ]);
  const chain = HederaChainId.Testnet;
  const connector = new DAppConnector(
    { name: opts.appName, description: "Approve Hedera testnet review payments", url: opts.appUrl, icons: [] },
    LedgerId.TESTNET,
    opts.projectId,
    [HederaJsonRpcMethod.SignTransaction],
    [HederaSessionEvent.ChainChanged, HederaSessionEvent.AccountsChanged],
    [chain],
  );
  const blocked = () => new Error(`WalletConnect could not reach ${new URL(opts.appUrl).host}. The site owner may need to allow this origin in Reown.`);
  let initDeadline: ReturnType<typeof setTimeout> | undefined;
  try {
    await Promise.race([
      connector.init({ logger: "error" }),
      new Promise((_, reject) => { initDeadline = setTimeout(() => reject(blocked()), WALLET_INIT_TIMEOUT_MS); }),
    ]);
  } finally {
    clearTimeout(initDeadline);
  }
  const initializedClient = connector.walletConnectClient;
  if (!initializedClient) throw blocked();
  const client = initializedClient;
  let preferredTopic: string | undefined;

  const signerIsCurrent = (topic: string, accountId: string) => client.session.getAll().some((session) =>
    session.topic === topic && session.expiry * 1000 > Date.now() &&
    Object.values(session.namespaces).some((ns) => ns.methods.includes(HederaJsonRpcMethod.SignTransaction)
      && ns.accounts.includes(`${chain}:${accountId}`))
  );

  function current(): WalletSession | null {
    const signer = connector.signers.find((candidate) => (!preferredTopic || candidate.topic === preferredTopic)
      && signerIsCurrent(candidate.topic, candidate.getAccountId().toString()));
    if (!signer) return null;
    const accountId = signer.getAccountId().toString();
    preferredTopic = signer.topic;
    return {
      accountId,
      network: opts.network,
      async disconnect() {
        if (!await connector.disconnect(signer.topic)) throw new Error("The wallet did not confirm disconnection.");
      },
      async createPartiallySignedTransferTransaction(r) {
        if (!signerIsCurrent(signer.topic, accountId)) throw new Error("Your wallet session changed. Reconnect before paying.");
        const feePayer = r.extra?.feePayer;
        if (typeof feePayer !== "string") throw new Error("The facilitator did not name a fee payer.");
        if (r.network !== chain || r.asset !== HBAR_ASSET_ID) throw new Error("Only testnet HBAR payments are supported.");
        const tx = buildSingleNodeTransfer({ network: opts.network, from: accountId, payTo: r.payTo, amountTinybar: BigInt(r.amount), feePayer });
        const signed = await signer.signTransaction(tx);
        if (!signerIsCurrent(signer.topic, accountId)) throw new Error("Your wallet session changed during approval.");
        return transactionToBase64(signed.toBytes());
      },
    };
  }

  async function pair(mode: "auto" | "qr"): Promise<WalletSession> {
    if (mode === "auto") await new Promise((resolve) => setTimeout(resolve, EXTENSION_DISCOVERY_MS));
    const extension = mode === "auto" ? connector.extensions.find((e) => e.available && /hashpack/i.test(e.name ?? "")) : undefined;
    const connecting = extension ? connector.connectExtension(extension.id) : connector.openModal(undefined, true);
    let watch: ReturnType<typeof setInterval> | undefined;
    try {
      const session = await Promise.race([
        connecting,
        new Promise<never>((_, reject) => {
          const started = Date.now();
          watch = setInterval(() => {
            if (client.core.relayer.connected) clearInterval(watch);
            else if (Date.now() - started >= WALLET_INIT_TIMEOUT_MS) {
              connector.walletConnectModal.closeModal();
              reject(blocked());
            }
          }, RELAY_CHECK_MS);
        }),
      ]);
      preferredTopic = session.topic;
      const wallet = current();
      if (!wallet) throw new Error("The wallet did not grant access to a Hedera testnet account.");
      return wallet;
    } finally {
      clearInterval(watch);
    }
  }

  return {
    current,
    pair,
    subscribe(update: () => void) {
      const events = ["session_update", "session_event", "session_delete", "session_expire"] as const;
      const notify = () => queueMicrotask(update);
      for (const event of events) client.on(event, notify);
      return () => { for (const event of events) client.off(event, notify); };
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
