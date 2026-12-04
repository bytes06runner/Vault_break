"use client";

import { hbar } from "@/lib/money";
import { CountUp } from "./fx";

/** HBAR amount that counts up from zero; the last frame is the exact on-chain figure. */
export function HbarCount({ tinybar, className = "" }: { tinybar: string; className?: string }) {
  const exact = hbar(tinybar);
  const target = Number(BigInt(tinybar)) / 1e8;
  return (
    <CountUp
      value={target}
      className={className}
      format={(n) => (n >= target ? exact : n.toLocaleString("en-US", { minimumFractionDigits: 0, maximumFractionDigits: 2 }))}
    />
  );
}

export function IntCount({ value, className = "" }: { value: number; className?: string }) {
  return <CountUp value={value} className={className} format={(n) => Math.round(n).toLocaleString("en-US")} />;
}
