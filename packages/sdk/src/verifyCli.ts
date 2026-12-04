import { parseArgs } from "node:util";
import { formatHbar, hbarToTinybar, loadDeployment, loadEnsDeployment, loadEnv, loadErc8004Identities } from "@vaultbreak/shared";
import { liveReader, verifyAgent } from "./verifyAgent.js";

/**
 * A counterparty's check before dealing with an AI agent, from its ENS name alone:
 *   pnpm --filter @vaultbreak/sdk verify-agent --name guarded.vaultbreak.eth --hbar 20 [--config 0x…]
 * The trusted ScoreRegistry is this deployment's own (deployments/hedera-<network>.json), never the
 * one the name claims. Exit code 0 = deal, 1 = refuse.
 */
const { values } = parseArgs({ options: { name: { type: "string" }, hbar: { type: "string" }, config: { type: "string" } } });
if (!values.name) {
  console.error("usage: verify-agent --name <agent>.<parent>.eth [--hbar <amount>] [--config <0x configHash it presents>]");
  process.exit(2);
}
const env = loadEnv(["ENS_NETWORK", "ENS_RPC_URL", "HEDERA_NETWORK", "HEDERA_JSON_RPC_URL", "MIRROR_NODE_URL"]);
const hedera = loadDeployment(`hedera-${env.HEDERA_NETWORK}`);
const ens = loadEnsDeployment(env.ENS_NETWORK);
const reader = liveReader({
  ensRpcUrl: env.ENS_RPC_URL,
  universalResolver: ens.contracts.UniversalResolverV2 as `0x${string}`,
  hederaRpcUrl: env.HEDERA_JSON_RPC_URL,
  mirrorUrl: env.MIRROR_NODE_URL,
});
// The agent's ERC-8004 identity, if Vaultbreak registered one for this name.
const ids = loadErc8004Identities(`hedera-${env.HEDERA_NETWORK}`);
const identity = ids ? Object.values(ids.agents).find((a) => a.ensName?.toLowerCase() === values.name!.toLowerCase()) : undefined;
const v = await verifyAgent(reader, {
  erc8004: ids && identity ? { chainId: ids.chainId, registry: ids.registry, agentId: identity.agentId } : undefined,
  name: values.name,
  trustedRegistry: `eip155:${hedera.chainId}:${hedera.contracts.ScoreRegistry}`,
  amountTinybar: values.hbar ? hbarToTinybar(values.hbar) : undefined,
  claimedConfigHash: values.config,
});
console.log(`${v.name}: ${v.ok ? "DEAL" : "REFUSE"}`);
console.log(`  config ${v.configHash ?? "-"} (${v.configVerified ? "published config re-hashed and matches" : "not verified"}), status ${v.status ?? "-"}`);
console.log(`  limit on chain: ${formatHbar(v.bountyTinybar)} HBAR${v.ensBountyTinybar !== null ? ` (ENS mirror: ${formatHbar(v.ensBountyTinybar)})` : ""}${v.capUsdCents !== null ? `, about $${(Number(v.capUsdCents) / 100).toFixed(2)}` : ""}`);
if (v.wallet) console.log(`  operating wallet: ${v.wallet}`);
if (identity) console.log(`  ERC-8004 agent #${identity.agentId} on chain ${ids!.chainId}: ${v.erc8004Linked ? "linked both ways (ENSIP-25)" : "NOT linked"}`);
for (const r of v.reasons) console.log(`  - ${r}`);
process.exit(v.ok ? 0 : 1);
