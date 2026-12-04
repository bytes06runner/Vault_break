import { execFileSync } from "node:child_process";
import { join } from "node:path";
import { parseArgs } from "node:util";
import { AccountCreateTransaction, AccountId, Client, Hbar, PrivateKey } from "@hiero-ledger/sdk";
import { findRepoRoot, hbarToTinybar, loadEnv } from "@vaultbreak/shared";

/**
 * Creates the remaining testnet accounts from the operator account, funds them, and writes their
 * keys straight into .env (never printed). Skips any role already set in .env, so it is safe to rerun.
 *   pnpm --filter @vaultbreak/runner create-accounts --builder-hbar 300 --attacker-hbar 100 --treasury-hbar 1
 * Every account creation is a real Hedera testnet transaction paid by the operator.
 */
const { values } = parseArgs({
  options: { "builder-hbar": { type: "string" }, "attacker-hbar": { type: "string" }, "treasury-hbar": { type: "string" } },
});
for (const k of ["builder-hbar", "attacker-hbar", "treasury-hbar"] as const) {
  if (!values[k]) {
    console.error("usage: create-accounts --builder-hbar <HBAR> --attacker-hbar <HBAR> --treasury-hbar <HBAR>");
    process.exit(2);
  }
}

const env = loadEnv(["HEDERA_NETWORK", "HEDERA_OPERATOR_ID", "HEDERA_OPERATOR_KEY", "VAULT_OPERATOR_ADDRESS", "HASHSCAN_BASE_URL"]);
const operatorKey = PrivateKey.fromStringECDSA(env.HEDERA_OPERATOR_KEY);
const derived = `0x${operatorKey.publicKey.toEvmAddress()}`.toLowerCase();
if (derived !== env.VAULT_OPERATOR_ADDRESS.toLowerCase()) {
  throw new Error(`HEDERA_OPERATOR_KEY belongs to ${derived}, not VAULT_OPERATOR_ADDRESS ${env.VAULT_OPERATOR_ADDRESS}. Check the key you pasted.`);
}
const client = Client.forName(env.HEDERA_NETWORK).setOperator(AccountId.fromString(env.HEDERA_OPERATOR_ID), operatorKey);
const envSet = join(findRepoRoot(), "scripts", "env-set.mjs");

async function create(role: string, hbar: string): Promise<{ id: string; evm: string; key: string }> {
  const key = PrivateKey.generateECDSA();
  const tx = await new AccountCreateTransaction()
    .setECDSAKeyWithAlias(key)
    .setInitialBalance(Hbar.fromTinybars(hbarToTinybar(hbar).toString()))
    .setAccountMemo(`vaultbreak ${role}`)
    .execute(client);
  const receipt = await tx.getReceipt(client);
  if (!receipt.accountId) throw new Error(`no account id for ${role}`);
  const id = receipt.accountId.toString();
  console.log(`${role}: ${id}  ${env.HASHSCAN_BASE_URL}/account/${id}  (tx ${tx.transactionId.toString()})`);
  return { id, evm: `0x${key.publicKey.toEvmAddress()}`, key: `0x${key.toStringRaw()}` };
}

const has = (k: string) => Boolean(process.env[k]?.trim());

if (has("PROTOCOL_TREASURY_ADDRESS")) console.log("protocol treasury: already set, skipped");
else {
  const a = await create("protocol treasury", values["treasury-hbar"]!);
  execFileSync("node", [envSet, `PROTOCOL_TREASURY_ADDRESS=${a.evm}`, `PROTOCOL_TREASURY_ACCOUNT_ID=${a.id}`, `PROTOCOL_TREASURY_KEY=${a.key}`], { stdio: "inherit" });
}
if (has("BUILDER_KEY")) console.log("builder: already set, skipped");
else {
  const a = await create("builder", values["builder-hbar"]!);
  execFileSync("node", [envSet, `BUILDER_KEY=${a.key}`, `BUILDER_ACCOUNT_ID=${a.id}`], { stdio: "inherit" });
}
if (has("ATTACKER_KEY")) console.log("attacker: already set, skipped");
else {
  const a = await create("attacker", values["attacker-hbar"]!);
  execFileSync("node", [envSet, `ATTACKER_KEY=${a.key}`, `ATTACKER_ACCOUNT_ID=${a.id}`], { stdio: "inherit" });
}
client.close();
