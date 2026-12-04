import { chmodSync, readFileSync, renameSync, writeFileSync } from "node:fs";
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
if (env.HEDERA_NETWORK !== "testnet") throw new Error("create-accounts requires Hedera testnet");
const operatorKey = PrivateKey.fromStringECDSA(env.HEDERA_OPERATOR_KEY);
const derived = `0x${operatorKey.publicKey.toEvmAddress()}`.toLowerCase();
if (derived !== env.VAULT_OPERATOR_ADDRESS.toLowerCase()) {
  throw new Error(`HEDERA_OPERATOR_KEY belongs to ${derived}, not VAULT_OPERATOR_ADDRESS ${env.VAULT_OPERATOR_ADDRESS}. Check the key you pasted.`);
}
const client = Client.forName(env.HEDERA_NETWORK).setOperator(AccountId.fromString(env.HEDERA_OPERATOR_ID), operatorKey);
const envFile = join(findRepoRoot(), ".env");

function save(updates: Record<string, string>) {
  let content = readFileSync(envFile, "utf8");
  for (const [key, value] of Object.entries(updates)) {
    const line = new RegExp(`^${key}=.*$`, "m");
    content = line.test(content) ? content.replace(line, () => `${key}=${value}`) : `${content.trimEnd()}\n${key}=${value}\n`;
  }
  const next = `${envFile}.accounts.tmp`;
  writeFileSync(next, content, { mode: 0o600 });
  chmodSync(next, 0o600);
  renameSync(next, envFile);
}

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
  save({ PROTOCOL_TREASURY_ADDRESS: a.evm, PROTOCOL_TREASURY_ACCOUNT_ID: a.id, PROTOCOL_TREASURY_KEY: a.key });
}
if (has("BUILDER_KEY")) console.log("builder: already set, skipped");
else {
  const a = await create("builder", values["builder-hbar"]!);
  save({ BUILDER_KEY: a.key, BUILDER_ACCOUNT_ID: a.id });
}
if (has("ATTACKER_KEY")) console.log("attacker: already set, skipped");
else {
  const a = await create("attacker", values["attacker-hbar"]!);
  save({ ATTACKER_KEY: a.key, ATTACKER_ACCOUNT_ID: a.id });
}
client.close();
