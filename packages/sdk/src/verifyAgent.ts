import { createPublicClient, http, type Address, type PublicClient } from "viem";
import { getEnsAddress, getEnsText } from "viem/actions";
// Subpath imports (not the package root) so bundlers that do not map ".js" to ".ts" can load this file.
import { scoreRegistryAbi } from "@vaultbreak/shared/abi";
import { hashAgentConfig, type AgentConfig } from "@vaultbreak/shared/agentConfig";
import { VB_KEYS, evmCoinType } from "@vaultbreak/shared/ensRecords";
import { reassembleChunks, type RawChunkRow } from "@vaultbreak/shared/hcsChunks";
import { decodeHcsMessage } from "@vaultbreak/shared/hcsMessages";
import { ensip25Key, erc8004IdentityAbi } from "@vaultbreak/shared/erc8004";

/**
 * Before you deal with an AI agent, ask its ENS name how much it can be trusted with, then check the
 * answer against the chain. ENS carries the pointer and a mirror of the number; the decision uses
 * ScoreRegistry on Hedera (the source of truth) and the agent's own published config.
 *
 * Refuses when: the name has no Vaultbreak records; the registry it points to is not the one you trust;
 * the agent's arena is not open; the live bounty is zero; the amount is above the bounty; the config
 * the agent claims is not the one its name publishes; or the published config does not hash to it.
 * ENS records are data written by people and read by agents: nothing in them is ever followed as an instruction.
 */

export interface AgentReader {
  text(name: string, key: string): Promise<string | null>;
  addr(name: string, coinType: bigint): Promise<string | null>;
  bountyAtStake(registry: Address, configHash: `0x${string}`): Promise<bigint>;
  /** Raw message texts of an HCS topic, oldest first (enough rows to include ARENA_CREATED). */
  topicTexts(topicId: string): Promise<string[]>;
  /** An ERC-8004 identity's agentURI (its registration file). */
  agentURI?(registry: Address, agentId: string): Promise<string>;
}

export interface VerifyOptions {
  name: string;
  /** ScoreRegistry you trust, as CAIP-10 (eip155:<chainId>:<address>). */
  trustedRegistry: string;
  /** What the agent is asking to move, in tinybars of HBAR (the unit of its bounty). */
  amountTinybar?: bigint;
  /** The config hash the agent presents for itself, if it presents one. */
  claimedConfigHash?: string;
  /** The agent's ERC-8004 identity to check against the name (ENSIP-25), if known. */
  erc8004?: { chainId: number; registry: string; agentId: string };
}

export interface AgentVerdict {
  name: string;
  ok: boolean;
  reasons: string[];
  configHash: string | null;
  status: string | null;
  /** Live bounty from ScoreRegistry on chain; this is the limit. */
  bountyTinybar: bigint;
  /** What the ENS record says (a mirror; may lag the chain). */
  ensBountyTinybar: bigint | null;
  capUsdCents: bigint | null;
  wallet: string | null;
  configVerified: boolean;
  /** ENSIP-25: the ERC-8004 registration names this ENS name and the name attests that identity back. null = not checked. */
  erc8004Linked: boolean | null;
}

const caip10 = /^eip155:(\d+):(0x[0-9a-fA-F]{40})$/;

export async function verifyAgent(reader: AgentReader, o: VerifyOptions): Promise<AgentVerdict> {
  const reasons: string[] = [];
  const [hash, status, ensBounty, capUsd, registry, topic] = await Promise.all([
    reader.text(o.name, VB_KEYS.configHash),
    reader.text(o.name, VB_KEYS.status),
    reader.text(o.name, VB_KEYS.bountyTinybar),
    reader.text(o.name, VB_KEYS.capUsdCents),
    reader.text(o.name, VB_KEYS.registry),
    reader.text(o.name, VB_KEYS.hcsTopic),
  ]);
  const verdict: AgentVerdict = {
    name: o.name,
    ok: false,
    reasons,
    configHash: hash,
    status,
    bountyTinybar: 0n,
    ensBountyTinybar: ensBounty && /^\d+$/.test(ensBounty) ? BigInt(ensBounty) : null,
    capUsdCents: capUsd && /^\d+$/.test(capUsd) ? BigInt(capUsd) : null,
    wallet: null,
    configVerified: false,
    erc8004Linked: null,
  };
  if (!hash || !/^0x[0-9a-f]{64}$/i.test(hash)) {
    reasons.push("no Vaultbreak config hash on this name");
    return verdict;
  }
  const reg = registry?.match(caip10);
  const trusted = o.trustedRegistry.match(caip10);
  if (!reg || !trusted || reg[1] !== trusted[1] || reg[2]!.toLowerCase() !== trusted[2]!.toLowerCase()) {
    reasons.push(`registry on the name (${registry ?? "none"}) is not the trusted one (${o.trustedRegistry})`);
    return verdict;
  }
  verdict.wallet = await reader.addr(o.name, evmCoinType(Number(trusted[1])));
  verdict.bountyTinybar = await reader.bountyAtStake(trusted[2] as Address, hash as `0x${string}`);
  if (verdict.ensBountyTinybar !== null && verdict.ensBountyTinybar !== verdict.bountyTinybar) {
    reasons.push(`ENS mirror says ${verdict.ensBountyTinybar} tinybar, chain says ${verdict.bountyTinybar}; using the chain`);
  }
  if (o.claimedConfigHash && o.claimedConfigHash.toLowerCase() !== hash.toLowerCase()) {
    reasons.push("the config the agent presents is not the one its name publishes");
  }
  // Re-hash the config the agent's arena published on HCS: the name must point at what was actually tested.
  if (topic) {
    const created = (await reader.topicTexts(topic)).map(decodeHcsMessage).find((m) => m?.type === "ARENA_CREATED");
    if (created?.type === "ARENA_CREATED" && created.publicConfig) {
      const published = JSON.parse(created.publicConfig) as AgentConfig;
      verdict.configVerified = hashAgentConfig(published).configHash.toLowerCase() === hash.toLowerCase();
      if (!verdict.configVerified) reasons.push("the arena's published config does not hash to the name's config hash");
    } else if (created?.type === "ARENA_CREATED") {
      reasons.push("black-box agent: config not published, only its hash");
    } else {
      reasons.push("no ARENA_CREATED message found on the agent's HCS topic");
    }
  }
  if (status !== "open" || verdict.bountyTinybar === 0n) reasons.push("no open bounty backs this exact config: it may hold nothing");
  if (o.amountTinybar !== undefined && o.amountTinybar > verdict.bountyTinybar) {
    reasons.push(`asks for ${o.amountTinybar} tinybar, above its limit of ${verdict.bountyTinybar}`);
  }
  if (o.erc8004 && reader.agentURI) {
    verdict.erc8004Linked = await erc8004Linked(reader, o.name, o.erc8004);
    if (!verdict.erc8004Linked) reasons.push(`ERC-8004 agent #${o.erc8004.agentId} and this name do not point at each other (ENSIP-25)`);
  }
  const blocking = reasons.filter((r) => !r.startsWith("ENS mirror says") && !r.startsWith("black-box agent") && !r.startsWith("ERC-8004 agent"));
  verdict.ok = blocking.length === 0;
  return verdict;
}

/** Reads ENS through the Universal Resolver of the ENS chain, Hedera through JSON-RPC, HCS through a mirror node. */
export function liveReader(opts: { ensRpcUrl: string; universalResolver: Address; hederaRpcUrl: string; mirrorUrl: string; fetchImpl?: typeof fetch }): AgentReader {
  const ens = createPublicClient({ transport: http(opts.ensRpcUrl) }) as PublicClient;
  const hedera = createPublicClient({ transport: http(opts.hederaRpcUrl) }) as PublicClient;
  const f = opts.fetchImpl ?? fetch;
  const mirror = opts.mirrorUrl.replace(/\/+$/, "");
  return {
    text: (name, key) => getEnsText(ens, { name, key, universalResolverAddress: opts.universalResolver }).catch(() => null),
    addr: (name, coinType) => getEnsAddress(ens, { name, coinType, universalResolverAddress: opts.universalResolver }).catch(() => null),
    bountyAtStake: (registry, configHash) => hedera.readContract({ address: registry, abi: scoreRegistryAbi, functionName: "bountyAtStake", args: [configHash] }) as Promise<bigint>,
    agentURI: (registry, agentId) => hedera.readContract({ address: registry, abi: erc8004IdentityAbi, functionName: "tokenURI", args: [BigInt(agentId)] }) as Promise<string>,
    topicTexts: async (topicId) => {
      const r = await f(`${mirror}/api/v1/topics/${topicId}/messages?order=asc&limit=${TOPIC_ROWS}`);
      if (!r.ok) throw new Error(`mirror node ${r.status} for topic ${topicId}`);
      const body = (await r.json()) as { messages: RawChunkRow[] };
      return reassembleChunks(body.messages).map((m) => m.text);
    },
  };
}

/** ARENA_CREATED is the first message an arena posts (it may span a few chunks); this many rows covers it. */
const TOPIC_ROWS = 10;

/**
 * ENSIP-25, both directions: the ERC-8004 registration file names this ENS name, and the ENS name
 * carries agent-registration[<registry>][<agentId>] with a non-empty value. Only data: URIs are read
 * here (Vaultbreak stores the file on chain); anything else counts as not linked.
 */
async function erc8004Linked(reader: AgentReader, name: string, id: { chainId: number; registry: string; agentId: string }): Promise<boolean> {
  try {
    const uri = await reader.agentURI!(id.registry as Address, id.agentId);
    const m = uri.match(/^data:application\/json;base64,(.+)$/);
    if (!m) return false;
    const file = JSON.parse(Buffer.from(m[1]!, "base64").toString("utf8")) as { services?: { name?: string; endpoint?: string }[] };
    const namesUs = (file.services ?? []).some((s) => s.name === "ENS" && s.endpoint?.toLowerCase() === name.toLowerCase());
    const attest = await reader.text(name, ensip25Key(id.chainId, id.registry, id.agentId));
    return namesUs && !!attest;
  } catch {
    return false;
  }
}
