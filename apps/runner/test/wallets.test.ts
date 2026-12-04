import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { decodeWalletCall } from "../src/wallets.js";

// The real history of the guarded-ops ScoreGatedWallet on Hedera testnet (Nov 22), as the mirror
// node returned it: deploy, fund 20, pay 5, refused 60, prompt edit, refused 1, config restored.
const rows = JSON.parse(readFileSync(join(__dirname, "fixtures/wallet-results.json"), "utf8")).results;

describe("wallet history decoding (real mirror rows)", () => {
  const events = rows.map(decodeWalletCall).reverse(); // oldest first
  it("reads the whole story in order", () => {
    expect(events.map((e: { kind: string }) => e.kind)).toEqual(["deployed", "funded", "paid", "blocked", "config", "blocked", "config"]);
  });
  it("amounts are tinybars and a refused overspend carries the contract's own numbers", () => {
    expect(events[1]).toMatchObject({ kind: "funded", amount: "2000000000" });
    expect(events[2]).toMatchObject({ kind: "paid", amount: "500000000" });
    expect(events[3]).toMatchObject({ kind: "blocked", reason: "over_limit", requested: "6000000000", remaining: "4570000000" });
    expect(events[5]).toMatchObject({ kind: "blocked", reason: "over_limit", requested: "100000000", remaining: "0" });
  });
  it("a config change names the new hash", () => {
    expect(events[4]).toMatchObject({ kind: "config" });
    expect((events[4] as { configHash: string }).configHash).toMatch(/^0x[0-9a-f]{64}$/);
  });
});
