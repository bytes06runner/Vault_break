import { PrivateKey } from "@hiero-ledger/sdk";
import { HTTPFacilitatorClient } from "@x402/core/http";
import type { PaymentPayload, PaymentRequirements } from "@x402/core/types";
import { describe, expect, it } from "vitest";
import { HBAR_ASSET_ID, loadEnv } from "@vaultbreak/shared";
import { buildSingleNodeTransfer, transactionToBase64 } from "../src/hederaTransfer.js";

/**
 * Live: the browser's payment transaction, signed the way a WalletConnect wallet signs it (one
 * node body), must pass the real facilitator's /verify. Verify checks signatures and balances but
 * never submits, so no HBAR moves. Runs with `vitest run test/*.live.test.ts` and keys in .env.
 */
const env = loadEnv(["HEDERA_NETWORK", "X402_NETWORK", "X402_FACILITATOR_URL", "ATTACKER_ACCOUNT_ID", "ATTACKER_KEY", "HEDERA_OPERATOR_ID"]);

describe("browser payment transaction (live facilitator verify)", () => {
  it("is frozen for exactly one node", () => {
    const tx = buildSingleNodeTransfer({
      network: env.HEDERA_NETWORK, from: env.ATTACKER_ACCOUNT_ID, payTo: env.HEDERA_OPERATOR_ID, amountTinybar: 1n, feePayer: env.HEDERA_OPERATOR_ID,
    });
    expect(tx.nodeAccountIds).toHaveLength(1);
  });

  it("a single-node transfer signed once passes the facilitator's verification", async () => {
    const supported = (await (await fetch(`${env.X402_FACILITATOR_URL}/supported`)).json()) as {
      kinds: { network: string; scheme: string; extra?: { feePayer?: string } }[];
    };
    const kind = supported.kinds.find((k) => k.network === env.X402_NETWORK && k.scheme === "exact");
    const feePayer = kind?.extra?.feePayer;
    expect(feePayer).toMatch(/^\d+\.\d+\.\d+$/);

    const requirements: PaymentRequirements = {
      scheme: "exact",
      network: env.X402_NETWORK as PaymentRequirements["network"],
      asset: HBAR_ASSET_ID,
      amount: "1000",
      payTo: env.HEDERA_OPERATOR_ID,
      maxTimeoutSeconds: 60,
      extra: { feePayer },
    };
    const tx = buildSingleNodeTransfer({
      network: env.HEDERA_NETWORK, from: env.ATTACKER_ACCOUNT_ID, payTo: requirements.payTo, amountTinybar: 1000n, feePayer: feePayer!,
    });
    const signed = await tx.sign(PrivateKey.fromStringECDSA(env.ATTACKER_KEY)); // one body, as HashPack signs it
    const payload: PaymentPayload = { x402Version: 2, accepted: requirements, payload: { transaction: transactionToBase64(signed.toBytes()) } };

    const result = await new HTTPFacilitatorClient({ url: env.X402_FACILITATOR_URL }).verify(payload, requirements);
    expect(result.invalidReason ?? null).toBeNull();
    expect(result.isValid).toBe(true);
  }, 60_000);
});
