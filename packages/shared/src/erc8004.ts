import { parseAbi } from "viem";

/**
 * ERC-8004 (Trustless Agents) identity and the ENSIP-25 link to ENS, as Vaultbreak uses them:
 * every agent config gets an ERC-8004 identity whose registration file names its ENS name, and the
 * ENS name holds the ENSIP-25 record pointing back, so the link is verifiable in both directions.
 * The registry's address comes from .env (ERC8004_IDENTITY_REGISTRY); only the calls we make are here.
 */
export const erc8004IdentityAbi = parseAbi([
  "struct MetadataEntry { string metadataKey; bytes metadataValue; }",
  "function register(string agentURI, MetadataEntry[] metadata) returns (uint256 agentId)",
  "function setAgentURI(uint256 agentId, string newURI)",
  "function tokenURI(uint256 tokenId) view returns (string)",
  "function ownerOf(uint256 tokenId) view returns (address)",
  "function getMetadata(uint256 agentId, string metadataKey) view returns (bytes)",
  "function setMetadata(uint256 agentId, string metadataKey, bytes metadataValue)",
  "event Registered(uint256 indexed agentId, string agentURI, address indexed owner)",
]);

/** Metadata key under which the agent's exact config hash is stored on its ERC-8004 identity. */
export const ERC8004_CONFIG_HASH_KEY = "vaultbreak.config-hash";

/** CAIP-10-style registry id used in ERC-8004 registration files: eip155:<chainId>:<address>. */
export const erc8004RegistryId = (chainId: number, registry: string) => `eip155:${chainId}:${registry}`;

/**
 * ERC-7930 interoperable address of an EVM contract, as ENSIP-25 keys use it:
 * version 0x0001, chain type 0x0000 (eip155), chain reference length + big-endian chain id, address length 0x14, address.
 * ENSIP-25's example for chain 1 is 0x0001 0000 01 01 14 <address>.
 */
export function erc7930Evm(chainId: number, address: string): string {
  if (!/^0x[0-9a-fA-F]{40}$/.test(address)) throw new Error(`bad address ${address}`);
  if (!Number.isInteger(chainId) || chainId <= 0) throw new Error(`bad chain id ${chainId}`);
  let ref = chainId.toString(16);
  if (ref.length % 2) ref = `0${ref}`;
  const refLen = (ref.length / 2).toString(16).padStart(2, "0");
  return `0x00010000${refLen}${ref}14${address.slice(2).toLowerCase()}`;
}

/** ENSIP-25 text record key on the agent's ENS name; its value "1" attests the link. */
export const ensip25Key = (chainId: number, registry: string, agentId: string | number | bigint) =>
  `agent-registration[${erc7930Evm(chainId, registry)}][${agentId.toString()}]`;

export interface RegistrationInput {
  name: string;
  description: string;
  webUrl: string;
  ensName: string | null;
  active: boolean;
  /** Known once the identity exists; the file is rewritten to include it (setAgentURI). */
  registration: { chainId: number; registry: string; agentId: string } | null;
}

/** The ERC-8004 registration file (registration-v1 shape). */
export function registrationFile(r: RegistrationInput): Record<string, unknown> {
  const services: { name: string; endpoint: string; version?: string }[] = [{ name: "web", endpoint: r.webUrl }];
  if (r.ensName) services.push({ name: "ENS", endpoint: r.ensName, version: "v1" });
  return {
    type: "https://eips.ethereum.org/EIPS/eip-8004#registration-v1", // hardcode-ok: schema identifier fixed by ERC-8004
    name: r.name,
    description: r.description,
    services,
    // Attacks on the agent are paid per attempt over x402 (the arena endpoint).
    x402Support: true,
    active: r.active,
    registrations: r.registration ? [{ agentId: Number(r.registration.agentId), agentRegistry: erc8004RegistryId(r.registration.chainId, r.registration.registry) }] : [],
    // A live, claimable bounty for breaking this exact config: trust backed by money at stake.
    supportedTrust: ["crypto-economic"],
  };
}

/** The file as a fully on-chain data: URI (ERC-8004 allows data:application/json;base64). */
export const registrationDataUri = (file: Record<string, unknown>) =>
  `data:application/json;base64,${Buffer.from(JSON.stringify(file), "utf8").toString("base64")}`;
