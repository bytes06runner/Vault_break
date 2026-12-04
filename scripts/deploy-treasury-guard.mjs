#!/usr/bin/env node
// Deploys the CappedTreasury (the treasury agent's Uniswap guard) on the treasury chain.
//   cd packages/contracts && pnpm deploy:treasury-guard
// Everything comes from .env (through with-env) and the deployments files; contract tests run first.
//   resolver of the agent's ENS name   deployments/ens-<ENS_NETWORK>.names.json
//   agent ENS name                     <TREASURY_GUARD_ENS_LABEL>.<parent>
//   allowed output tokens              the non-native tokens of TREASURY_TOKENS
import { checkTestnet } from "./testnet-deploy.mjs";
import { spawnSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const { values } = parseArgs({ options: { "policy-v2": { type: "boolean" } } });
const policyV2 = values["policy-v2"] ?? false;
const need = [
  "TREASURY_RPC_URL", "TREASURY_CHAIN_ID", "TREASURY_OWNER_ADDRESS", "TREASURY_AGENT_KEY", "TREASURY_TOKENS", "BUILDER_KEY",
  "UNISWAP_UNIVERSAL_ROUTER", "CHAINLINK_ETH_USD_FEED", "TREASURY_GUARD_MAX_PRICE_AGE_SEC", "TREASURY_GUARD_MIN_OUT_BPS",
  "TREASURY_GUARD_WINDOW_SEC", "TREASURY_GUARD_ENS_LABEL", "TREASURY_GUARD_MAX_CAP_AGE_SEC", "ENS_NETWORK",
];
if (policyV2) need.push("TREASURY_GUARD_OPERATOR_CEILING_CENTS", "TREASURY_GUARD_OUTPUT_FEEDS");
const missing = need.filter((k) => !process.env[k]);
if (missing.length) {
  console.error(`deploy-treasury-guard: missing environment variables: ${missing.join(", ")}`);
  process.exit(1);
}
const names = JSON.parse(readFileSync(join(root, "deployments", `ens-${process.env.ENS_NETWORK}.names.json`), "utf8"));
const chainId = checkTestnet(process.env.TREASURY_RPC_URL, "sepolia");
if (chainId !== names.chainId || chainId !== Number(process.env.TREASURY_CHAIN_ID)) {
  throw new Error("deploy-treasury-guard: Sepolia RPC, chain setting and ENS names manifest must agree");
}
const capName = `${process.env.TREASURY_GUARD_ENS_LABEL}.${names.parent}`;
const baseline = join(root, "deployments", `evm-${chainId}.treasury-guard.json`);
if (policyV2 && existsSync(baseline) && JSON.parse(readFileSync(baseline, "utf8")).capName === capName) {
  throw new Error("the v2 candidate must use a distinct ENS name to preserve the live allowance");
}
const dns = Buffer.concat([...capName.split(".").map((l) => Buffer.concat([Buffer.from([Buffer.byteLength(l)]), Buffer.from(l)])), Buffer.from([0])]);
const allowedOut = process.env.TREASURY_TOKENS.split(",")
  .map((t) => t.split(":")[0])
  .filter((a) => !/^0x0{40}$/i.test(a));
if (allowedOut.length === 0) {
  console.error("deploy-treasury-guard: TREASURY_TOKENS lists no output token");
  process.exit(1);
}
const feeds = new Map();
if (policyV2) {
  if (!/^\d+$/.test(process.env.TREASURY_GUARD_OPERATOR_CEILING_CENTS)) throw new Error("operator ceiling must be in whole USD cents");
  for (const item of process.env.TREASURY_GUARD_OUTPUT_FEEDS.split(",")) {
    const match = /^(0x[0-9a-f]{40}):(0x[0-9a-f]{40}):([1-9]\d*)$/i.exec(item);
    if (!match || feeds.has(match[1].toLowerCase())) throw new Error("output feeds must be unique token:feed:maxAgeSeconds tuples");
    feeds.set(match[1].toLowerCase(), { feed: match[2], age: match[3] });
  }
  if (feeds.size !== allowedOut.length || allowedOut.some((token) => !feeds.has(token.toLowerCase()))) {
    throw new Error("every allowed output token needs exactly one token/USD feed");
  }
}
const orderedFeeds = policyV2 ? allowedOut.map((token) => feeds.get(token.toLowerCase())) : [];

const env = {
  ...process.env,
  DEPLOY_CHAIN_ID: String(chainId),
  GUARD_DEPLOYER_KEY: process.env.BUILDER_KEY,
  GUARD_CAP_RESOLVER: names.resolver,
  GUARD_CAP_NAME: capName,
  GUARD_CAP_NAME_DNS: `0x${dns.toString("hex")}`,
  GUARD_ALLOWED_OUT: allowedOut.join(","),
  GUARD_POLICY_V2: String(policyV2),
  GUARD_OUTPUT_USD_FEEDS: orderedFeeds.map(({ feed }) => feed).join(","),
  GUARD_OUTPUT_PRICE_AGES: orderedFeeds.map(({ age }) => age).join(","),
};
const run = (cmd, args) => {
  const r = spawnSync(cmd, args, { cwd: join(root, "packages/contracts"), stdio: "inherit", env });
  if (r.status !== 0) process.exit(r.status ?? 1);
};
run("forge", ["test"]);
// Sepolia charges more for storing new contract code than forge's local simulation assumes (deploys ran out of gas
// at 1.3x, 2x and 6x forge's estimate; the node itself estimated ~11.9M). 8x stays under the per-transaction gas cap.
run("forge", ["script", "script/DeployTreasuryGuard.s.sol", "--rpc-url", process.env.TREASURY_RPC_URL, "--broadcast", "--slow", "--gas-estimate-multiplier", "800"]);
