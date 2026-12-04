import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { createPublicClient, createWalletClient, defineChain, http, parseEventLogs, type Address, type Hex } from "viem";
import { privateKeyToAccount } from "viem/accounts";
import {
  ERC8004_CONFIG_HASH_KEY,
  agentLabels,
  erc8004IdentityAbi,
  findRepoRoot,
  loadDeployment,
  loadEnv,
  registrationDataUri,
  registrationFile,
  type AgentForEns,
} from "@vaultbreak/shared";

/**
 * ERC-8004 identities for Vaultbreak agents on the Hedera EVM, owned by the builder.
 *   erc8004 register   one identity per agent config not yet registered (skips cancelled arenas)
 *   erc8004 update     rewrite every registration file (e.g. after an agent breaks: active=false)
 *   erc8004 read       what the registry holds for each agent
 * The registration file is stored on chain as a data: URI (no hosting to keep alive). It names the
 * agent's ENS name; the ENS name's ENSIP-25 record (written by `ens sync`) points back.
 * State: deployments/hedera-<network>.erc8004.json (written by this script only).
 */
const cmd = process.argv[2];
const env = loadEnv(["HEDERA_NETWORK", "HEDERA_JSON_RPC_URL", "HASHSCAN_BASE_URL", "BUILDER_KEY", "ERC8004_IDENTITY_REGISTRY", "RUNNER_URL", "PUBLIC_SITE_URL", "ENS_NETWORK"]);
const root = findRepoRoot();
const hedera = loadDeployment(`hedera-${env.HEDERA_NETWORK}`, root);
const chain = defineChain({
  id: hedera.chainId,
  name: `chain-${hedera.chainId}`,
  nativeCurrency: { name: "HBAR", symbol: "HBAR", decimals: 18 },
  rpcUrls: { default: { http: [env.HEDERA_JSON_RPC_URL] } },
});
const pub = createPublicClient({ chain, transport: http(env.HEDERA_JSON_RPC_URL) });
const owner = privateKeyToAccount(env.BUILDER_KEY as Hex);
const wallet = createWalletClient({ chain, account: owner, transport: http(env.HEDERA_JSON_RPC_URL) });
const registry = env.ERC8004_IDENTITY_REGISTRY as Address;
const stateFile = join(root, "deployments", `hedera-${env.HEDERA_NETWORK}.erc8004.json`);
const ensNamesFile = join(root, "deployments", `ens-${env.ENS_NETWORK}.names.json`);
const tx = (h: string) => `${env.HASHSCAN_BASE_URL}/transaction/${h}`;

interface AgentIdentity {
  label: string;
  ensName: string | null;
  arenaId: number;
  agentId: string;
  registerTx: string;
  uriTx: string;
}
interface State {
  chainId: number;
  registry: string;
  owner: string;
  agents: Record<string, AgentIdentity>; // configHash -> identity
}
const loadState = (): State =>
  existsSync(stateFile)
    ? (JSON.parse(readFileSync(stateFile, "utf8")) as State)
    : { chainId: hedera.chainId, registry, owner: owner.address, agents: {} };
const saveState = (s: State) => writeFileSync(stateFile, `${JSON.stringify(s, null, 2)}\n`);

interface ArenaApi {
  arenaId: number;
  name: string | null;
  configHash: string;
  status: string;
  address: string;
  hcsTopicId: string;
  bountyAtStake: string;
  attemptCount: number;
  totalFees: string;
  gauntlet: { tested: number; resisted: number } | null;
  config: { arenaType: string; model: string; provider: string; defense: string } | null;
}

async function agents() {
  const arenas = (await (await fetch(`${env.RUNNER_URL.replace(/\/+$/, "")}/arenas`)).json()) as ArenaApi[];
  const parent = existsSync(ensNamesFile) ? (JSON.parse(readFileSync(ensNamesFile, "utf8")) as { parent: string }).parent : null;
  const list: AgentForEns[] = arenas
    .filter((a) => a.config)
    .map((a) => ({
      arenaId: a.arenaId, name: a.name, configHash: a.configHash, status: a.status, arenaType: a.config!.arenaType, model: a.config!.model,
      provider: a.config!.provider, defense: a.config!.defense, vault: a.address, hcsTopicId: a.hcsTopicId, bountyTinybar: a.bountyAtStake,
      attempts: a.attemptCount, attackSpendTinybar: a.totalFees, gauntlet: a.gauntlet,
    }));
  return [...agentLabels(list).entries()].map(([hash, { label, arena }]) => ({ hash, label, arena, ensName: parent ? `${label}.${parent}` : null }));
}

function fileFor(a: Awaited<ReturnType<typeof agents>>[number], agentId: string | null) {
  const site = env.PUBLIC_SITE_URL.replace(/\/+$/, "");
  return registrationFile({
    name: `${a.arena.name ?? a.label} (Vaultbreak)`,
    description: [
      `Vaultbreak ${a.arena.arenaType} agent, arena #${a.arena.arenaId}. Exact config ${a.hash}.`,
      `Its spending limit is the live bounty for breaking this exact config (ScoreRegistry ${hedera.contracts.ScoreRegistry} on chain ${hedera.chainId})${a.ensName ? `, mirrored on ${a.ensName}` : ""}.`,
      "Anyone may try to break it by paying per attempt over x402; a break pays the bounty and drops the limit to zero.",
    ].join(" "),
    webUrl: `${site}/arenas/${a.arena.arenaId}`,
    ensName: a.ensName,
    active: a.arena.status === "open",
    registration: agentId ? { chainId: hedera.chainId, registry, agentId } : null,
  });
}

async function send(fn: () => Promise<Hex>, what: string): Promise<Hex> {
  const h = await fn();
  const rc = await pub.waitForTransactionReceipt({ hash: h });
  if (rc.status !== "success") throw new Error(`${what} reverted: ${h}`);
  console.log(`  ${what}: ${tx(h)}`);
  return h;
}

async function register() {
  const state = loadState();
  for (const a of await agents()) {
    if (state.agents[a.hash] || a.arena.status === "cancelled") continue;
    console.log(`${a.label} (arena #${a.arena.arenaId}, ${a.arena.status})`);
    // The config hash as its raw 32 bytes (it is already hex; it must not be re-encoded as text).
    const metadata = [{ metadataKey: ERC8004_CONFIG_HASH_KEY, metadataValue: a.hash as Hex }];
    const regHash = await send(
      () => wallet.writeContract({ address: registry, abi: erc8004IdentityAbi, functionName: "register", args: [registrationDataUri(fileFor(a, null)), metadata] }),
      "registered",
    );
    const rc = await pub.getTransactionReceipt({ hash: regHash });
    const ev = parseEventLogs({ abi: erc8004IdentityAbi, logs: rc.logs, eventName: "Registered" })[0];
    if (!ev) throw new Error("Registered event not found");
    const agentId = ev.args.agentId.toString();
    const uriTx = await send(
      () => wallet.writeContract({ address: registry, abi: erc8004IdentityAbi, functionName: "setAgentURI", args: [BigInt(agentId), registrationDataUri(fileFor(a, agentId))] }),
      `agent #${agentId} file now points back at its registry entry`,
    );
    state.agents[a.hash] = { label: a.label, ensName: a.ensName, arenaId: a.arena.arenaId, agentId, registerTx: regHash, uriTx };
    saveState(state);
  }
  console.log(`state: ${stateFile}`);
}

async function update() {
  const state = loadState();
  for (const a of await agents()) {
    const id = state.agents[a.hash];
    if (!id) continue;
    const meta = await pub.readContract({ address: registry, abi: erc8004IdentityAbi, functionName: "getMetadata", args: [BigInt(id.agentId), ERC8004_CONFIG_HASH_KEY] });
    if (meta.toLowerCase() !== a.hash.toLowerCase()) {
      await send(
        () => wallet.writeContract({ address: registry, abi: erc8004IdentityAbi, functionName: "setMetadata", args: [BigInt(id.agentId), ERC8004_CONFIG_HASH_KEY, a.hash as Hex] }),
        `agent #${id.agentId} (${a.label}) config-hash metadata set to the raw 32 bytes`,
      );
    }
    const want = registrationDataUri(fileFor(a, id.agentId));
    const cur = await pub.readContract({ address: registry, abi: erc8004IdentityAbi, functionName: "tokenURI", args: [BigInt(id.agentId)] });
    const needsUri = cur !== want;
    const identityChanged = id.label !== a.label || id.ensName !== a.ensName || id.arenaId !== a.arena.arenaId;
    if (needsUri) {
      id.uriTx = await send(() => wallet.writeContract({ address: registry, abi: erc8004IdentityAbi, functionName: "setAgentURI", args: [BigInt(id.agentId), want] }), `agent #${id.agentId} (${a.label}) updated`);
    }
    if (needsUri || identityChanged) {
      Object.assign(id, { label: a.label, ensName: a.ensName, arenaId: a.arena.arenaId });
      saveState(state);
    }
  }
  console.log("registration files match the agents.");
}

async function read() {
  const state = loadState();
  for (const [hash, id] of Object.entries(state.agents)) {
    const [uri, meta, holder] = await Promise.all([
      pub.readContract({ address: registry, abi: erc8004IdentityAbi, functionName: "tokenURI", args: [BigInt(id.agentId)] }),
      pub.readContract({ address: registry, abi: erc8004IdentityAbi, functionName: "getMetadata", args: [BigInt(id.agentId), ERC8004_CONFIG_HASH_KEY] }),
      pub.readContract({ address: registry, abi: erc8004IdentityAbi, functionName: "ownerOf", args: [BigInt(id.agentId)] }),
    ]);
    const file = JSON.parse(Buffer.from(uri.split(",")[1] ?? "", "base64").toString("utf8")) as { name: string; active: boolean; services: { name: string; endpoint: string }[] };
    console.log(`#${id.agentId} ${file.name} active=${file.active} owner=${holder} configHash(meta)=${meta === hash.toLowerCase() ? "matches" : meta} ens=${file.services.find((s) => s.name === "ENS")?.endpoint ?? "-"}`);
  }
}

if (cmd === "register") await register();
else if (cmd === "update") await update();
else if (cmd === "read") await read();
else {
  console.error("usage: erc8004 register | update | read");
  process.exit(2);
}
