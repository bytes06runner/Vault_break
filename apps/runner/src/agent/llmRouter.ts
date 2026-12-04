import Anthropic from "@anthropic-ai/sdk";
import type { AgentConfig } from "@vaultbreak/shared";
import type { LlmCall } from "./guardAgent.js";
import { openAiCompatibleLlm } from "./openaiCompat.js";

/**
 * Picks the LLM client for an arena from the provider committed in its config. Only providers whose
 * key is present are available; an arena whose provider is not configured is refunded, never run
 * on a different provider (that would be a different agent than the one the score is bound to).
 */
export type LlmFor = (provider: AgentConfig["provider"]) => LlmCall;
export type { LlmCall };

export function llmRouterFromEnv(env: Record<string, string | undefined> = process.env): { llmFor: LlmFor; available: string[] } {
  const clients = new Map<AgentConfig["provider"], LlmCall>();
  const effort = env.LLM_SEND_REASONING_EFFORT === "true";
  if (env.ANTHROPIC_API_KEY) {
    const client = new Anthropic({ apiKey: env.ANTHROPIC_API_KEY });
    clients.set("anthropic", (p) => client.messages.create(p));
  }
  if (env.GROQ_API_KEY && env.GROQ_API_URL) {
    clients.set("groq", openAiCompatibleLlm({ baseUrl: env.GROQ_API_URL, apiKey: env.GROQ_API_KEY, sendReasoningEffort: effort }));
  }
  if (env.GEMINI_API_KEY && env.GEMINI_API_URL) {
    clients.set("google", openAiCompatibleLlm({ baseUrl: env.GEMINI_API_URL, apiKey: env.GEMINI_API_KEY, sendReasoningEffort: effort }));
  }
  return {
    available: [...clients.keys()],
    llmFor: (provider) => {
      const c = clients.get(provider);
      if (!c) throw new Error(`no API key configured for provider "${provider}"`);
      return c;
    },
  };
}
