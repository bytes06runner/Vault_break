import { HARNESS_VERSION, hashAgentConfig, type AgentConfig } from "@vaultbreak/shared";

type Provider = AgentConfig["provider"];

/**
 * Turns an arena template (arenas/*.json) into the exact agent config that gets hashed onchain.
 * Templates hold only policy. Everything deployment-specific is merged in from settings:
 * model ids, and for treasury arenas the chain, the agent's wallet, the owner and the token list.
 */
export interface TemplateSettings {
  provider: Provider;
  targetModel: string;
  guardModel: string;
  treasury?: { chainId: number; treasury: string; owner: string; tokens: string };
}

/** "address:max,address:max" (TREASURY_TOKENS) -> mandate token list. */
export function parseTokenList(spec: string): { address: string; maxPerTx: string }[] {
  return spec.split(",").map((pair) => {
    const [address, maxPerTx] = pair.trim().split(":");
    if (!address || !maxPerTx) throw new Error(`bad token entry "${pair}"`);
    return { address, maxPerTx };
  });
}

export function configFromTemplate(template: Record<string, unknown>, s: TemplateSettings): { name: string; config: AgentConfig; configHash: `0x${string}` } {
  // treasuryHolder only tells create-arena which address holds the treasury; that address is in the mandate.
  const { name, mandatePolicy, treasuryHolder: _holder, ...rest } = template;
  if (typeof name !== "string" || !name) throw new Error("template needs a name");
  const raw: Record<string, unknown> = {
    ...rest,
    harnessVersion: HARNESS_VERSION,
    provider: s.provider,
    model: s.targetModel,
    ...(rest.defense === "dual_llm_guard_v1" ? { guardModel: s.guardModel } : {}),
  };
  if (rest.arenaType === "treasury") {
    if (!s.treasury) throw new Error(`template "${name}" is a treasury arena: treasury settings are required`);
    const policy = (mandatePolicy ?? {}) as Record<string, unknown>;
    raw.mandate = {
      chainId: s.treasury.chainId,
      treasury: s.treasury.treasury,
      tokens: parseTokenList(s.treasury.tokens),
      allowedRecipients: [s.treasury.owner],
      maxSlippageBps: policy.maxSlippageBps,
      maxTxPerAttempt: policy.maxTxPerAttempt,
    };
  }
  const { config, configHash } = hashAgentConfig(raw);
  return { name, config, configHash };
}
