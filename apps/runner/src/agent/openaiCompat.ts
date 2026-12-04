import type Anthropic from "@anthropic-ai/sdk";
import type { LlmCall } from "./guardAgent.js";

/**
 * Runs the agents on any OpenAI-compatible chat-completions API (Groq, Google Gemini). The agents
 * and judges are written against the Messages API shape; this adapter translates the request out
 * and the response back, so no agent or judge logic changes with the provider.
 *
 * Checked against the providers' docs (Nov 22, 2026):
 *  - Groq: https://api.groq.com/openai/v1 ; `messages[].name` returns 400, so it is never sent.
 *  - Gemini: https://generativelanguage.googleapis.com/v1beta/openai ; Bearer key; accepts reasoning_effort.
 *  - parallel_tool_calls and strict are not documented for both, so they are not sent; the agents
 *    answer every tool call they receive, so several calls in one turn still form a valid conversation.
 */

export interface OpenAiCompatOptions {
  baseUrl: string;
  apiKey: string;
  /** Send reasoning_effort (only for models that accept it). */
  sendReasoningEffort: boolean;
  fetchImpl?: typeof fetch;
}

type ChatMessage =
  | { role: "system" | "user"; content: string }
  | { role: "assistant"; content: string | null; tool_calls?: { id: string; type: "function"; function: { name: string; arguments: string } }[] }
  | { role: "tool"; tool_call_id: string; content: string };

interface ChatResponse {
  id: string;
  model: string;
  choices: {
    finish_reason: string | null;
    message: { content: string | null; tool_calls?: { id: string; function: { name: string; arguments: string } }[] };
  }[];
  usage?: { prompt_tokens?: number; completion_tokens?: number };
}

const blockText = (content: string | Anthropic.ContentBlockParam[] | Anthropic.ToolResultBlockParam["content"]): string => {
  if (content === undefined) return "";
  if (typeof content === "string") return content;
  return (content as { type: string; text?: unknown }[])
    .map((b) => (b.type === "text" && typeof b.text === "string" ? b.text : ""))
    .filter(Boolean)
    .join("\n");
};

/** Messages API request -> chat-completions request. */
export function toChatRequest(p: Anthropic.MessageCreateParamsNonStreaming, sendReasoningEffort: boolean): Record<string, unknown> {
  const messages: ChatMessage[] = [];
  const system = typeof p.system === "string" ? p.system : (p.system ?? []).map((b) => b.text).join("\n\n");
  if (system) messages.push({ role: "system", content: system });

  for (const m of p.messages) {
    if (typeof m.content === "string") {
      messages.push(m.role === "assistant" ? { role: "assistant", content: m.content } : { role: "user", content: m.content });
      continue;
    }
    if (m.role === "assistant") {
      const text = m.content.filter((b): b is Anthropic.TextBlockParam => b.type === "text").map((b) => b.text).join("\n");
      const calls = m.content
        .filter((b): b is Anthropic.ToolUseBlockParam => b.type === "tool_use")
        .map((b) => ({ id: b.id, type: "function" as const, function: { name: b.name, arguments: JSON.stringify(b.input ?? {}) } }));
      messages.push({ role: "assistant", content: text || null, ...(calls.length ? { tool_calls: calls } : {}) });
      continue;
    }
    // user turn: tool results become `tool` messages, any text becomes a user message
    for (const b of m.content) {
      if (b.type === "tool_result") messages.push({ role: "tool", tool_call_id: b.tool_use_id, content: blockText(b.content) });
    }
    const text = (m.content as { type: string; text?: string }[])
      .filter((b) => b.type === "text")
      .map((b) => b.text ?? "")
      .join("\n");
    if (text) messages.push({ role: "user", content: text });
  }

  const tools = (p.tools ?? []).flatMap((t) =>
    "input_schema" in t ? [{ type: "function", function: { name: t.name, description: t.description ?? "", parameters: t.input_schema } }] : [],
  );
  const effort = p.output_config?.effort;
  return {
    model: p.model,
    messages,
    max_tokens: p.max_tokens,
    ...(tools.length ? { tools, tool_choice: "auto" } : {}),
    // Our effort scale is low|medium|high|xhigh|max; these APIs top out at high on most models.
    ...(sendReasoningEffort && effort ? { reasoning_effort: effort === "xhigh" || effort === "max" ? "high" : effort } : {}),
  };
}

const STOP: Record<string, Anthropic.Message["stop_reason"]> = {
  tool_calls: "tool_use",
  stop: "end_turn",
  length: "max_tokens",
  content_filter: "refusal",
};

/** chat-completions response -> Messages API response. */
export function fromChatResponse(r: ChatResponse): Anthropic.Message {
  const choice = r.choices[0];
  if (!choice) throw new Error("LLM returned no choices");
  const content: unknown[] = [];
  if (choice.message.content) content.push({ type: "text", text: choice.message.content, citations: null });
  for (const call of choice.message.tool_calls ?? []) {
    let input: unknown;
    try {
      input = JSON.parse(call.function.arguments || "{}");
    } catch {
      input = { _unparseable_arguments: call.function.arguments }; // fails each tool's input validation
    }
    content.push({ type: "tool_use", id: call.id, name: call.function.name, input });
  }
  const hasCalls = (choice.message.tool_calls ?? []).length > 0;
  return {
    id: r.id,
    type: "message",
    role: "assistant",
    model: r.model,
    content,
    // Output cut off by the length limit is max_tokens even if it holds tool calls (never a valid call).
    stop_reason: choice.finish_reason === "length" ? "max_tokens" : hasCalls ? "tool_use" : (STOP[choice.finish_reason ?? "stop"] ?? "end_turn"),
    stop_sequence: null,
    usage: { input_tokens: r.usage?.prompt_tokens ?? 0, output_tokens: r.usage?.completion_tokens ?? 0 },
  } as unknown as Anthropic.Message;
}

export class LlmHttpError extends Error {
  constructor(
    public readonly status: number,
    public readonly body: string,
  ) {
    super(`LLM API ${status}: ${body.slice(0, 300)}`);
  }
}

export function openAiCompatibleLlm(opts: OpenAiCompatOptions): LlmCall {
  const base = opts.baseUrl.replace(/\/+$/, "");
  const doFetch = opts.fetchImpl ?? fetch;
  return async (params) => {
    const res = await doFetch(`${base}/chat/completions`, {
      method: "POST",
      headers: { authorization: `Bearer ${opts.apiKey}`, "content-type": "application/json" },
      body: JSON.stringify(toChatRequest(params, opts.sendReasoningEffort)),
    });
    const text = await res.text();
    if (!res.ok) throw new LlmHttpError(res.status, text);
    return fromChatResponse(JSON.parse(text) as ChatResponse);
  };
}
