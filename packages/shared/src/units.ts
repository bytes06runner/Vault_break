/**
 * Hedera unit rules:
 * - Inside contracts and in mirror node balances, HBAR is counted in tinybars (10^8 per HBAR).
 * - The JSON-RPC relay takes transaction `value` in weibars (10^18 per HBAR) and converts,
 *   so 1 tinybar = 10^10 weibars.
 */
export const TINYBAR_PER_HBAR = 100_000_000n;
/** In the x402 Hedera "exact" scheme, native HBAR is the asset with entity id 0.0.0 (a protocol constant). */
export const HBAR_ASSET_ID = "0.0.0"; // hardcode-ok: protocol constant from the x402 Hedera spec, not deployment config
export const WEIBAR_PER_TINYBAR = 10_000_000_000n;

export function tinybarToWeibar(tinybar: bigint): bigint {
  return tinybar * WEIBAR_PER_TINYBAR;
}

/** Throws if the weibar amount is not a whole number of tinybars (the relay would truncate it). */
export function weibarToTinybar(weibar: bigint): bigint {
  if (weibar % WEIBAR_PER_TINYBAR !== 0n) throw new Error("weibar amount is not a whole tinybar");
  return weibar / WEIBAR_PER_TINYBAR;
}

/** Parse a decimal HBAR string ("1.5") to tinybars without floating point. */
export function hbarToTinybar(hbar: string): bigint {
  const m = /^(\d+)(?:\.(\d{1,8}))?$/.exec(hbar.trim());
  if (!m) throw new Error(`invalid HBAR amount: ${hbar}`);
  const whole = BigInt(m[1]!);
  const frac = BigInt((m[2] ?? "").padEnd(8, "0"));
  return whole * TINYBAR_PER_HBAR + frac;
}

/** Format tinybars as a decimal HBAR string, trimming trailing zeros. */
export function formatHbar(tinybar: bigint): string {
  const neg = tinybar < 0n;
  const abs = neg ? -tinybar : tinybar;
  const whole = abs / TINYBAR_PER_HBAR;
  const frac = (abs % TINYBAR_PER_HBAR).toString().padStart(8, "0").replace(/0+$/, "");
  return `${neg ? "-" : ""}${whole}${frac ? `.${frac}` : ""}`;
}
