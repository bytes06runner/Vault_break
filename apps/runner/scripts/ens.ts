import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import {
  createPublicClient,
  createWalletClient,
  defineChain,
  encodeFunctionData,
  http,
  keccak256,
  parseEventLogs,
  stringToHex,
  toHex,
  zeroAddress,
  type Address,
  type Hex,
  type PublicClient,
} from "viem";
import { sepolia } from "viem/chains";
import { generatePrivateKey, privateKeyToAccount } from "viem/accounts";
import {
  WRITER_KEYS,
  ensETHRegistrarAbi,
  ensTestUSDCAbi,
  ensPermissionedResolverImplAbi,
  ensVerifiableFactoryAbi,
  findRepoRoot,
  loadEnsDeployment,
  loadErc8004Identities,
  loadEnv,
} from "@vaultbreak/shared";
import { applyWrites, pendingWrites } from "../src/ens/sync.js";
import { assertEnsParent } from "../src/ens/parent.js";
import { collectDesired } from "../src/ens/collect.js";

/**
 * ENSv2 names for Vaultbreak agents (ENS chain from .env, contracts from deployments/ens-<network>.json).
 *   ens check    availability, price, balances; sends nothing
 *   ens setup    own resolver (PermissionedResolver via VerifiableFactory), register <parent>.eth with it,
 *                give the writer setter roles for the live-number keys only
 *   ens sync     write every agent's records from the live runner API (only what changed)
 *   ens read     print what each agent name resolves to
 * State of what setup did goes to deployments/ens-<network>.names.json.
 */
const cmd = process.argv[2];
const env = loadEnv(["ENS_NETWORK", "ENS_CHAIN_ID", "ENS_RPC_URL", "ENS_PARENT_LABEL", "ENS_REGISTER_DURATION_SEC", "ENS_WRITER_KEY", "BUILDER_KEY", "RUNNER_URL", "PUBLIC_SITE_URL"]);
const d = loadEnsDeployment(env.ENS_NETWORK);
const hederaNetwork = loadEnv(["HEDERA_NETWORK"]).HEDERA_NETWORK;
if (d.chainId !== Number(env.ENS_CHAIN_ID)) throw new Error("ENS_CHAIN_ID does not match the ENS deployment file");
const chain = defineChain({
  id: d.chainId,
  name: `chain-${d.chainId}`,
  nativeCurrency: { name: "native", symbol: "NATIVE", decimals: 18 },
  rpcUrls: { default: { http: [env.ENS_RPC_URL] } },
});
const pub = createPublicClient({ chain, transport: http(env.ENS_RPC_URL) }) as PublicClient;
if (chain.id !== sepolia.id || await pub.getChainId() !== chain.id) {
  throw new Error("ENS setup requires the configured Sepolia deployment");
}
const owner = privateKeyToAccount(env.BUILDER_KEY as Hex);
const writer = privateKeyToAccount(env.ENS_WRITER_KEY as Hex);
const ownerClient = createWalletClient({ chain, account: owner, transport: http(env.ENS_RPC_URL) });
const writerClient = createWalletClient({ chain, account: writer, transport: http(env.ENS_RPC_URL) });
const label = env.ENS_PARENT_LABEL;
const parent = `${label}.eth`;
const stateFile = join(findRepoRoot(), "deployments", `ens-${env.ENS_NETWORK}.names.json`);

interface NamesState {
  network: string;
  chainId: number;
  parent: string;
  owner: string;
  writer: string;
  resolver: string;
  resolverTx?: string;
  registerTx?: string;
  grantTxs?: string[];
  grantedKeys?: string[];
  updatedAt: string;
}
const loadState = (): NamesState | null => (existsSync(stateFile) ? (JSON.parse(readFileSync(stateFile, "utf8")) as NamesState) : null);
const saveState = (s: NamesState) => writeFileSync(stateFile, `${JSON.stringify({ ...s, updatedAt: new Date().toISOString() }, null, 2)}\n`);

/** Every permission a name owner needs on its own resolver: all record setters and their admin bits. */
const OWNER_ROLES = (() => {
  const bits = [0, 4, 8, 12, 16, 20, 24, 28, 120, 124].map((b) => 1n << BigInt(b));
  return bits.reduce((acc, b) => acc | b | (b << 128n), 0n);
})();

async function wait(hash: Hex, what: string) {
  const rc = await pub.waitForTransactionReceipt({ hash });
  if (rc.status !== "success") throw new Error(`${what} reverted: ${hash}`);
  console.log(`  ${what}: ${hash}`);
  return rc;
}

async function check() {
  const [available, price, ethOwner, ethWriter] = await Promise.all([
    pub.readContract({ address: d.contracts.ETHRegistrar as Address, abi: ensETHRegistrarAbi, functionName: "isAvailable", args: [label] }),
    pub.readContract({ address: d.contracts.ETHRegistrar as Address, abi: ensETHRegistrarAbi, functionName: "getRegisterPrice", args: [label, BigInt(env.ENS_REGISTER_DURATION_SEC), d.contracts.TestUSDC as Address] }),
    pub.getBalance({ address: owner.address }),
    pub.getBalance({ address: writer.address }),
  ]);
  console.log(`${parent} on ${env.ENS_NETWORK}: ${available ? "available" : "taken"}; price (base, premium) in test-USDC units: ${String(price)}`);
  console.log(`owner ${owner.address}: ${Number(ethOwner) / 1e18} native`);
  console.log(`writer ${writer.address}: ${Number(ethWriter) / 1e18} native${writer.address === owner.address ? " (same account as owner)" : ""}`);
  console.log(`state: ${loadState() ? stateFile : "none yet"}`);
}

function matchesEnvironment(state: NamesState): void {
  if (state.parent !== parent || state.network !== env.ENS_NETWORK || state.chainId !== d.chainId
    || state.owner.toLowerCase() !== owner.address.toLowerCase()
    || state.writer.toLowerCase() !== writer.address.toLowerCase()) {
    throw new Error("ENS deployment manifest differs from the configured parent or signers");
  }
}

async function verifyAnchor(state: NamesState) {
  matchesEnvironment(state);
  await assertEnsParent(pub, d.contracts.ETHRegistry as Address, label, { owner: owner.address, resolver: state.resolver as Address });
}

async function setup() {
  let state = loadState();
  if (state) matchesEnvironment(state);
  const available = await pub.readContract({
    address: d.contracts.ETHRegistrar as Address, abi: ensETHRegistrarAbi, functionName: "isAvailable", args: [label],
  });
  if (!available) {
    if (!state) throw new Error("ENS parent is taken. Restore its generated manifest or configure a new label.");
    await verifyAnchor(state);
  }
  // 1. Our own PermissionedResolver (ENSv2 gives each account its own), owner holds every role.
  if (!state?.resolver) {
    const salt = BigInt(keccak256(stringToHex(`vaultbreak:${parent}:${owner.address}`)));
    const init = encodeFunctionData({ abi: ensPermissionedResolverImplAbi, functionName: "initialize", args: [[{ account: owner.address, roleBitmap: OWNER_ROLES }], []] });
    const h = await ownerClient.writeContract({ address: d.contracts.VerifiableFactory as Address, abi: ensVerifiableFactoryAbi, functionName: "deployProxy", args: [d.contracts.PermissionedResolverImpl as Address, salt, init] });
    const rc = await wait(h, "resolver deployed");
    const ev = parseEventLogs({ abi: ensVerifiableFactoryAbi, logs: rc.logs, eventName: "ProxyDeployed" })[0];
    if (!ev) throw new Error("ProxyDeployed event not found");
    state = { network: env.ENS_NETWORK, chainId: d.chainId, parent, owner: owner.address, writer: writer.address, resolver: ev.args.proxyAddress, resolverTx: h, updatedAt: "" };
    saveState(state);
  }
  const resolver = state.resolver as Address;

  // 2. Register <label>.eth (commit, wait, register), paid in the registrar's test token.
  if (available) {
    const duration = BigInt(env.ENS_REGISTER_DURATION_SEC);
    const [base, premium] = (await pub.readContract({ address: d.contracts.ETHRegistrar as Address, abi: ensETHRegistrarAbi, functionName: "getRegisterPrice", args: [label, duration, d.contracts.TestUSDC as Address] })) as readonly [bigint, bigint];
    const total = base + premium;
    await wait(await ownerClient.writeContract({ address: d.contracts.TestUSDC as Address, abi: ensTestUSDCAbi, functionName: "mint", args: [owner.address, total] }), "test token minted for the fee");
    await wait(await ownerClient.writeContract({ address: d.contracts.TestUSDC as Address, abi: ensTestUSDCAbi, functionName: "approve", args: [d.contracts.ETHRegistrar as Address, total] }), "fee approved");
    const secret = generatePrivateKey();
    const zero = toHex(0, { size: 32 });
    const commitment = await pub.readContract({ address: d.contracts.ETHRegistrar as Address, abi: ensETHRegistrarAbi, functionName: "makeCommitment", args: [label, owner.address, secret, zeroAddress, resolver, duration, zero] });
    await wait(await ownerClient.writeContract({ address: d.contracts.ETHRegistrar as Address, abi: ensETHRegistrarAbi, functionName: "commit", args: [commitment as Hex] }), "commitment");
    const minAge = Number(await pub.readContract({ address: d.contracts.ETHRegistrar as Address, abi: ensETHRegistrarAbi, functionName: "MIN_COMMITMENT_AGE" }));
    console.log(`  waiting ${minAge + 15}s (commit-reveal)…`);
    await new Promise((r) => setTimeout(r, (minAge + 15) * 1000));
    const h = await ownerClient.writeContract({ address: d.contracts.ETHRegistrar as Address, abi: ensETHRegistrarAbi, functionName: "register", args: [label, owner.address, secret, zeroAddress, resolver, duration, d.contracts.TestUSDC as Address, zero] });
    await wait(h, `${parent} registered`);
    state = { ...state, registerTx: h };
    saveState(state);
  }

  await verifyAnchor(state);
  // 3. The writer may set only the live-number keys (ENSv2 per-key setter roles).
  if (writer.address.toLowerCase() !== owner.address.toLowerCase()) {
    const grantedKeys = [...(state.grantedKeys ?? [])];
    const grantTxs = [...(state.grantTxs ?? [])];
    for (const key of WRITER_KEYS) {
      if (grantedKeys.includes(key)) continue;
      const setter = encodeFunctionData({ abi: ensPermissionedResolverImplAbi, functionName: "setText", args: ["0x", key, ""] });
      const h = await ownerClient.writeContract({ address: resolver, abi: ensPermissionedResolverImplAbi, functionName: "grantSetterRoles", args: [setter, writer.address] });
      await wait(h, `writer may set ${key}`);
      grantedKeys.push(key);
      grantTxs.push(h);
      state = { ...state, grantTxs, grantedKeys };
      saveState(state);
    }
  }
  console.log(`setup done: ${parent}, resolver ${resolver}. State in ${stateFile}`);
}

async function desired() {
  return collectDesired({ runnerUrl: env.RUNNER_URL, siteUrl: env.PUBLIC_SITE_URL, parent, erc8004: loadErc8004Identities(`hedera-${hederaNetwork}`) });
}

async function sync() {
  const state = loadState();
  if (!state) throw new Error("run `ens setup` first");
  await verifyAnchor(state);
  const want = await desired();
  // "updated" changes every run; only write it when something else changed.
  const writes = (await pendingWrites(pub, state.resolver as Address, want)).filter((w) => w.key !== "vaultbreak.updated");
  if (writes.length === 0) {
    console.log("ENS records already match the chain.");
    return;
  }
  const stamp = want.flatMap((n) => (n.text["vaultbreak.updated"] && writes.some((w) => w.name === n.name) ? [{ name: n.name, kind: "text" as const, key: "vaultbreak.updated", value: n.text["vaultbreak.updated"]!, byWriter: true }] : []));
  const done = await applyWrites({ pub, resolver: state.resolver as Address, owner: ownerClient, writer: writerClient, writes: [...writes, ...stamp] });
  for (const t of done) console.log(`  ${t.count} records by ${t.signer}: ${t.tx}`);
}

async function read() {
  const state = loadState();
  if (!state) throw new Error("run `ens setup` first");
  await verifyAnchor(state);
  const want = await desired();
  for (const n of want) {
    const pending = (await pendingWrites(pub, state.resolver as Address, [n])).filter((p) => p.key !== "vaultbreak.updated");
    console.log(`${n.name}: ${pending.length === 0 ? "in sync" : `${pending.length} records differ (${pending.map((p) => p.key).join(", ")})`}`);
  }
}

if (cmd === "check") await check();
else if (cmd === "setup") await setup();
else if (cmd === "sync") await sync();
else if (cmd === "read") await read();
else {
  console.error("usage: ens check | setup | sync | read");
  process.exit(2);
}
