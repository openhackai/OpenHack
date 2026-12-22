import { z } from "zod";
import { scanToolSet, type ToolCall, type ToolSet } from "../harnesses/code-scanning/tools";

export interface Envelope<T> { toolCalls: ToolCall[]; result: T | null }
/** Each CLI must constrain the real task result, not an opaque JSON-encoded string. */
export function createEnvelopeSchema<T>(taskSchema: z.ZodType<T>, toolSet: ToolSet = scanToolSet) {
  const response = z.discriminatedUnion("kind", [
    z.object({kind: z.literal("tools"), toolCalls: z.array(toolSet.callSchema).min(1).max(8)}).strict(),
    z.object({kind: z.literal("result"), result: taskSchema}).strict(),
  ]);
  return z.object({response}).strict();
}
export function parseToolArguments(call: ToolCall, toolSet: ToolSet = scanToolSet): Record<string, unknown> {
  return toolSet.parse(call.name, call.args);
}
type JsonRecord = Record<string, unknown>;
function record(value: unknown): JsonRecord | undefined { return value !== null && typeof value === "object" && !Array.isArray(value) ? value as JsonRecord : undefined; }
function parsed(line: string): JsonRecord | undefined {
  if (!line.trim()) return undefined;
  try { const item = record(JSON.parse(line)); if (!item) throw new Error(); return item; }
  catch { throw new Error("Subscription CLI returned an invalid JSON event."); }
}

/**
 * A provider throttle (HTTP 429, or a 402 in-flight/credit budget cap) reported inside a CLI event. Its fixed message
 * carries the token the scanner's rate-limit matcher looks for, so the scan backs off concurrency and retries the task
 * instead of failing it. The provider's own error text is never read into the message: it can quote source or secrets.
 */
export class RateLimitError extends Error {
  /** The provider's requested wait in ms (from a Retry-After header or field), if it gave one. The scanner honors it. */
  readonly retryAfterMs?: number;
  constructor(retryAfterMs?: number) { super("Provider rate limit or in-flight budget exceeded; the scan will retry with less at once."); this.name = "RateLimitError"; this.retryAfterMs = retryAfterMs; }
}
/** Reasons a provider gives for a soft throttle that clears on its own; matched only as exact structured values, never echoed. */
const throttleReasons = new Set(["in_flight_budget_exhausted", "rate_limited", "rate_limit_exceeded", "insufficient_quota", "quota_exceeded", "overloaded_error", "concurrency_limit", "capacity"]);
/**
 * Reasons that mean the account genuinely has no money — a hard stop only the user can fix by adding funds, never a
 * throttle to wait out. Matched only as exact structured reason values, never from free text. Kept deliberately narrow:
 * an ambiguous 402 (no reason) is treated as a throttle and retried, so a scan is never failed for "out of funds" unless
 * the provider positively said so.
 */
const outOfFundsReasons = new Set(["insufficient_credits", "insufficient_balance", "balance_exhausted", "no_credits", "payment_required", "account_balance_insufficient"]);
/**
 * A 429 status, or an allowlisted throttle reason, anywhere in the event tree. A bare 402 is NOT enough on its own.
 * A provider may nest the real status and reason inside a JSON string (OpenRouter puts them in a `responseBody`
 * string), so a string that parses to an object is recursed into. Only numeric status codes and allowlisted reason
 * values are ever read; no free-text provider message is inspected, so nothing from the provider reaches the scan.
 */
function hasThrottleSignal(value: unknown, depth = 0): boolean {
  if (depth > 8) return false;
  if (typeof value === "string") {
    if (value.length > 64 * 1024 || !/[{[]/.test(value)) return false;
    let nested: unknown;
    try { nested = JSON.parse(value); } catch { return false; }
    return typeof nested === "object" && nested !== null && hasThrottleSignal(nested, depth + 1);
  }
  const node = record(value);
  if (!node) return false;
  const status = Number(node.statusCode ?? node.status_code ?? node.status ?? node.code);
  if (status === 429) return true;
  if ([node.reason, node.type, node.limit_source].some(field => typeof field === "string" && throttleReasons.has(field))) return true;
  return Object.values(node).some(child => hasThrottleSignal(child, depth + 1));
}
/**
 * The provider's requested wait, in ms, from a Retry-After header or field anywhere in the event tree (nested JSON
 * strings included). Only a plain number of seconds, or an HTTP-date, is read — never any free-text message. Capped at
 * 10 minutes so a bad value cannot stall a scan; undefined when the provider gave none, and the scanner uses its default.
 */
function retryAfterMs(value: unknown, depth = 0): number | undefined {
  if (depth > 8) return undefined;
  if (typeof value === "string") {
    if (value.length > 64 * 1024 || !/[{[]/.test(value)) return undefined;
    try { return retryAfterMs(JSON.parse(value), depth + 1); } catch { return undefined; }
  }
  const node = record(value);
  if (!node) return undefined;
  for (const [key, raw] of Object.entries(node)) {
    if (/^retry[-_]?after$/i.test(key)) {
      const seconds = typeof raw === "number" ? raw : typeof raw === "string" ? (/^\d+$/.test(raw.trim()) ? Number(raw) : (Date.parse(raw) - Date.now()) / 1000) : NaN;
      if (Number.isFinite(seconds) && seconds > 0) return Math.min(seconds, 600) * 1000;
    }
  }
  for (const child of Object.values(node)) { const found = retryAfterMs(child, depth + 1); if (found !== undefined) return found; }
  return undefined;
}
/**
 * True when a CLI error event describes a retryable provider throttle: a 429, or an allowlisted throttle reason such as
 * an in-flight/credit budget cap (which some providers report as a 402). Reads only known numeric status codes and an
 * allowlist of reason codes; no free-text provider message is inspected, so nothing from the provider reaches the scan.
 * A plain 402 with no throttle reason is treated as genuinely out of funds, not a throttle, and is left to fail.
 */
export function throttled(value: unknown): boolean {
  return hasThrottleSignal(value);
}
/** True only when a provider positively reports an empty balance / no credits (an allowlisted reason), anywhere in the tree. */
function hasOutOfFundsSignal(value: unknown, depth = 0): boolean {
  if (depth > 8) return false;
  if (typeof value === "string") {
    if (value.length > 64 * 1024 || !/[{[]/.test(value)) return false;
    let nested: unknown;
    try { nested = JSON.parse(value); } catch { return false; }
    return typeof nested === "object" && nested !== null && hasOutOfFundsSignal(nested, depth + 1);
  }
  const node = record(value);
  if (!node) return false;
  if ([node.reason, node.type, node.code, node.error_type].some(field => typeof field === "string" && outOfFundsReasons.has(field))) return true;
  return Object.values(node).some(child => hasOutOfFundsSignal(child, depth + 1));
}
/** True only when the provider positively said the account is out of funds; a bare 402 without such a reason is NOT out of funds. */
export function outOfFunds(value: unknown): boolean {
  return hasOutOfFundsSignal(value);
}
/** The provider-requested wait, in ms, from a Retry-After anywhere in the value (nested JSON strings too); else undefined. */
export function throttleRetryAfterMs(value: unknown): number | undefined {
  return retryAfterMs(value);
}
/** Fail closed on reported native actions; StructuredOutput only serializes the schema result. */
export function inspectEvent(provider: "codex" | "claude" | "opencode", line: string): void {
  const event = parsed(line); if (!event) return;
  if (provider === "opencode") {
    // Every opencode tool is denied, so a tool part means isolation failed. Error text can carry provider detail; never echo it.
    const kind = String(record(event.part)?.type ?? "");
    if (String(event.type).includes("tool") || (kind && !["step-start", "text", "reasoning", "step-finish"].includes(kind))) throw new Error("OpenCode attempted a native tool action. The scan was stopped.");
    if (event.type === "error") {
      if (throttled(event)) throw new RateLimitError(retryAfterMs(event));
      throw new Error("OpenCode could not complete this request. Check its login and model availability.");
    }
    if (!["step_start", "text", "reasoning", "step_finish"].includes(String(event.type))) throw new Error("OpenCode emitted an unsupported event; the scan was stopped.");
  } else if (provider === "codex") {
    if (!["thread.started", "turn.started", "item.started", "item.updated", "item.completed", "turn.completed", "turn.failed", "error"].includes(String(event.type))) throw new Error("Codex emitted an unsupported event; the scan was stopped.");
    if (typeof event.type === "string" && event.type.startsWith("item.")) {
      const item = record(event.item);
      // Error items can be nonfatal startup notices (for example disabled Code Mode).
      // They execute no tool; turn.failed and missing final results still fail closed.
      if (!item || !["agent_message", "reasoning", "error"].includes(String(item.type))) throw new Error("Codex attempted a native tool action. The scan was stopped.");
    }
    if (["turn.failed", "error"].includes(String(event.type))) {
      if (throttled(event)) throw new RateLimitError(retryAfterMs(event));
      throw new Error("Codex could not complete this request. Check subscription access and model availability.");
    }
  } else {
    if (!["system", "assistant", "user", "result", "rate_limit_event"].includes(String(event.type))) throw new Error("Claude Code emitted an unsupported event; the scan was stopped.");
    if (event.type === "system" && typeof event.subtype === "string" && event.subtype.includes("hook")) throw new Error("Claude Code ran a hook despite scanner restrictions.");
    if (event.type === "system" && event.subtype === "init") {
      if (Array.isArray(event.tools) && event.tools.some(tool => tool !== "StructuredOutput")) throw new Error("Claude Code exposed native tools despite scanner restrictions.");
      if (Array.isArray(event.mcp_servers) && event.mcp_servers.length) throw new Error("Claude Code connected external tools despite scanner restrictions.");
    }
    const message = record(event.message);
    if (Array.isArray(message?.content)) for (const value of message.content) {
      const content = record(value);
      if (content?.type === "tool_use" && content.name !== "StructuredOutput") throw new Error("Claude Code attempted a native tool action. The scan was stopped.");
    }
    if (event.type === "result" && (event.is_error === true || event.subtype !== "success")) {
      if (throttled(event)) throw new RateLimitError(retryAfterMs(event));
      throw new Error("Claude Code could not complete this request. Check subscription access and model availability.");
    }
  }
}
/** Raised only after an isolated Claude invocation requests our exact typed source operations. */
class ClaudeProtocolInterruption extends Error {
  private valid = true;
  get recoverable(): boolean { return this.valid; }
  invalidate(): void { this.valid = false; }
}
export class ClaudeSourceRequest extends ClaudeProtocolInterruption {
  constructor(readonly calls: ToolCall[]) {
    super("Claude requested scanner operations through the wrong transport.");
    this.name = "ClaudeSourceRequest";
  }
}

/** Contains only schema-owned diagnostics; the invalid arguments are not retained. */
export class ClaudeSourceCorrection extends ClaudeProtocolInterruption {
  constructor(readonly diagnostics: string) {
    super(`Claude Code requested invalid arguments for a known source operation. ${diagnostics}`);
    this.name = "ClaudeSourceCorrection";
  }
}

function sourceIssues(name: string, index: number, issues: readonly z.core.$ZodIssue[], toolSet: ToolSet): string {
  const fields = new Set(Object.keys(toolSet.argumentSchema(name)?.shape ?? {}));
  return issues.slice(0, 5).map(issue => {
    const path = issue.path.slice(0, 4).map(part => typeof part === "string" && fields.has(part) ? part : "<field>").join(".");
    return `toolCalls[${index}].${name}.args${path ? `.${path}` : ""}: ${issue.code}`;
  }).join("; ");
}

/**
 * The CLI advertises only StructuredOutput, so these scanner names cannot execute
 * there. Stop the process first; the adapter may then replay them through its own
 * read-only snapshot callbacks. The default event validator remains strict.
 */
export function createClaudeProtocolMonitor(toolSet: ToolSet = scanToolSet): (line: string) => void {
  let isolated = false;
  let pending: ClaudeSourceRequest | ClaudeSourceCorrection | undefined;
  const observe = (line: string): void => {
    const event = parsed(line);
    if (!event) return;
    if (pending) {
      inspectEvent("claude", line);
      const message = record(event.message);
      if (event.type === "result" || (Array.isArray(message?.content) && message.content.some(value => record(value)?.type === "tool_use"))) throw new Error("Claude Code emitted conflicting tool events after a source request.");
      return;
    }
    if (event.type === "system" && event.subtype === "init") {
      inspectEvent("claude", line);
      if (!Array.isArray(event.tools) || event.tools.length !== 1 || event.tools[0] !== "StructuredOutput" || !Array.isArray(event.mcp_servers) || event.mcp_servers.length !== 0) throw new Error("Claude Code did not confirm the required isolated tool configuration.");
      isolated = true;
      return;
    }
    if ((event.type === "assistant" || event.type === "result") && !isolated) throw new Error("Claude Code did not confirm the required isolated tool configuration.");
    if (event.type === "assistant") {
      const message = record(event.message);
      const calls = Array.isArray(message?.content) ? message.content.map(record).filter(item => item?.type === "tool_use") : [];
      if (calls.some(call => call?.name !== "StructuredOutput")) {
        // Validate the entire message before offering any recovery. Never split a
        // mixed native/source batch or accept source arguments by coercion.
        if (calls.some(call => call?.name === "StructuredOutput") || calls.length > 8) throw new Error("Claude Code attempted a mixed or oversized native tool batch. The scan was stopped.");
        const ids = new Set<string>();
        for (const call of calls) {
          if (typeof call?.id !== "string" || !call.id || ids.has(call.id)) throw new Error("Claude Code emitted an invalid source request identifier.");
          ids.add(call.id);
        }
        if (calls.some(call => typeof call?.name !== "string" || !toolSet.argumentSchema(call.name))) throw new Error("Claude Code attempted an unknown native tool. The scan was stopped.");
        const diagnostics: string[] = [];
        for (const [index, call] of calls.entries()) {
          const name = call!.name as string;
          const checked = toolSet.argumentSchema(name)!.safeParse(call!.input);
          if (!checked.success) diagnostics.push(sourceIssues(name, index, checked.error.issues, toolSet));
        }
        if (diagnostics.length) pending = new ClaudeSourceCorrection(diagnostics.join("; "));
        else pending = new ClaudeSourceRequest(z.array(toolSet.callSchema).min(1).max(8).parse(calls.map(call => ({name: call!.name, args: call!.input}))));
        throw pending;
      }
    }
    inspectEvent("claude", line);
  };
  return line => {
    try { observe(line); }
    catch (error) {
      // runCli retains the first error while draining buffered output. A later
      // violation must invalidate that same object instead of being swallowed.
      if (pending && error !== pending) pending.invalidate();
      throw error;
    }
  };
}

export interface CliAnswer<T> { envelope: Envelope<T>; input: number; output: number; cached: number }
export function parseAnswer<T>(provider: "codex" | "claude" | "opencode", output: string, taskSchema: z.ZodType<T>, onUsage?: (input: number, output: number, cached: number) => void, toolSet: ToolSet = scanToolSet): CliAnswer<T> {
  const events = output.split(/\r?\n/).filter(line => line.trim()).map(line => { inspectEvent(provider, line); return parsed(line)!; });
  let text: string | undefined, structured: unknown, input = 0, tokens = 0, cached = 0, completed = false;
  for (const event of events) {
    if (provider === "opencode") {
      const body = record(event.part);
      if (event.type === "text" && typeof body?.text === "string") text = body.text;
      if (event.type === "step_finish") {
        completed = true; const usage = record(body?.tokens), cache = record(usage?.cache);
        input += numeric(usage?.input) + numeric(cache?.read) + numeric(cache?.write); tokens += numeric(usage?.output) + numeric(usage?.reasoning); cached += numeric(cache?.read);
      }
    } else if (provider === "codex") {
      const item = record(event.item);
      if (event.type === "item.completed" && item?.type === "agent_message" && typeof item.text === "string") text = item.text;
      if (event.type === "turn.completed") {
        completed = true; const usage = record(event.usage);
        input += numeric(usage?.input_tokens); tokens += numeric(usage?.output_tokens); cached += numeric(usage?.cached_input_tokens);
      }
    } else if (event.type === "result") {
      completed = true; structured = event.structured_output;
      if (typeof event.result === "string") text = event.result;
      const usage = record(event.usage);
      cached += numeric(usage?.cache_read_input_tokens);
      input += numeric(usage?.input_tokens) + numeric(usage?.cache_creation_input_tokens) + numeric(usage?.cache_read_input_tokens);
      tokens += numeric(usage?.output_tokens);
      if (Array.isArray(event.permission_denials) && event.permission_denials.length) throw new Error("Claude Code requested unavailable native tools. The scan is incomplete.");
    }
  }
  if (!completed) throw new Error("Subscription CLI ended without completing its response.");
  onUsage?.(input, tokens, cached);
  const invalid = "Subscription CLI returned invalid scanner output; this pass is incomplete.";
  let value: unknown;
  try { value = structured ?? JSON.parse(provider === "opencode" ? unfence(text ?? "") : text ?? ""); }
  catch { throw new Error(invalid); }
  const checked = createEnvelopeSchema(taskSchema, toolSet).safeParse(value);
  if (!checked.success) throw new Error(`${invalid} ${validationIssues(checked.error.issues, taskSchema, toolSet)}`);
  const response = checked.data.response;
  const envelope: Envelope<T> = response.kind === "tools"
    ? {toolCalls: response.toolCalls, result: null}
    : {toolCalls: [], result: response.result};
  return {envelope, input, output: tokens, cached};
}

/** Only schema-owned field names, indices, and Zod codes; never expected/received values or messages. */
function validationIssues<T>(issues: readonly z.core.$ZodIssue[], taskSchema: z.ZodType<T>, toolSet: ToolSet): string {
  const fields = new Set<string>();
  const collect = (value: unknown): void => {
    if (!value || typeof value !== "object") return;
    if (Array.isArray(value)) {for (const child of value) collect(child); return;}
    const schema = value as Record<string, unknown>;
    if (schema.properties && typeof schema.properties === "object") for (const key of Object.keys(schema.properties)) fields.add(key);
    for (const child of Object.values(schema)) collect(child);
  };
  collect(z.toJSONSchema(createEnvelopeSchema(taskSchema, toolSet)));
  return issues.slice(0, 5).map(issue => {
    const path = issue.path.slice(0, 8).map(part => typeof part === "number" ? `[${part}]` : typeof part === "string" && fields.has(part) ? part : "<field>").join(".") || "<root>";
    return `${path}: ${issue.code}`;
  }).join("; ");
}
/** Models without a structured-output mode often wrap JSON in one ``` fence. */
function unfence(text: string): string { return text.trim().replace(/^```(?:json)?\s*\n([\s\S]*)\n```$/, "$1"); }
function numeric(value: unknown): number { return typeof value === "number" && Number.isFinite(value) && value >= 0 ? value : 0; }
