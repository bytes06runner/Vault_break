import { spawnSync } from "node:child_process";
import { createRequire } from "node:module";

const requireRunner = createRequire(new URL("../apps/runner/package.json", import.meta.url));
const { hederaTestnet, sepolia } = requireRunner("viem/chains");

export function checkTestnet(url, chain) {
  const wanted = { hedera: hederaTestnet, sepolia }[chain];
  const result = spawnSync("cast", ["chain-id", "--rpc-url", url], { encoding: "utf8" });
  if (!wanted || result.status !== 0 || Number(result.stdout?.trim()) !== wanted.id) {
    throw new Error(`deployment requires a reachable ${chain} testnet RPC`);
  }
  return wanted.id;
}
