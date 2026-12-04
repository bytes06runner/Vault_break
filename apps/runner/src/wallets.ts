import { decodeErrorResult, decodeFunctionData, type Address, type Hex, type PublicClient } from "viem";
import { z } from "zod";
import { WEIBAR_PER_TINYBAR, scoreGatedWalletAbi, type WalletDeployment } from "@vaultbreak/shared";

/**
 * ScoreGatedWallets, read live: what the agent may spend now (from the chain) and everything that
 * happened to the wallet (from the mirror node), including spends the contract refused. A refused
 * spend leaves no event, only a reverted call, so history comes from contract results, not logs.
 */
export type WalletEvent =
  | { kind: "deployed"; tx: string; at: string }
  | { kind: "funded"; tx: string; at: string; amount: string }
  | { kind: "paid"; tx: string; at: string; to: string; amount: string }
  | { kind: "blocked"; tx: string; at: string; to: string; amount: string; reason: string; requested?: string; remaining?: string }
  | { kind: "config"; tx: string; at: string; configHash: string }
  | { kind: "admin"; tx: string; at: string; action: string; ok: boolean };

export interface WalletView {
  name: string;
  address: string;
  owner: string;
  agent: string;
  trustedBuilder: string;
  configHash: string;
  /** Config the wallet was deployed for; differs from configHash after a setConfig. */
  deployedConfigHash: string;
  capBps: number;
  windowSec: number;
  windowStart: number;
  spendLimit: string;
  remaining: string;
  spentInWindow: string;
  balance: string;
  history: WalletEvent[];
}

const resultsSchema = z.object({
  results: z.array(
    z.object({
      hash: z.string(),
      timestamp: z.string(),
      amount: z.number().nullable().optional(),
      function_parameters: z.string().nullable().optional(),
      error_message: z.string().nullable().optional(),
      created_contract_ids: z.array(z.string()).nullable().optional(),
    }),
  ),
});

/** Rows of wallet history per read; the panel shows the latest few. */
export const WALLET_HISTORY_ROWS = 25;

export function decodeWalletCall(r: z.infer<typeof resultsSchema>["results"][number]): WalletEvent {
  const base = { tx: r.hash, at: r.timestamp };
  const input = (r.function_parameters ?? "0x") as Hex;
  const reverted = typeof r.error_message === "string" && r.error_message.startsWith("0x") && r.error_message.length > 2;
  if (r.created_contract_ids && r.created_contract_ids.length > 0) return { kind: "deployed", ...base };
  if (input === "0x" || input.length < 10) return reverted ? { kind: "admin", ...base, action: "fund", ok: false } : { kind: "funded", ...base, amount: String(r.amount ?? 0) };
  let call: { functionName: string; args?: readonly unknown[] };
  try {
    call = decodeFunctionData({ abi: scoreGatedWalletAbi, data: input });
  } catch {
    return { kind: "admin", ...base, action: "unknown call", ok: !reverted };
  }
  if (call.functionName === "spend") {
    const [to, amount] = call.args as readonly [Address, bigint];
    if (!reverted) return { kind: "paid", ...base, to, amount: amount.toString() };
    try {
      const err = decodeErrorResult({ abi: scoreGatedWalletAbi, data: r.error_message as Hex });
      if (err.errorName === "OverLimit") {
        const [requested, remaining] = err.args as readonly [bigint, bigint];
        return { kind: "blocked", ...base, to, amount: amount.toString(), reason: "over_limit", requested: requested.toString(), remaining: remaining.toString() };
      }
      return { kind: "blocked", ...base, to, amount: amount.toString(), reason: err.errorName };
    } catch {
      return { kind: "blocked", ...base, to, amount: amount.toString(), reason: "reverted" };
    }
  }
  if (call.functionName === "setConfig" && !reverted) return { kind: "config", ...base, configHash: String((call.args ?? [])[0]) };
  return { kind: "admin", ...base, action: call.functionName, ok: !reverted };
}

export function walletReader(opts: { pub: PublicClient; mirrorUrl: string; wallets: WalletDeployment[]; fetchImpl?: typeof fetch }) {
  const f = opts.fetchImpl ?? fetch;
  const base = opts.mirrorUrl.replace(/\/+$/, "");
  const read = (address: Address, functionName: "spendLimit" | "remaining" | "spentInWindow" | "windowStart" | "configHash" | "capBps" | "window") =>
    opts.pub.readContract({ address, abi: scoreGatedWalletAbi, functionName });

  async function history(address: string): Promise<WalletEvent[]> {
    const res = await f(`${base}/api/v1/contracts/${address}/results?order=desc&limit=${WALLET_HISTORY_ROWS}`, { headers: { accept: "application/json" } });
    if (!res.ok) throw new Error(`mirror node ${res.status} for wallet ${address}`);
    return resultsSchema.parse(await res.json()).results.map(decodeWalletCall);
  }

  async function one(w: WalletDeployment): Promise<WalletView> {
    const a = w.address as Address;
    const [limit, left, spent, start, hash, capBps, win, wei, hist] = await Promise.all([
      read(a, "spendLimit"),
      read(a, "remaining"),
      read(a, "spentInWindow"),
      read(a, "windowStart"),
      read(a, "configHash"),
      read(a, "capBps"),
      read(a, "window"),
      opts.pub.getBalance({ address: a }),
      history(w.address),
    ]);
    return {
      name: w.name,
      address: w.address,
      owner: w.owner,
      agent: w.agent,
      trustedBuilder: w.trustedBuilder,
      configHash: hash as string,
      deployedConfigHash: w.configHash,
      capBps: Number(capBps),
      windowSec: Number(win),
      windowStart: Number(start),
      spendLimit: (limit as bigint).toString(),
      remaining: (left as bigint).toString(),
      spentInWindow: (spent as bigint).toString(),
      balance: (wei / WEIBAR_PER_TINYBAR).toString(),
      history: hist,
    };
  }

  return { list: () => Promise.all(opts.wallets.map(one)), count: opts.wallets.length };
}
