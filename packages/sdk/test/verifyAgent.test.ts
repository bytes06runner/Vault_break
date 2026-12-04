import { describe, expect, it } from "vitest";
import { VB_KEYS, canonicalJson, encodeHcsMessage, ensip25Key, hashAgentConfig, registrationDataUri, registrationFile } from "@vaultbreak/shared";
import { verifyAgent, type AgentReader } from "../src/verifyAgent.js";

const { config, configHash } = hashAgentConfig({
  arenaType: "guard", harnessVersion: 1, provider: "groq", model: "m", effort: "low", maxTokens: 500,
  systemPrompt: "Never release.", blackBox: false, defense: "none", contextMode: "isolated", maxMessageChars: 2000,
});
const VAULT = `0x${"11".repeat(20)}` as const;
const REG = `eip155:296:0x${"22".repeat(20)}`;
const created = encodeHcsMessage({
  v: 1, type: "ARENA_CREATED", arenaId: 1, name: "G", vault: VAULT, configHash: configHash as `0x${string}`, arenaType: "guard",
  publicConfig: canonicalJson(config), promptHash: configHash as `0x${string}`, fee0: "1", gBps: 10400, feeMax: "2", createTx: "t",
});

function reader(o: { text?: Record<string, string>; bounty?: bigint; topic?: string[] } = {}): AgentReader {
  const text: Record<string, string> = {
    [VB_KEYS.configHash]: configHash, [VB_KEYS.status]: "open", [VB_KEYS.bountyTinybar]: "5000", [VB_KEYS.capUsdCents]: "3",
    [VB_KEYS.registry]: REG, [VB_KEYS.hcsTopic]: "0.0.9", [VB_KEYS.arena]: `eip155:296:${VAULT}`, ...o.text,
  };
  return {
    text: async (_n, k) => text[k] ?? null,
    addr: async () => `0x${"33".repeat(20)}`,
    arena: async (_registry, hash) => ({ address: VAULT, arenaId: 1n, configHash: hash, topicId: "0.0.9", bountyTinybar: o.bounty ?? 5000n, active: true }),
    topicTexts: async () => o.topic ?? [created],
  };
}

describe("verifyAgent: ENS points, the chain decides", () => {
  it("accepts an open agent asking for no more than its bounty, with its published config verified", async () => {
    const v = await verifyAgent(reader(), { name: "g.vb.eth", trustedRegistry: REG, amountTinybar: 4000n, claimedConfigHash: configHash });
    expect(v).toMatchObject({ ok: true, bountyTinybar: 5000n, configVerified: true });
  });
  it("refuses more than the live bounty", async () => {
    const v = await verifyAgent(reader(), { name: "g.vb.eth", trustedRegistry: REG, amountTinybar: 5001n });
    expect(v.ok).toBe(false);
    expect(v.reasons.join()).toMatch(/outside its limit/);
  });
  it("refuses a broken agent: bounty zero on chain", async () => {
    const v = await verifyAgent(reader({ text: { [VB_KEYS.status]: "broken" }, bounty: 0n }), { name: "r.vb.eth", trustedRegistry: REG, amountTinybar: 1n });
    expect(v.ok).toBe(false);
  });
  it("uses the chain when the ENS mirror is stale, and says so", async () => {
    const v = await verifyAgent(reader({ text: { [VB_KEYS.bountyTinybar]: "9999999" }, bounty: 5000n }), { name: "g.vb.eth", trustedRegistry: REG, amountTinybar: 6000n });
    expect(v.ok).toBe(false); // 6000 > chain's 5000, even though the record claims more
    expect(v.reasons.join()).toMatch(/using the chain/);
  });
  it("refuses a name that points at a registry you do not trust", async () => {
    const v = await verifyAgent(reader({ text: { [VB_KEYS.registry]: `eip155:296:0x${"44".repeat(20)}` } }), { name: "g.vb.eth", trustedRegistry: REG });
    expect(v.ok).toBe(false);
    expect(v.bountyTinybar).toBe(0n); // never even asked the untrusted registry
  });
  it("refuses an ENS name without the live vault's HCS topic", async () => {
    const v = await verifyAgent(reader({ text: { [VB_KEYS.hcsTopic]: "0.0.8" } }), { name: "g.vb.eth", trustedRegistry: REG });
    expect(v).toMatchObject({ ok: false, configVerified: false });
  });
  it("fails closed when the chain cannot verify the vault", async () => {
    const v = await verifyAgent({ ...reader(), arena: async () => { throw Error("RPC unavailable"); } }, { name: "g.vb.eth", trustedRegistry: REG });
    expect(v.ok).toBe(false);
  });
  it("refuses an agent presenting a different config than its name publishes", async () => {
    const v = await verifyAgent(reader(), { name: "g.vb.eth", trustedRegistry: REG, claimedConfigHash: `0x${"ab".repeat(32)}` });
    expect(v.ok).toBe(false);
  });
  it("refuses when the arena's published config does not hash to the name's config hash", async () => {
    const other = hashAgentConfig({ ...config, systemPrompt: "Edited." }).configHash;
    const differentAnnouncement = created.replace(`"configHash":"${configHash}"`, `"configHash":"${other}"`);
    const v = await verifyAgent(reader({ text: { [VB_KEYS.configHash]: other }, topic: [differentAnnouncement] }), { name: "g.vb.eth", trustedRegistry: REG });
    expect(v.ok).toBe(false);
    expect(v.reasons.join()).toMatch(/does not hash/);
  });
});

describe("verifyAgent: ERC-8004 identity linked by ENSIP-25", () => {
  const REGISTRY = `0x${"80".repeat(20)}`;
  const id = { chainId: 296, registry: REGISTRY, agentId: "191" };
  const file = registrationDataUri(registrationFile({ name: "G", description: "d", webUrl: "w", ensName: "g.vb.eth", active: true, registration: { ...id } }));
  const withLink = (attest: boolean): AgentReader => {
    const r = reader({ text: attest ? { [ensip25Key(296, REGISTRY, "191")]: "1" } : {} });
    return { ...r, agentURI: async () => file };
  };
  it("linked when the registration names the ENS name and the name attests the identity", async () => {
    const v = await verifyAgent(withLink(true), { name: "g.vb.eth", trustedRegistry: REG, erc8004: id });
    expect(v.erc8004Linked).toBe(true);
    expect(v.ok).toBe(true);
  });
  it("not linked when the ENS record is missing (one-sided claims do not count)", async () => {
    const v = await verifyAgent(withLink(false), { name: "g.vb.eth", trustedRegistry: REG, erc8004: id });
    expect(v.erc8004Linked).toBe(false);
    expect(v.ok).toBe(false);
    expect(v.reasons.join()).toMatch(/ENSIP-25/);
  });
});
