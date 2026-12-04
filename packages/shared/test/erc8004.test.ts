import { describe, expect, it } from "vitest";
import { ensip25Key, erc7930Evm, erc8004RegistryId, registrationFile } from "../src/erc8004.js";

describe("ERC-8004 + ENSIP-25", () => {
  it("encodes ENSIP-25's own example exactly (chain 1)", () => {
    expect(erc7930Evm(1, "0x8004A169FB4a3325136EB29fA0ceB6D2e539a432")).toBe("0x000100000101148004a169fb4a3325136eb29fa0ceb6d2e539a432");
    expect(ensip25Key(1, "0x8004A169FB4a3325136EB29fA0ceB6D2e539a432", 167)).toBe("agent-registration[0x000100000101148004a169fb4a3325136eb29fa0ceb6d2e539a432][167]");
  });
  it("Hedera testnet (296 = 0x0128) takes a two-byte chain reference", () => {
    expect(erc7930Evm(296, "0x8004A818BFB912233c491871b3d84c89A494BD9e")).toBe("0x0001000002012814" + "8004a818bfb912233c491871b3d84c89a494bd9e");
  });
  it("registration file names the ENS name and points back at its registry entry", () => {
    const f = registrationFile({ name: "G", description: "d", webUrl: "u", ensName: "g.vb.eth", active: true, registration: { chainId: 296, registry: "0x8004A818BFB912233c491871b3d84c89A494BD9e", agentId: "190" } });
    expect(f.services).toContainEqual({ name: "ENS", endpoint: "g.vb.eth", version: "v1" });
    expect(f.registrations).toEqual([{ agentId: 190, agentRegistry: erc8004RegistryId(296, "0x8004A818BFB912233c491871b3d84c89A494BD9e") }]);
    expect(f.supportedTrust).toEqual(["crypto-economic"]);
  });
});
