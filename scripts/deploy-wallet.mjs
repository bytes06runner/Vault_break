#!/usr/bin/env node
// Deploys one ScoreGatedWallet. Run through with-env so the root .env is loaded:
//   cd packages/contracts && pnpm deploy:wallet
// The ScoreRegistry address comes from deployments/hedera-<HEDERA_NETWORK>.json (written by the main
// deploy), never from a literal. Contract tests run first; a failing test stops the deploy.
import { checkTestnet } from "./testnet-deploy.mjs";
import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const contracts = join(root, "packages/contracts");
const need = ["HEDERA_NETWORK", "HEDERA_JSON_RPC_URL", "HEDERA_DEPLOYER_KEY", "BUILDER_KEY", "WALLET_AGENT_KEY", "WALLET_CONFIG_HASH", "WALLET_CAP_BPS", "WALLET_WINDOW_SEC", "WALLET_NAME"];
const missing = need.filter((k) => !process.env[k]);
if (missing.length) {
  console.error(`deploy-wallet: missing environment variables: ${missing.join(", ")}`);
  process.exit(1);
}
if (process.env.HEDERA_NETWORK !== "testnet") throw new Error("deploy-wallet requires Hedera testnet");
const chainId = checkTestnet(process.env.HEDERA_JSON_RPC_URL, "hedera");
const main = JSON.parse(readFileSync(join(root, "deployments", `hedera-${process.env.HEDERA_NETWORK}.json`), "utf8"));
const registry = main.contracts?.ScoreRegistry;
if (!registry || main.chainId !== chainId) {
  console.error("deploy-wallet: no ScoreRegistry in the main deployment file; run the main deploy first");
  process.exit(1);
}

const run = (cmd, args) => {
  const r = spawnSync(cmd, args, { cwd: contracts, stdio: "inherit", env: { ...process.env, SCORE_REGISTRY: registry, DEPLOY_CHAIN_ID: String(chainId) } });
  if (r.status !== 0) process.exit(r.status ?? 1);
};
run("forge", ["test"]);
run("forge", ["script", "script/DeployWallet.s.sol", "--rpc-url", process.env.HEDERA_JSON_RPC_URL, "--broadcast", "--slow"]);
