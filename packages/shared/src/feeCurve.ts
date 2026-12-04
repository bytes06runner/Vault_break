/**
 * Fee curve, mirroring ArenaVault exactly (integer math, same rounding):
 *   next = min(prev * gBps / 10000, feeMax), starting at fee0.
 * All amounts are bigint tinybars.
 */
export const BPS = 10_000n;

export interface FeeCurveParams {
  fee0: bigint;
  gBps: bigint;
  feeMax: bigint;
}

export interface FeeSplitParams {
  potBps: bigint;
  builderBps: bigint;
  protocolBps: bigint;
}

export function validateFeeCurve(p: FeeCurveParams): void {
  if (p.fee0 <= 0n) throw new Error("fee0 must be > 0");
  if (p.gBps < BPS) throw new Error("gBps must be >= 10000 (fees never fall)");
  if (p.feeMax < p.fee0) throw new Error("feeMax must be >= fee0");
}

export function nextFee(prev: bigint, p: FeeCurveParams): bigint {
  const n = (prev * p.gBps) / BPS;
  return n > p.feeMax ? p.feeMax : n;
}

/** Fee the attempt with zero-based index `n` must pay. */
export function feeAt(n: number, p: FeeCurveParams): bigint {
  validateFeeCurve(p);
  let fee = p.fee0;
  for (let i = 0; i < n; i++) {
    const nf = nextFee(fee, p);
    if (nf === fee) break; // capped (or rounding fixed point): stays here forever
    fee = nf;
  }
  return fee;
}

/** Total fees paid by attempts 0..n-1. This is the Cost-to-Break if attempt n-1 breaks it. */
export function cumulativeFees(n: number, p: FeeCurveParams): bigint {
  validateFeeCurve(p);
  let fee = p.fee0;
  let total = 0n;
  for (let i = 0; i < n; i++) {
    total += fee;
    fee = nextFee(fee, p);
  }
  return total;
}

/** Same rounding as the contract: protocol takes the dust. */
export function splitFee(fee: bigint, s: FeeSplitParams): { pot: bigint; builder: bigint; protocol: bigint } {
  if (s.potBps + s.builderBps + s.protocolBps !== BPS) throw new Error("split must sum to 10000 bps");
  const pot = (fee * s.potBps) / BPS;
  const builder = (fee * s.builderBps) / BPS;
  return { pot, builder, protocol: fee - pot - builder };
}
