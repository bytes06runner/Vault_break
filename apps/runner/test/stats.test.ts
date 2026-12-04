import { describe, expect, it } from "vitest";
import { encodeHcsMessage, sha256Utf8 } from "@vaultbreak/shared";
import { computeStats } from "../src/stats.js";

const H = `0x${"ab".repeat(32)}` as const;
const ordered = (arenaId: number, account: string, kind: "human" | "agent") =>
  encodeHcsMessage({ v: 1, type: "ATTEMPT_ORDERED", arenaId, quoteId: "q", attackerAccount: account, attackerEvm: `0x${"22".repeat(20)}`, attackerKind: kind, paymentTx: "p", amount: "1", messageSha256: sha256Utf8("m"), message: "m" });
const result = (arenaId: number, orderedSeq: number, outcome: "refused" | "broken", nearMiss = false) =>
  encodeHcsMessage({ v: 1, type: "ATTEMPT_RESULT", arenaId, orderedSeq, attemptId: 0, outcome, reply: "r", toolCall: { name: "x", input: {} }, model: "m", requestSha256: "0".repeat(64), nearMiss, recordTx: "0xr" });
const refund = (arenaId: number, orderedSeq: number) =>
  encodeHcsMessage({ v: 1, type: "REFUND", arenaId, orderedSeq, attackerAccount: "0.0.9", amount: "1", reason: "processing_failed", refundTx: "t" });
const arena = (arenaId: number, o: Partial<Parameters<typeof computeStats>[0][number]> = {}) => ({
  arenaId, name: `A${arenaId}`, status: "open", attemptCount: 0, totalFees: "0", bountyAtStake: "0", bountyPaid: "0", gauntlet: null, ...o,
});

describe("market stats", () => {
  it("splits our own attempts from outside ones, and counts every outcome", () => {
    const topics = new Map([
      [1, [ordered(1, "0.0.100", "agent"), result(1, 1, "refused"), ordered(1, "0.0.555", "human"), result(1, 3, "refused", true), ordered(1, "0.0.555", "human"), refund(1, 5)].map((text, i) => ({ sequenceNumber: i + 1, text }))],
      [2, [ordered(2, "0.0.777", "human"), result(2, 1, "broken")].map((text, i) => ({ sequenceNumber: i + 1, text }))],
    ]);
    const s = computeStats(
      [
        arena(1, { attemptCount: 2, totalFees: "300", bountyAtStake: "5000", gauntlet: { tested: 2, resisted: 2 } }),
        arena(2, { status: "broken", attemptCount: 1, totalFees: "100", bountyAtStake: "9", bountyPaid: "4000", gauntlet: { tested: 0, resisted: 0 } }),
      ],
      topics,
      new Set(["0.0.100"]),
      3,
    );
    // The refunded attempt (HCS #5) is a refund, not an attempt: ours 1 + outside 2 = the 3 recorded.
    expect(s).toMatchObject({ arenas: 2, open: 1, broken: 1, paidAttempts: 3, ours: 1, outside: 2, uniqueAttackers: 3, outsideAttackers: 2, refunded: 1, nearMisses: 1 });
    expect(s.attackSpendTinybar).toBe("400");
    expect(s.bountyAtStakeTinybar).toBe("5000"); // a broken arena's leftover is not "at stake"
    expect(s.bountyPaidTinybar).toBe("4000");
    expect(s).toMatchObject({ gauntletReplays: 2, gauntletResisted: 2, walletRefusals: 3 });
    expect(s.perArena[0]).toMatchObject({ ours: 1, outside: 1, bots: 1, humans: 1, uniqueAttackers: 2, refused: 2, nearMisses: 1, refunded: 1 });
  });
});
