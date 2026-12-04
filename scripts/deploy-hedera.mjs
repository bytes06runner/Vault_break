import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { checkTestnet } from "./testnet-deploy.mjs";

const { HEDERA_NETWORK, HEDERA_JSON_RPC_URL } = process.env;
if (HEDERA_NETWORK !== "testnet" || !HEDERA_JSON_RPC_URL) throw new Error("set HEDERA_NETWORK=testnet and HEDERA_JSON_RPC_URL");
const chainId = checkTestnet(HEDERA_JSON_RPC_URL, "hedera");
const cwd = fileURLToPath(new URL("../packages/contracts", import.meta.url));
const env = { ...process.env, DEPLOY_CHAIN_ID: String(chainId) };
for (const args of [
  ["test"],
  ["script", "script/Deploy.s.sol", "--rpc-url", HEDERA_JSON_RPC_URL, "--broadcast", "--slow"],
]) {
  const result = spawnSync("forge", args, { cwd, env, stdio: "inherit" });
  if (result.status !== 0) process.exit(result.status ?? 1);
}
