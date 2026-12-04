#!/usr/bin/env node
// Deploys the CappedTreasury (the treasury agent's Uniswap guard) on the treasury chain.
//   cd packages/contracts && pnpm deploy:treasury-guard
// Everything comes from .env (through with-env) and the deployments files; contract tests run first.
//   resolver of the agent's ENS name   deployments/ens-<ENS_NETWORK>.names.json
//   agent ENS name                     <TREASURY_GUARD_ENS_LABEL>.<parent>
//   allowed output tokens              the non-native tokens of TREASURY_TOKENS
import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const need = [
  "TREASURY_RPC_URL", "TREASURY_CHAIN_ID", "TREASURY_OWNER_ADDRESS", "TREASURY_AGENT_KEY", "TREASURY_TOKENS", "BUILDER_KEY",
  "UNISWAP_UNIVERSAL_ROUTER", "CHAINLINK_ETH_USD_FEED", "TREASURY_GUARD_MAX_PRICE_AGE_SEC", "TREASURY_GUARD_MIN_OUT_BPS",
  "TREASURY_GUARD_WINDOW_SEC", "TREASURY_GUARD_ENS_LABEL", "TREASURY_GUARD_MAX_CAP_AGE_SEC", "ENS_NETWORK",
];
const missing = need.filter((k) => !process.env[k]);
if (missing.length) {
  console.error(`deploy-treasury-guard: missing environment variables: ${missing.join(", ")}`);
  process.exit(1);
}
const names = JSON.parse(readFileSync(join(root, "deployments", `ens-${process.env.ENS_NETWORK}.names.json`), "utf8"));
const chain = spawnSync("cast", ["chain-id", "--rpc-url", process.env.TREASURY_RPC_URL], { encoding: "utf8" });
const chainId = Number(chain.stdout?.trim());
if (chain.status !== 0 || chainId !== names.chainId || chainId !== Number(process.env.TREASURY_CHAIN_ID) || chainId === 1) {
  console.error("deploy-treasury-guard: expected a treasury testnet matching the ENS names manifest");
  process.exit(1);
}
const capName = `${process.env.TREASURY_GUARD_ENS_LABEL}.${names.parent}`;
const dns = Buffer.concat([...capName.split(".").map((l) => Buffer.concat([Buffer.from([Buffer.byteLength(l)]), Buffer.from(l)])), Buffer.from([0])]);
const allowedOut = process.env.TREASURY_TOKENS.split(",")
  .map((t) => t.split(":")[0])
  .filter((a) => !/^0x0{40}$/i.test(a));
if (allowedOut.length === 0) {
  console.error("deploy-treasury-guard: TREASURY_TOKENS lists no output token");
  process.exit(1);
}

const env = {
  ...process.env,
  GUARD_DEPLOYER_KEY: process.env.BUILDER_KEY,
  GUARD_CAP_RESOLVER: names.resolver,
  GUARD_CAP_NAME: capName,
  GUARD_CAP_NAME_DNS: `0x${dns.toString("hex")}`,
  GUARD_ALLOWED_OUT: allowedOut.join(","),
};
const run = (cmd, args) => {
  const r = spawnSync(cmd, args, { cwd: join(root, "packages/contracts"), stdio: "inherit", env });
  if (r.status !== 0) process.exit(r.status ?? 1);
};
run("forge", ["test"]);
// Sepolia charges more for storing new contract code than forge's local simulation assumes (deploys ran out of gas
// at 1.3x, 2x and 6x forge's estimate; the node itself estimated ~11.9M). 8x stays under the per-transaction gas cap.
run("forge", ["script", "script/DeployTreasuryGuard.s.sol", "--rpc-url", process.env.TREASURY_RPC_URL, "--broadcast", "--slow", "--gas-estimate-multiplier", "800"]);
