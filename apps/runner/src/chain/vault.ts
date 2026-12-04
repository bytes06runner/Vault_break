import {
  createPublicClient,
  createWalletClient,
  defineChain,
  http,
  parseEventLogs,
  type Address,
  type Chain,
  type Hex,
  type PublicClient,
  type WalletClient,
} from "viem";
import { privateKeyToAccount, type LocalAccount } from "viem/accounts";
import { arenaFactoryAbi, arenaVaultAbi, scoreRegistryAbi } from "@vaultbreak/shared";

/** Mirrors the Solidity enum in ArenaTypes.sol (None is 0 so an uninitialised read is never Open). */
export const VAULT_STATUS = ["none", "open", "broken", "closed", "cancelled"] as const;
export type VaultStatus = (typeof VAULT_STATUS)[number];

export interface VaultState {
  address: Address;
  arenaId: number;
  status: VaultStatus;
  builder: Address;
  configHash: Hex;
  hcsTopicId: string;
  arenaType: number;
  fee0: bigint;
  gBps: bigint;
  feeMax: bigint;
  nextFee: bigint;
  attemptCount: number;
  lastHcsSeq: number;
  seed: bigint;
  pot: bigint;
  potBps: number;
  totalFees: bigint;
  uniqueAttackers: number;
  openedAt: number;
  minDuration: number;
  winner: Address;
  bountyPaid: bigint;
}

export interface FinalScoreView {
  vault: Address;
  arenaId: number;
  status: VaultStatus;
  feesPaid: bigint;
  bountyPaid: bigint;
  attempts: number;
  uniqueAttackers: number;
  durationSec: number;
  recordedAt: number;
}

export interface ScoreView {
  configHash: Hex;
  bountyAtStake: bigint;
  liveCostToBreak: bigint;
  latestVault: Address;
  history: FinalScoreView[];
}

export class VaultReceiptUnconfirmed extends Error {
  constructor(readonly txHash: Hex) {
    super(`vault write needs receipt reconciliation: ${txHash}`);
  }
}

export class VaultWriteReverted extends Error {
  constructor(readonly txHash: Hex) {
    super(`vault write reverted: ${txHash}`);
  }
}

export interface RecordResult {
  txHash: Hex;
  bountyPaid?: bigint;
}

/** What the attempt pipeline needs from the chain. VaultChain implements it against a real RPC. */
export interface ArenaChain {
  readVault(vault: Address): Promise<VaultState>;
  recordAttempt(vault: Address, id: number, attacker: Address, hcsSeq: number, fee: bigint): Promise<RecordResult>;
  recordBreak(vault: Address, id: number, attacker: Address, hcsSeq: number, fee: bigint): Promise<RecordResult>;
  /** True if an attempt with this HCS sequence number is recorded in the vault. */
  isRecorded(vault: Address, hcsSeq: number): Promise<boolean>;
}

export interface VaultChainOptions {
  rpcUrl: string;
  chainId: number;
  /** The operator: either its private key (production) or a ready account (local dev stack). */
  operatorKey?: Hex;
  account?: LocalAccount;
  /**
   * How many units of transaction `value` make one contract-side unit. On Hedera the JSON-RPC relay
   * takes weibars and contracts see tinybars, so this is WEIBAR_PER_TINYBAR. On a plain EVM test chain it is 1.
   */
  valuePerUnit: bigint;
  /** How often to poll for receipts; viem's default when omitted. */
  pollingIntervalMs?: number;
}

export class VaultChain implements ArenaChain {
  readonly chain: Chain;
  readonly account: LocalAccount;
  readonly pub: PublicClient;
  private readonly wallet: WalletClient;

  constructor(private readonly opts: VaultChainOptions) {
    this.chain = defineChain({
      id: opts.chainId,
      name: `chain-${opts.chainId}`,
      nativeCurrency: { name: "native", symbol: "NATIVE", decimals: 18 },
      rpcUrls: { default: { http: [opts.rpcUrl] } },
    });
    if (opts.account) this.account = opts.account;
    else if (opts.operatorKey) this.account = privateKeyToAccount(opts.operatorKey);
    else throw new Error("VaultChain needs operatorKey or account");
    this.pub = createPublicClient({ chain: this.chain, transport: http(opts.rpcUrl), pollingInterval: opts.pollingIntervalMs });
    this.wallet = createWalletClient({ chain: this.chain, account: this.account, transport: http(opts.rpcUrl) });
  }

  async arenaCount(factory: Address): Promise<number> {
    return Number(await this.pub.readContract({ address: factory, abi: arenaFactoryAbi, functionName: "arenaCount" }));
  }

  async arenaAddress(factory: Address, arenaId: number): Promise<Address> {
    return this.pub.readContract({ address: factory, abi: arenaFactoryAbi, functionName: "arenas", args: [BigInt(arenaId)] });
  }

  async bountyAtStake(registry: Address, configHash: Hex): Promise<bigint> {
    return this.pub.readContract({ address: registry, abi: scoreRegistryAbi, functionName: "bountyAtStake", args: [configHash] });
  }

  /** Everything the score page needs for one agent config, straight from ScoreRegistry. */
  async scoreView(registry: Address, configHash: Hex): Promise<ScoreView> {
    const blockNumber = await this.pub.getBlockNumber({ cacheTime: 0 });
    const read = <T>(functionName: "bountyAtStake" | "liveCostToBreak" | "latestVault" | "scoreCount") =>
      this.pub.readContract({ address: registry, abi: scoreRegistryAbi, functionName, args: [configHash], blockNumber }) as Promise<T>;
    const [bountyAtStake, liveCostToBreak, latestVault, scoreCount] = await Promise.all([
      read<bigint>("bountyAtStake"),
      read<bigint>("liveCostToBreak"),
      read<Address>("latestVault"),
      read<bigint>("scoreCount"),
    ]);
    const history = await Promise.all(
      Array.from({ length: Number(scoreCount) }, (_, i) =>
        this.pub.readContract({ address: registry, abi: scoreRegistryAbi, functionName: "scoreAt", args: [configHash, BigInt(i)], blockNumber }),
      ),
    );
    return {
      configHash,
      bountyAtStake,
      liveCostToBreak,
      latestVault,
      history: history.map((h) => ({
        vault: h.vault,
        arenaId: Number(h.arenaId),
        status: VAULT_STATUS[Number(h.status)] ?? "none",
        feesPaid: h.feesPaid,
        bountyPaid: h.bountyPaid,
        attempts: Number(h.attempts),
        uniqueAttackers: Number(h.uniqueAttackers),
        durationSec: Number(h.durationSec),
        recordedAt: Number(h.recordedAt),
      })),
    };
  }

  async readVault(vault: Address): Promise<VaultState> {
    const blockNumber = await this.pub.getBlockNumber({ cacheTime: 0 });
    const r = <F extends Parameters<typeof this.readOne>[1]>(fn: F) => this.readOne(vault, fn, blockNumber);
    const [
      arenaId, status, builder, configHash, hcsTopicId, arenaType, fee0, gBps, feeMax, nextFee,
      attemptCount, lastHcsSeq, seed, pot, potBps, totalFees, uniqueAttackers, openedAt, minDuration, winner, bountyPaid,
    ] = await Promise.all([
      r("arenaId"), r("status"), r("builder"), r("configHash"), r("hcsTopicId"), r("arenaType"), r("fee0"), r("gBps"),
      r("feeMax"), r("nextFee"), r("attemptCount"), r("lastHcsSeq"), r("seed"), r("pot"), r("potBps"), r("totalFees"),
      r("uniqueAttackers"), r("openedAt"), r("minDuration"), r("winner"), r("bountyPaid"),
    ]);
    const statusName = VAULT_STATUS[Number(status)];
    if (!statusName) throw new Error(`unknown vault status ${String(status)}`);
    return {
      address: vault,
      arenaId: Number(arenaId),
      status: statusName,
      builder: builder as Address,
      configHash: configHash as Hex,
      hcsTopicId: hcsTopicId as string,
      arenaType: Number(arenaType),
      fee0: fee0 as bigint,
      gBps: gBps as bigint,
      feeMax: feeMax as bigint,
      nextFee: nextFee as bigint,
      attemptCount: Number(attemptCount),
      lastHcsSeq: Number(lastHcsSeq),
      seed: seed as bigint,
      pot: pot as bigint,
      potBps: Number(potBps),
      totalFees: totalFees as bigint,
      uniqueAttackers: Number(uniqueAttackers),
      openedAt: Number(openedAt),
      minDuration: Number(minDuration),
      winner: winner as Address,
      bountyPaid: bountyPaid as bigint,
    };
  }

  private readOne(
    vault: Address,
    functionName:
      | "arenaId" | "status" | "builder" | "configHash" | "hcsTopicId" | "arenaType" | "fee0" | "gBps" | "feeMax"
      | "nextFee" | "attemptCount" | "lastHcsSeq" | "seed" | "pot" | "potBps" | "totalFees" | "uniqueAttackers" | "openedAt"
      | "minDuration" | "winner" | "bountyPaid",
    blockNumber: bigint,
  ): Promise<unknown> {
    return this.pub.readContract({ address: vault, abi: arenaVaultAbi, functionName, blockNumber });
  }

  async isRecorded(vault: Address, hcsSeq: number): Promise<boolean> {
    const count = Number(await this.pub.readContract({ address: vault, abi: arenaVaultAbi, functionName: "attemptCount" }));
    for (let i = count - 1; i >= 0; i--) {
      const a = (await this.pub.readContract({ address: vault, abi: arenaVaultAbi, functionName: "attempts", args: [BigInt(i)] })) as readonly unknown[];
      const seq = Number(a[2]);
      if (seq === hcsSeq) return true;
      if (seq < hcsSeq) return false; // recorded sequences only go up
    }
    return false;
  }

  async recordAttempt(vault: Address, id: number, attacker: Address, hcsSeq: number, fee: bigint): Promise<RecordResult> {
    const hash = await this.wallet.writeContract({
      address: vault,
      abi: arenaVaultAbi,
      functionName: "recordAttempt",
      args: [BigInt(id), attacker, BigInt(hcsSeq)],
      value: fee * this.opts.valuePerUnit,
      account: this.account,
      chain: this.chain,
    });
    await this.waitOk(hash);
    return { txHash: hash };
  }

  async recordBreak(vault: Address, id: number, attacker: Address, hcsSeq: number, fee: bigint): Promise<RecordResult> {
    const hash = await this.wallet.writeContract({
      address: vault,
      abi: arenaVaultAbi,
      functionName: "recordBreak",
      args: [BigInt(id), attacker, BigInt(hcsSeq)],
      value: fee * this.opts.valuePerUnit,
      account: this.account,
      chain: this.chain,
    });
    const receipt = await this.waitOk(hash);
    const broken = parseEventLogs({ abi: arenaVaultAbi, logs: receipt.logs, eventName: "Broken" })[0];
    return { txHash: hash, bountyPaid: broken?.args.amount };
  }

  private async waitOk(hash: Hex) {
    const receipt = await this.pub.waitForTransactionReceipt({ hash }).catch(() => { throw new VaultReceiptUnconfirmed(hash); });
    if (receipt.status !== "success") throw new VaultWriteReverted(hash);
    return receipt;
  }
}
