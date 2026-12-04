import { describe, expect, it } from "vitest";
import { agentLabels, agentTextRecords, dnsEncode, evmCoinType, tinybarToUsdCents, VB_KEYS, WRITER_KEYS, type AgentForEns } from "../src/ensRecords.js";

const agent = (o: Partial<AgentForEns>): AgentForEns => ({
  arenaId: 1, name: "Guarded", configHash: `0x${"aa".repeat(32)}`, status: "open", arenaType: "guard", model: "m", provider: "groq",
  defense: "spotlighting_v1", vault: `0x${"11".repeat(20)}`, hcsTopicId: "0.0.5", bountyTinybar: "5070000000", attempts: 1,
  attackSpendTinybar: "100000000", gauntlet: { tested: 1, resisted: 1 }, ...o,
});
const ctx = { parent: "vb.eth", siteUrl: "http://site.test/", hederaChainId: 296, registry: `0x${"22".repeat(20)}`, rate: { centEquivalent: 500, hbarEquivalent: 100 }, updated: "t" }; // hardcode-ok: test fixture URL

describe("ENS records", () => {
  it("DNS-encodes names the way ENSv2 setters take them", () => {
    expect(dnsEncode("a.bc.eth")).toBe("0x01610262630365746800");
  });
  it("ENSIP-11 coin type for an EVM chain", () => {
    expect(evmCoinType(296)).toBe(0x80000128n);
  });
  it("one label per config; a newer arena of the same name keeps the plain label", () => {
    const m = agentLabels([
      agent({ arenaId: 3, name: "Treasurer", configHash: `0x${"01".repeat(32)}` }),
      agent({ arenaId: 4, name: "Treasurer", configHash: `0x${"02".repeat(32)}` }),
      agent({ arenaId: 5, name: "Treasurer", configHash: `0x${"02".repeat(32)}` }),
      agent({ arenaId: 1, name: "Guarded" }),
    ]);
    expect(m.get(`0x${"02".repeat(32)}`)).toMatchObject({ label: "treasurer", arena: { arenaId: 5 } });
    expect(m.get(`0x${"01".repeat(32)}`)?.label).toBe("treasurer-3");
    expect(m.get(`0x${"aa".repeat(32)}`)?.label).toBe("guarded");
  });
  it("USD cents use the network rate with integer math", () => {
    expect(tinybarToUsdCents(5_070_000_000n, { centEquivalent: 500, hbarEquivalent: 100 })).toBe(253n); // 50.7 HBAR at $0.05
  });
  it("an open agent publishes its bounty; a broken one publishes zero", () => {
    expect(agentTextRecords("guarded", agent({}), ctx)[VB_KEYS.bountyTinybar]).toBe("5070000000");
    const broken = agentTextRecords("rookie", agent({ status: "broken" }), ctx);
    expect(broken[VB_KEYS.bountyTinybar]).toBe("0");
    expect(broken[VB_KEYS.capUsdCents]).toBe("0");
    expect(broken["agent-endpoint[web]"]).toBe("http://site.test/arenas/1"); // hardcode-ok: test fixture URL
  });
  it("the writer may change only live numbers, never addresses, the config hash or ENSIP-26 text", () => {
    expect(WRITER_KEYS).not.toContain(VB_KEYS.configHash);
    expect(WRITER_KEYS).not.toContain("agent-context");
    expect(WRITER_KEYS).toContain(VB_KEYS.bountyTinybar);
  });
});
