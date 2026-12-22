import { z } from "zod";
import { agentFraming, type AgentClient, type AgentOptions } from "../harnesses/code-scanning/openai";
import { systemPrompt } from "../harnesses/code-scanning/prompts";
import { scanTools, scanToolSet } from "../harnesses/code-scanning/tools";
import type { CustomEndpoint } from "../shared/providers";
import { MAX_COMPLETION_BYTES, readJsonLimited } from "./bounded-json";
import { RateLimitError, throttled, throttleRetryAfterMs, outOfFunds } from "./cli-protocol";

export type Request = (url: string, init: RequestInit) => Promise<Response>;

/**
 * Sends an API key the way an endpoint wants it. Clients always write
 * `Authorization: Bearer <key>`; this moves the key to another header, or
 * drops it for an endpoint without authentication.
 */
export function endpointRequest(auth: Pick<CustomEndpoint, "auth" | "header">, request: Request = fetch): Request {
  if (auth.auth === "bearer") return request;
  return (url, init) => {
    const headers = new Headers(init.headers);
    const value = headers.get("authorization")?.replace(/^Bearer\s+/i, "") ?? "";
    headers.delete("authorization");
    if (auth.auth === "header" && auth.header && value) headers.set(auth.header, value);
    return request(url, { ...init, headers });
  };
}

const tools = scanTools.map(tool => ({ type: "function", function: { name: tool.name, description: tool.description, parameters: tool.parameters, strict: true } }));
const completionSchema = z.object({
  choices: z.array(z.object({
    finish_reason: z.string().nullish(),
    message: z.object({
      content: z.string().nullish(),
      refusal: z.string().nullish(),
      tool_calls: z.array(z.object({ id: z.string(), function: z.object({ name: z.string(), arguments: z.string().nullish() }) }).passthrough()).nullish(),
    }).passthrough(),
  }).passthrough()).min(1),
  usage: z.object({
    prompt_tokens: z.number().nonnegative().nullish(), completion_tokens: z.number().nonnegative().nullish(),
    prompt_tokens_details: z.object({ cached_tokens: z.number().nonnegative().nullish() }).passthrough().nullish(),
  }).passthrough().nullish(),
});
type Message = { role: string; content: string | null; tool_calls?: unknown[]; tool_call_id?: string };

/** JSON from a reply that may wrap it in a code fence or add a sentence around it. */
export function jsonFromText(text: string): unknown {
  const trimmed = text.trim();
  try { return JSON.parse(trimmed); } catch { /* look inside */ }
  const fenced = trimmed.match(/```(?:json)?\s*([\s\S]*?)```/);
  if (fenced) try { return JSON.parse(fenced[1]!); } catch { /* keep looking */ }
  const start = trimmed.indexOf("{"), end = trimmed.lastIndexOf("}");
  if (start !== -1 && end > start) return JSON.parse(trimmed.slice(start, end + 1));
  throw new Error("no JSON");
}

/**
 * A structured view of a failed response for throttle classification: the numeric status, the response headers (so a
 * Retry-After is found), and a bounded, parsed prefix of the body (so an allowlisted reason such as
 * `in_flight_budget_exhausted` is found). The raw body text is never kept or surfaced; only the shared throttle
 * helpers read this, and they look only at numeric codes, Retry-After and allowlisted reason strings.
 */
async function classifyFailure(response: Response): Promise<{ statusCode: number; headers: Record<string, string>; body: unknown }> {
  const headers: Record<string, string> = {};
  for (const [key, value] of response.headers) headers[key] = value;
  let body: unknown;
  try {
    const text = (await response.text()).slice(0, 64 * 1024);
    try { body = JSON.parse(text); } catch { body = undefined; }
  } catch { body = undefined; }
  return { statusCode: response.status, headers, body };
}

/**
 * Scans through any OpenAI-compatible Chat Completions endpoint (Morph, a
 * gateway, vLLM, Ollama...). Structured output is asked for with
 * `response_format`; an endpoint that rejects it gets the schema in the prompt.
 */
export class ChatCompletionsClient implements AgentClient {
  private schemaInPrompt = false;
  constructor(
    private key: string,
    private model: string,
    private base: string,
    private label: string,
    private request: Request = fetch,
  ) {
    if (!model.trim()) throw new Error(`Choose a ${label} model in Settings.`);
  }

  private async post(body: Record<string, unknown>, signal: AbortSignal, beforeRequest?: () => Promise<void>, onEvent?: (message: string) => void): Promise<z.infer<typeof completionSchema>> {
    const wait = async (seconds: number) => {
      signal.throwIfAborted();
      await new Promise<void>((resolve, reject) => {
        const abort = () => { clearTimeout(timer); reject(signal.reason); };
        const timer = setTimeout(() => { signal.removeEventListener("abort", abort); resolve(); }, seconds * 1000);
        signal.addEventListener("abort", abort, { once: true });
      });
    };
    for (let attempt = 0; attempt < 3; attempt++) {
      await beforeRequest?.();
      signal.throwIfAborted();
      let response: Response;
      try {
        response = await this.request(`${this.base.replace(/\/$/, "")}/chat/completions`, {
          method: "POST", headers: { Authorization: `Bearer ${this.key}`, "Content-Type": "application/json" },
          body: JSON.stringify(body), redirect: "error", signal: AbortSignal.any([signal, AbortSignal.timeout(300_000)]),
        });
        if (response.ok) return completionSchema.parse(await readJsonLimited(response, MAX_COMPLETION_BYTES, this.label ?? "The endpoint"));
      } catch (error: any) {
        if (signal.aborted) throw signal.reason;
        const transient = error instanceof TypeError || ["TimeoutError", "AbortError"].includes(error?.name) || ["ECONNRESET", "ETIMEDOUT", "ECONNREFUSED", "EPIPE"].includes(error?.code);
        if (!transient) throw new Error(`${this.label} returned an invalid response; this pass is incomplete.`);
        if (attempt === 2) throw new Error(`${this.label} request failed after 3 attempts (timeout or connection failure). The task can be resumed.`);
        onEvent?.(`Provider request interrupted; retry ${attempt + 2}/3 after ${2 ** attempt}s.`);
        await wait(2 ** attempt); continue;
      }
      if ((response.status === 429 || response.status >= 500) && attempt < 2) {
        const seconds = Math.min(10, Math.max(1, Number(response.headers.get("retry-after")) || 2 ** attempt));
        await response.body?.cancel();
        onEvent?.(`Provider HTTP ${response.status}; retry ${attempt + 2}/3 after ${seconds}s.`);
        await wait(seconds);
        continue;
      }
      // An endpoint without structured output: send the schema in words from now on.
      if ((response.status === 400 || response.status === 422) && "response_format" in body && !this.schemaInPrompt) {
        await response.body?.cancel().catch(() => {});
        this.schemaInPrompt = true;
        const { response_format: format, ...rest } = body;
        const schema = (format as { json_schema: { schema: unknown } }).json_schema.schema;
        const messages = [...(rest.messages as Message[]), { role: "user", content: schemaNote(schema) }];
        return this.post({ ...rest, messages }, signal, beforeRequest, onEvent);
      }
      // Classify the failure from the status, the headers, and an allowlisted reason code in the body — never the body's
      // free text. A provider may report a concurrency/in-flight cap as a 402 or 403 with a throttle reason (OpenRouter's
      // `in_flight_budget_exhausted`); that is retryable, so it becomes a RateLimitError the scanner backs off on, waiting
      // for in-flight work to drain, honoring any Retry-After. Only the numeric status, the Retry-After and the
      // allowlisted reason are read; the body is never echoed, so no source or credential can leak.
      const detail = await classifyFailure(response).catch(() => undefined);
      // Out of funds is the ONLY reason a payment/quota status ends the scan, and only when the provider positively said
      // so (an allowlisted empty-balance reason). It is checked first so a clear, user-fixable message wins.
      if (detail && outOfFunds(detail)) throw new Error(`${this.label} reports the account is out of funds or credits. Add balance with ${this.label}, then resume the scan.`);
      // Any throttle is retryable: a 429, an allowlisted throttle reason (which may ride on a 403), or a 402. The
      // scanner backs off, waits for in-flight work to drain, honors any Retry-After, and keeps going. A bare 402 with
      // no reason is treated as a throttle too — OpenRouter sometimes omits the in-flight reason mid-burst — so a
      // transient concurrency cap is never mistaken for an empty account and never fails the scan. Only a positively
      // reported empty balance (handled just above) ends it. A 403 without a throttle reason stays an auth error below.
      if (detail && (throttled(detail) || response.status === 402)) throw new RateLimitError(throttleRetryAfterMs(detail));
      const hint = response.status === 401 || response.status === 403 ? "Check the API key." : response.status === 404 ? "Check the model ID and endpoint URL." : response.status === 429 ? "Rate limit or quota exceeded." : response.status === 400 ? "Request rejected; check that the model supports tool calling." : "The provider request failed.";
      throw new Error(`${this.label} HTTP ${response.status}. ${hint}`);
    }
    throw new Error(`${this.label} retry limit reached.`);
  }

  async run<T>(options: AgentOptions<T>): Promise<T> {
    const schema = z.toJSONSchema(options.schema);
    const toolSet = options.tools ?? scanToolSet;
    const definitions = options.tools ? options.tools.definitions.map(tool => ({ type: "function", function: { name: tool.name, description: tool.description, parameters: tool.parameters, strict: true } })) : tools;
    const custom = options.system ? agentFraming(options.steps, true, !!options.textResult) : undefined;
    const messages: Message[] = [
      { role: "system", content: options.system ?? systemPrompt },
      { role: "user", content: custom ? `${options.prompt}\n\n${custom.intro}` : `${options.prompt}\n\nCoordinator budget: at most ${options.steps} tool rounds. Focus on your assigned role and source objectives. Return the requested JSON as soon as the review is finished; do not keep exploring unrelated code. If evidence is missing, explicitly mark it unreviewed or uncertain rather than claiming completion.` },
    ];
    for (let step = 0; step <= options.steps; step++) {
      options.signal.throwIfAborted();
      if (step > 0 && (step === Math.floor(options.steps * 0.75) || step === options.steps - 1)) {
        messages.push({ role: "user", content: custom ? custom.checkpoint(options.steps - step) : `Coordinator checkpoint: ${options.steps - step} tool round(s) remain. Complete only decisive evidence checks, then return the requested JSON. Identify unresolved source objectives explicitly; do not expand scope.` });
      }
      options.onEvent(`${options.name} · ${step === options.steps ? "completing" : `step ${step + 1}`}`);
      const finishing = step === options.steps;
      const body: Record<string, unknown> = {
        model: this.model, messages: this.schemaInPrompt && !options.textResult ? [...messages, { role: "user", content: schemaNote(schema) }] : messages,
        tools: definitions, tool_choice: finishing ? "none" : "auto", parallel_tool_calls: false, max_tokens: 10000,
      };
      if (!this.schemaInPrompt && !options.textResult) body.response_format = { type: "json_schema", json_schema: { name: options.name.replace(/[^a-zA-Z0-9_-]/g, "_").slice(0, 64) || "Agent", strict: true, schema } };
      let response = await this.post(body, options.signal, options.beforeRequest, options.onEvent);
      options.onUsage(response.usage?.prompt_tokens ?? 0, response.usage?.completion_tokens ?? 0, response.usage?.prompt_tokens_details?.cached_tokens ?? 0);
      options.signal.throwIfAborted();
      // Reasoning models can spend the whole output allowance thinking. Ask once more with a larger
      // allowance before giving up on the pass.
      if (response.choices[0]?.finish_reason === "length") {
        options.onEvent(`${options.name} · answer was cut off; retrying with a larger output allowance`);
        response = await this.post({ ...body, max_tokens: 32000 }, options.signal, options.beforeRequest, options.onEvent);
        options.onUsage(response.usage?.prompt_tokens ?? 0, response.usage?.completion_tokens ?? 0, response.usage?.prompt_tokens_details?.cached_tokens ?? 0);
        options.signal.throwIfAborted();
      }
      const choice = response.choices[0]!;
      if (choice.finish_reason === "length") throw new Error(`${this.label} stopped before completing this pass; scan results are incomplete.`);
      const message = choice.message;
      const calls = message.tool_calls ?? [];
      messages.push({ role: "assistant", content: message.content ?? null, ...(calls.length ? { tool_calls: calls } : {}) });
      if (calls.length) {
        if (finishing) { options.onFinish?.("tool_limit"); throw new Error("Agent exceeded its tool budget."); }
        if (calls.length > 8) throw new Error("Agent requested too many tools in one step.");
        const ids = new Set<string>();
        for (const call of calls) {
          options.signal.throwIfAborted();
          if (!call.id || ids.has(call.id)) throw new Error(`${this.label} returned an invalid tool call; this pass is incomplete.`);
          ids.add(call.id);
          let result: unknown;
          try {
            const args = toolSet.parse(call.function.name, JSON.parse(call.function.arguments || "{}"));
            result = await options.onTool(call.function.name, args);
          } catch (error) { result = { error: options.tools && error instanceof Error ? error.message : "Invalid tool arguments or unavailable source" }; }
          options.signal.throwIfAborted();
          messages.push({ role: "tool", tool_call_id: call.id, content: JSON.stringify(result ?? null) });
        }
        continue;
      }
      if (message.refusal) throw new Error("The model declined this pass; no complete scan was produced.");
      if (options.textResult) {
        const text = message.content ?? "";
        if (!text.trim()) throw new Error(`${this.label} returned an empty answer.`);
        const result = options.schema.parse(options.textResult(text));
        options.onFinish?.(finishing ? "tool_limit" : "completed");
        return result;
      }
      try {
        const result = options.schema.parse(jsonFromText(message.content ?? ""));
        // A valid answer is a finished review, even on the final no-tools step
        // (as in the OpenAI Responses client). Only asking for more tools then is
        // a tool-limit stop (above).
        options.onFinish?.("completed");
        return result;
      } catch { throw new Error(`${options.name} returned invalid structured output; scan results are incomplete.`); }
    }
    throw new Error("Agent did not finish.");
  }
}

function schemaNote(schema: unknown): string {
  return `Reply with only a JSON object, no prose and no code fences, that matches this JSON schema:\n${JSON.stringify(schema)}`;
}
