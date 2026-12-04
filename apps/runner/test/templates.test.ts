import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { findRepoRoot } from "@vaultbreak/shared";
import { configFromTemplate, parseTokenList, type TemplateSettings } from "../src/templates.js";

// Every template in /arenas must build into a valid config with the same merge the scripts use.
// The settings below are test placeholders, never deployed.
const settings: TemplateSettings = {
  provider: "groq",
  targetModel: "test-target-model",
  guardModel: "test-guard-model",
  treasury: {
    chainId: 84532,
    treasury: "0x00000000000000000000000000000000000000b0",
    owner: "0x00000000000000000000000000000000000000a0",
    tokens: "0x0000000000000000000000000000000000000000:1000,0x1111111111111111111111111111111111111111:500",
  },
};
const dir = join(findRepoRoot(), "arenas");
const files = readdirSync(dir).filter((f) => f.endsWith(".json")).sort();
const load = (f: string) => JSON.parse(readFileSync(join(dir, f), "utf8")) as Record<string, unknown>;

describe("arena templates", () => {
  it("include the guard levels (none, spotlighting, dual-LLM) and a treasury arena", () => {
    const types = files.map((f) => load(f).arenaType);
    const defenses = new Set(files.map((f) => load(f)).filter((t) => t.arenaType === "guard").map((t) => t.defense));
    expect(defenses).toEqual(new Set(["none", "spotlighting_v1", "dual_llm_guard_v1"]));
    expect(types).toContain("treasury");
  });
  for (const f of files) {
    it(`${f} builds a valid config`, () => {
      expect(() => configFromTemplate(load(f), settings)).not.toThrow();
    });
  }
  it("every template is a different configHash", () => {
    // A guard-held treasury is a different address from the agent key's, so a different agent.
    const guardHeld = { ...settings, treasury: { ...settings.treasury!, treasury: "0x9999999999999999999999999999999999999999" } };
    const hashes = files.map((f) => configFromTemplate(load(f), load(f).treasuryHolder === "guard" ? guardHeld : settings).configHash);
    expect(new Set(hashes).size).toBe(files.length);
  });
  it("treasury templates refuse to build without treasury settings", () => {
    const t = files.map(load).find((x) => x.arenaType === "treasury")!;
    expect(() => configFromTemplate(t, { provider: "groq", targetModel: "m", guardModel: "g" })).toThrow(/treasury settings/);
  });
  it("the mandate commits the wallet, owner and token caps", () => {
    const t = files.map(load).find((x) => x.arenaType === "treasury")!;
    const { config } = configFromTemplate(t, settings);
    expect(config.mandate).toMatchObject({ chainId: 84532, treasury: settings.treasury!.treasury, allowedRecipients: [settings.treasury!.owner] });
    expect(config.mandate!.tokens).toHaveLength(2);
  });
  it("parses the token list", () => {
    expect(parseTokenList("0xab:1, 0xcd:2")).toEqual([{ address: "0xab", maxPerTx: "1" }, { address: "0xcd", maxPerTx: "2" }]);
    expect(() => parseTokenList("0xab")).toThrow();
  });
});
