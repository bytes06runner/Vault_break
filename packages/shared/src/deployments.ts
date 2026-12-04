import { existsSync, readdirSync, readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { z } from "zod";

/**
 * deployments/<network>.json is written only by the deploy script (packages/contracts/script/Deploy.s.sol).
 * Nothing in the apps pastes an address by hand; they all read it through here.
 */
const address = z.string().regex(/^0x[0-9a-fA-F]{40}$/);

export const deploymentSchema = z.object({
  network: z.string().min(1),
  chainId: z.number().int().positive(),
  deployer: address,
  operator: address,
  protocolTreasury: address,
  contracts: z.object({
    ScoreRegistry: address,
    ArenaVaultImplementation: address,
    ArenaFactory: address,
  }),
  blockNumber: z.number().int().nonnegative(),
});
export type Deployment = z.infer<typeof deploymentSchema>;

/** Walks up from `start` to the folder holding pnpm-workspace.yaml. */
export function findRepoRoot(start: string = process.cwd()): string {
  let dir = resolve(start);
  for (;;) {
    if (existsSync(join(dir, "pnpm-workspace.yaml"))) return dir;
    const parent = dirname(dir);
    if (parent === dir) throw new Error("could not find repo root (pnpm-workspace.yaml)");
    dir = parent;
  }
}

export function loadDeployment(network: string, repoRoot: string = findRepoRoot()): Deployment {
  const file = join(repoRoot, "deployments", `${network}.json`);
  if (!existsSync(file)) {
    throw new Error(`No deployment for "${network}" at ${file}. Run the deploy script first.`);
  }
  return deploymentSchema.parse(JSON.parse(readFileSync(file, "utf8")));
}

/** deployments/<network>.wallet-<name>.json, written only by packages/contracts/script/DeployWallet.s.sol. */
export const walletDeploymentSchema = z.object({
  network: z.string().min(1),
  name: z.string().regex(/^[a-z0-9-]+$/),
  chainId: z.number().int().positive(),
  address,
  owner: address,
  agent: address,
  trustedBuilder: address,
  registry: address,
  configHash: z.string().regex(/^0x[0-9a-fA-F]{64}$/),
  capBps: z.number().int().min(0).max(10_000),
  windowSec: z.number().int().positive(),
  maxCapAgeSec: z.number().int().positive().optional(),
  blockNumber: z.number().int().nonnegative(),
});
export type WalletDeployment = z.infer<typeof walletDeploymentSchema>;

/** Every ScoreGatedWallet deployed on this network, sorted by name. */
export function loadWallets(network: string, repoRoot: string = findRepoRoot()): WalletDeployment[] {
  const dir = join(repoRoot, "deployments");
  if (!existsSync(dir)) return [];
  const prefix = `${network}.wallet-`;
  return readdirSync(dir)
    .filter((f) => f.startsWith(prefix) && f.endsWith(".json"))
    .sort()
    .map((f) => walletDeploymentSchema.parse(JSON.parse(readFileSync(join(dir, f), "utf8"))));
}

/** One wallet by name; fails loudly if it was never deployed. */
export function loadWallet(network: string, name: string, repoRoot: string = findRepoRoot()): WalletDeployment {
  const w = loadWallets(network, repoRoot).find((x) => x.name === name);
  if (!w) throw new Error(`No ScoreGatedWallet "${name}" on ${network}. Run: cd packages/contracts && pnpm deploy:wallet`);
  return w;
}

/** deployments/ens-<network>.json, written only by scripts/fetch-ens-deployment.mjs from ENS's own artifacts. */
export const ensDeploymentSchema = z.object({
  network: z.string().min(1),
  chainId: z.number().int().positive(),
  source: z.string().url(),
  contracts: z.object({
    ETHRegistrar: address,
    ETHRegistry: address,
    PermissionedResolverImpl: address,
    VerifiableFactory: address,
    UniversalResolverV2: address,
    TestUSDC: address,
  }),
});
export type EnsDeployment = z.infer<typeof ensDeploymentSchema>;

export function loadEnsDeployment(network: string, repoRoot: string = findRepoRoot()): EnsDeployment {
  const file = join(repoRoot, "deployments", `ens-${network}.json`);
  if (!existsSync(file)) throw new Error(`No ENS deployment for "${network}". Run: node scripts/with-env.mjs node scripts/fetch-ens-deployment.mjs`);
  return ensDeploymentSchema.parse(JSON.parse(readFileSync(file, "utf8")));
}

/** deployments/evm-<chainId>.treasury-guard.json, written only by packages/contracts/script/DeployTreasuryGuard.s.sol. */
export const treasuryGuardSchema = z.object({
  chainId: z.number().int().positive(),
  address,
  owner: address,
  agent: address,
  router: address,
  ethUsd: address,
  capResolver: address,
  capName: z.string().min(1),
  capKey: z.string().min(1),
  allowedOut: z.union([z.array(address), address]).transform((v) => (Array.isArray(v) ? v : [v])),
  minOutBps: z.number().int(),
  windowSec: z.number().int().positive(),
  maxCapAgeSec: z.number().int().positive().optional(),
  policyVersion: z.union([z.literal(1), z.literal(2)]).optional(),
  blockNumber: z.number().int().nonnegative(),
});
export type TreasuryGuardDeployment = z.infer<typeof treasuryGuardSchema>;

/** The treasury guard on a chain, or null if none was deployed there. */
export function loadTreasuryGuard(
  chainId: number,
  repoRoot: string = findRepoRoot(),
  slot: "baseline" | "v2" = "baseline",
): TreasuryGuardDeployment | null {
  const suffix = slot === "v2" ? "-v2" : "";
  const file = join(repoRoot, "deployments", `evm-${chainId}.treasury-guard${suffix}.json`);
  if (slot === "v2" && !existsSync(file)) throw new Error("the selected v2 treasury manifest is missing");
  if (!existsSync(file)) return null;
  const guard = treasuryGuardSchema.parse(JSON.parse(readFileSync(file, "utf8")));
  if (guard.chainId !== chainId || (slot === "v2" && (guard.policyVersion !== 2 || !guard.maxCapAgeSec))) {
    throw new Error("treasury manifest does not match the selected chain and policy");
  }
  return guard;
}

/** deployments/<network>.erc8004.json, written only by the runner's `erc8004` script. */
export const erc8004StateSchema = z.object({
  chainId: z.number().int().positive(),
  registry: address,
  owner: address,
  agents: z.record(
    z.string(),
    z.object({ label: z.string(), ensName: z.string().nullable(), arenaId: z.number().int(), agentId: z.string(), registerTx: z.string(), uriTx: z.string() }),
  ),
});
export type Erc8004State = z.infer<typeof erc8004StateSchema>;

/** ERC-8004 identities of the agents on a network, or null before any were registered. */
export function loadErc8004Identities(network: string, repoRoot: string = findRepoRoot()): Erc8004State | null {
  const file = join(repoRoot, "deployments", `${network}.erc8004.json`);
  if (!existsSync(file)) return null;
  return erc8004StateSchema.parse(JSON.parse(readFileSync(file, "utf8")));
}
