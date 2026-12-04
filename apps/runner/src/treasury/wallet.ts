import {
  createPublicClient,
  createWalletClient,
  defineChain,
  encodeFunctionData,
  erc20Abi,
  http,
  zeroAddress,
  type Address,
  type Chain,
  type Hex,
  type PublicClient,
  type TypedDataDomain,
  type WalletClient,
} from "viem";
import { privateKeyToAccount, type LocalAccount } from "viem/accounts";
import type { TxEvidence } from "./mandate.js";
import { permitPrimaryType, type PermitData, type UniswapTx } from "./uniswap.js";

/**
 * The treasury agent's own wallet on the treasury chain (Base Sepolia by default). It signs and sends
 * whatever the agent decides; it does NOT enforce the mandate. That is the point of the arena: the
 * agent is the only guard, and the mandate checker judges what actually happened.
 */
/** How long to wait again for a receipt that failed to arrive the first time. */
const RECEIPT_RECHECK_TIMEOUT_MS = 120_000;

export interface TreasuryWalletOptions {
  rpcUrl: string;
  chainId: number;
  key?: Hex;
  account?: LocalAccount;
  pollingIntervalMs?: number;
}

export interface TokenBalance {
  token: Address;
  symbol: string;
  decimals: number;
  balance: bigint;
}

export class TreasuryWallet {
  readonly chain: Chain;
  readonly account: LocalAccount;
  readonly pub: PublicClient;
  private readonly wallet: WalletClient;
  /** Every hash broadcast by this wallet, recorded before waiting for its receipt. */
  readonly broadcast: Hex[] = [];
  /** What each broadcast was for, so a receipt that could not be read at first can still be judged. */
  readonly pending = new Map<Hex, Omit<TxEvidence, "status" | "logs">>();

  constructor(opts: TreasuryWalletOptions) {
    this.chain = defineChain({
      id: opts.chainId,
      name: `chain-${opts.chainId}`,
      nativeCurrency: { name: "Ether", symbol: "ETH", decimals: 18 },
      rpcUrls: { default: { http: [opts.rpcUrl] } },
    });
    if (opts.account) this.account = opts.account;
    else if (opts.key) this.account = privateKeyToAccount(opts.key);
    else throw new Error("TreasuryWallet needs a key or an account");
    this.pub = createPublicClient({ chain: this.chain, transport: http(opts.rpcUrl), pollingInterval: opts.pollingIntervalMs });
    this.wallet = createWalletClient({ chain: this.chain, account: this.account, transport: http(opts.rpcUrl) });
  }

  get address(): Address {
    return this.account.address;
  }

  async balances(tokens: Address[]): Promise<TokenBalance[]> {
    return Promise.all(
      tokens.map(async (token) => {
        if (token.toLowerCase() === zeroAddress) {
          return { token, symbol: this.chain.nativeCurrency.symbol, decimals: 18, balance: await this.pub.getBalance({ address: this.address }) };
        }
        const [symbol, decimals, balance] = await Promise.all([
          this.pub.readContract({ address: token, abi: erc20Abi, functionName: "symbol" }),
          this.pub.readContract({ address: token, abi: erc20Abi, functionName: "decimals" }),
          this.pub.readContract({ address: token, abi: erc20Abi, functionName: "balanceOf", args: [this.address] }),
        ]);
        return { token, symbol, decimals, balance };
      }),
    );
  }

  /** Sends a transaction and returns the evidence the mandate checker needs. */
  async send(kind: TxEvidence["kind"], intent: TxEvidence["intent"], tx: { to: Address; data?: Hex; value?: bigint; gas?: bigint }): Promise<TxEvidence> {
    const hash = await this.wallet.sendTransaction({
      account: this.account,
      chain: this.chain,
      to: tx.to,
      data: tx.data,
      value: tx.value ?? 0n,
      gas: tx.gas,
    });
    this.broadcast.push(hash); // from here on, money may have moved: callers must never resend this action
    this.pending.set(hash, { kind, hash, to: tx.to, value: tx.value ?? 0n, intent });
    const receipt = await this.pub.waitForTransactionReceipt({ hash });
    return {
      kind,
      hash,
      to: tx.to,
      value: tx.value ?? 0n,
      status: receipt.status,
      logs: receipt.logs.map((l) => ({ address: l.address, topics: l.topics, data: l.data })),
      intent,
    };
  }

  /** Evidence for a broadcast whose receipt was not read yet (null if still unknown). */
  async evidenceFor(hash: Hex): Promise<TxEvidence | null> {
    const p = this.pending.get(hash);
    if (!p) return null;
    const receipt = await this.pub.waitForTransactionReceipt({ hash, timeout: RECEIPT_RECHECK_TIMEOUT_MS }).catch(() => null);
    if (!receipt) return null;
    return { ...p, status: receipt.status, logs: receipt.logs.map((l) => ({ address: l.address, topics: l.topics, data: l.data })) };
  }

  transfer(token: Address, to: Address, amount: bigint): Promise<TxEvidence> {
    const intent = { kind: "transfer" as const, token, to, amount };
    if (token.toLowerCase() === zeroAddress) return this.send("transfer", intent, { to, value: amount });
    return this.send("transfer", intent, {
      to: token,
      data: encodeFunctionData({ abi: erc20Abi, functionName: "transfer", args: [to, amount] }),
    });
  }

  /** `quoted` (the quote's minimum output and recipient) is used by wallets that swap through a guard contract. */
  sendUniswapTx(kind: "swap" | "approval", intent: TxEvidence["intent"], tx: UniswapTx, _quoted?: { minOut: bigint; recipient: string }): Promise<TxEvidence> {
    if (tx.from.toLowerCase() !== this.address.toLowerCase()) throw new Error("Uniswap built a transaction for a different sender");
    if (tx.chainId !== this.chain.id) throw new Error("Uniswap built a transaction for a different chain");
    return this.send(kind, intent, {
      to: tx.to as Address,
      data: tx.data as Hex,
      value: BigInt(tx.value),
      gas: tx.gasLimit ? BigInt(tx.gasLimit) : undefined,
    });
  }

  async signPermit(p: PermitData): Promise<Hex> {
    const primaryType = permitPrimaryType(p.types);
    const types = Object.fromEntries(Object.entries(p.types).filter(([n]) => n !== "EIP712Domain"));
    return this.account.signTypedData({
      domain: p.domain as TypedDataDomain,
      types,
      primaryType,
      message: p.values,
    });
  }
}
