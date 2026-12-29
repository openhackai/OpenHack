import { z } from "zod";
import { scanToolSet, type ToolCall, type ToolSet } from "../harnesses/code-scanning/tools";
import { readJsonLimited } from "./bounded-json";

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
  readonly reason: "rate_limit" | "in_flight" | "payment_check";
  constructor(retryAfterMs?: number, reason: "rate_limit" | "in_flight" | "payment_check" = "rate_limit") {
    super(reason === "payment_check" ? "Provider HTTP 402 may be a temporary in-flight budget limit; the scan will retry." : reason === "in_flight" ? "Provider in-flight budget limit reached; the scan will retry with less at once." : "Provider rate limit reached; the scan will retry with less at once.");
    this.name = "RateLimitError"; this.retryAfterMs = retryAfterMs; this.reason = reason;
  }
}
/** A provider refusal that cannot be fixed by waiting; its message is written entirely by OpenHack. */
export class ProviderStopError extends Error {
  constructor(message: string) { super(message); this.name = "ProviderStopError"; }
}
/** The provider positively identified insufficient credits. Resuming after a top-up continues the checkpoint. */
export class ProviderCreditError extends ProviderStopError {
  constructor(message: string) { super(message); this.name = "ProviderCreditError"; }
}
/** The provider has no API billing budget configured. The user can enable billing and resume. */
export class ProviderBillingSetupError extends ProviderCreditError {
  constructor(message: string) { super(message); this.name = "ProviderBillingSetupError"; }
}
/** An ambiguous payment refusal remained after a few retries; keep the checkpoint for a manual resume. */
export class ProviderPaymentError extends ProviderStopError {
  constructor() { super("The provider keeps returning HTTP 402 without a retryable reason. Check billing and provider status, then resume from this checkpoint."); this.name = "ProviderPaymentError"; }
}
/** Reasons a provider gives for a soft throttle that clears on its own; matched only as exact structured values, never echoed. */
const throttleReasons = new Set(["in_flight_budget_exhausted", "openrouter_in_flight_budget", "rate_limited", "rate_limit_exceeded", "quota_exceeded", "overloaded_error", "concurrency_limit", "capacity"]);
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
  if (Array.isArray(value)) return value.some(child => hasThrottleSignal(child, depth + 1));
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
  if (Array.isArray(value)) {
    for (const child of value) { const found = retryAfterMs(child, depth + 1); if (found !== undefined) return found; }
    return undefined;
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
 * A plain 402 is ambiguous and remains retryable until a specific billing reason is confirmed.
 */
export function throttled(value: unknown): boolean {
  return hasThrottleSignal(value);
}
const outOfFundsReasons = new Set(["insufficient_credits", "insufficient_balance", "balance_exhausted", "no_credits", "account_balance_insufficient", "credit_balance_exhausted", "billing_wallet_depleted", "2308"]);
const creditForRequestReasons = new Set(["openrouter_credits"]);
const spendLimitReasons = new Set(["monthly_spend_limit_exceeded", "spend_limit_exceeded", "billing_limit_exceeded", "hard_spend_limit_reached", "organization_spend_limit_exceeded", "project_spend_limit_exceeded", "api_key_spend_limit_exceeded", "billing_customer_monthly_spending_limit_reached", "billing_spend_limit_org", "billing_spend_limit_workspace", "billing_spend_limit_user_group", "billing_spend_limit_user", "billing_spend_limit_api_key", "openrouter_key_limit", "2300", "2309", "2310", "2311", "2312", "2313"]);
const planRequiredReasons = new Set(["paid_plan_required", "payment_method_required", "no_active_plan", "billing_no_api_budget_configured", "2314"]);
const mistralNoApiBudgetReasons = new Set(["billing_no_api_budget_configured", "2314"]);
const mistralNoPlanReasons = new Set(["2306"]);
const billingQuotaReasons = new Set(["insufficient_quota", "billing_error", "usage_limit_exceeded", "organization_usage_limit_exceeded", "billing_api_budget_exhausted", "billing_vibe_budget_exhausted", "billing_payment_failure", "2302", "2303", "2304"]);
const requestBudgetReasons = new Set(["weight_exceeds_budget"]);
const inFlightReasons = new Set(["in_flight_budget_exhausted", "openrouter_in_flight_budget", "concurrency_limit"]);
function matchStructured(value: unknown, reasons: Set<string>, depth = 0): boolean {
  if (depth > 8) return false;
  if (typeof value === "string") {
    if (value.length > 64 * 1024 || !/^[\s]*[{[]/.test(value)) return false;
    try { return matchStructured(JSON.parse(value), reasons, depth + 1); } catch { return false; }
  }
  const node = record(value);
  if (!node) return Array.isArray(value) && value.some(item => matchStructured(item, reasons, depth + 1));
  if ([node.reason, node.type, node.code, node.error_type, node.limit_source].some(field => (typeof field === "string" || typeof field === "number") && reasons.has(String(field).toLowerCase()))) return true;
  return Object.values(node).some(child => matchStructured(child, reasons, depth + 1));
}
/** Match narrow, documented billing phrases in an error.message field, without ever displaying that field. */
function matchErrorMessage(value: unknown, pattern: RegExp, depth = 0): boolean {
  if (depth > 8) return false;
  if (typeof value === "string") {
    if (value.length > 64 * 1024 || !/^[\s]*[{[]/.test(value)) return false;
    try { return matchErrorMessage(JSON.parse(value), pattern, depth + 1); } catch { return false; }
  }
  if (Array.isArray(value)) return value.some(child => matchErrorMessage(child, pattern, depth + 1));
  const node = record(value);
  if (!node) return false;
  if (typeof node.message === "string" && node.message.length <= 4096 && pattern.test(node.message)) return true;
  return Object.values(node).some(child => matchErrorMessage(child, pattern, depth + 1));
}
export function outOfFunds(value: unknown): boolean {
  return matchStructured(value, outOfFundsReasons) || matchErrorMessage(value, /\b(?:out of credits|insufficient credits|no credits remaining|credit balance exhausted|insufficient balance|your credit balance is too low to access the anthropic api)\b/i);
}
export function creditForRequest(value: unknown): boolean { return matchStructured(value, creditForRequestReasons); }
export function providerSpendLimit(value: unknown): boolean {
  return matchStructured(value, spendLimitReasons) || matchErrorMessage(value, /\b(?:monthly\s+)?spend(?:ing)?\s+(?:cap|limit)\b/i);
}
export function providerPlanRequired(value: unknown): boolean { return matchStructured(value, planRequiredReasons); }
export function providerBillingQuota(value: unknown): boolean { return matchStructured(value, billingQuotaReasons); }
export function inFlightLimit(value: unknown): boolean { return matchStructured(value, inFlightReasons); }
/** Fireworks can return 412 with a prose account suspension and spending-limit signal instead of a reason code. */
function accountSpendSuspended(value: unknown, depth = 0): boolean {
  if (depth > 8) return false;
  if (typeof value === "string") {
    if (value.length > 64 * 1024 || !/^[\s]*[{[]/.test(value)) return false;
    try { return accountSpendSuspended(JSON.parse(value), depth + 1); } catch { return false; }
  }
  if (Array.isArray(value)) return value.some(child => accountSpendSuspended(child, depth + 1));
  const node = record(value);
  if (!node) return false;
  if (typeof node.message === "string" && /suspend/i.test(node.message) && /spend(?:ing)? limit/i.test(node.message)) return true;
  return Object.values(node).some(child => accountSpendSuspended(child, depth + 1));
}
/** Detect only a known request-affordability wording, without retaining or displaying the provider's text. */
export function unaffordableRequest(value: unknown, depth = 0): boolean {
  if (matchStructured(value, requestBudgetReasons)) return true;
  if (depth > 8) return false;
  if (typeof value === "string") {
    if (value.length > 64 * 1024) return false;
    if (/^[\s]*[{[]/.test(value)) try { return unaffordableRequest(JSON.parse(value), depth + 1); } catch { /* not JSON */ }
    return false;
  }
  if (Array.isArray(value)) return value.some(item => unaffordableRequest(item, depth + 1));
  const node = record(value);
  if (!node) return false;
  if (typeof node.message === "string" && /requires more credits, or fewer max_tokens|can only afford \d+|requested up to \d+ tokens, but can only afford|prompt tokens limit exceeded:\s*\d+\s*>\s*\d+/i.test(node.message)) return true;
  return Object.values(node).some(child => unaffordableRequest(child, depth + 1));
}
export function throttleRetryAfterMs(value: unknown): number | undefined { return retryAfterMs(value); }
function hasStatus(value: unknown, status: number, depth = 0): boolean {
  if (depth > 8) return false;
  if (typeof value === "string") {
    if (value.length > 64 * 1024 || !/^[\s]*[{[]/.test(value)) return false;
    try { return hasStatus(JSON.parse(value), status, depth + 1); } catch { return false; }
  }
  if (Array.isArray(value)) return value.some(item => hasStatus(item, status, depth + 1));
  const node = record(value);
  if (!node) return false;
  if ([node.status, node.statusCode, node.status_code, node.code].some(field => Number(field) === status)) return true;
  return Object.values(node).some(child => hasStatus(child, status, depth + 1));
}
function cliProviderStop(value: unknown, label: string): ProviderStopError | undefined {
  if (hasStatus(value, 401)) return new ProviderStopError(`${label} rejected the saved login or API key. Reconnect the provider, then resume.`);
  if (hasStatus(value, 403)) return new ProviderStopError(`${label} denied access to the selected model or account. Check provider access, then resume.`);
  if (hasStatus(value, 404)) return new ProviderStopError(`${label} could not find the selected model. Check the model ID, then resume.`);
  if (hasStatus(value, 413)) return new ProviderStopError(`${label} rejected an oversized request. Use a model with a larger context window, then resume.`);
  if (hasStatus(value, 400)) return new ProviderStopError(`${label} rejected the request. Check model support, then resume.`);
  return undefined;
}
/** Convert an HTTP refusal to a safe, actionable error without exposing its body or headers. */
export async function providerHttpError(response: Response, label: string, endpoint?: string): Promise<Error> {
  let detail: unknown;
  try { detail = await readJsonLimited(response, 64 * 1024, label); }
  catch { await response.body?.cancel().catch(() => {}); }
  const retry = retryAfterMs({ retryAfter: response.headers.get("retry-after"), detail });
  let host = "";
  try { host = new URL(endpoint ?? "").hostname.toLowerCase(); } catch { /* custom endpoint without a known host */ }
  // Mistral 2314 specifically means the organization has no API budget (including Free mode).
  // It clears after enabling pay-as-you-go with credits or a plan that includes API usage.
  if (response.status === 402 && host === "api.mistral.ai"
      && matchStructured(detail, mistralNoApiBudgetReasons))
    return new ProviderBillingSetupError(`${label} has no API budget configured. Enable pay-as-you-go with positive credits or choose a plan that includes API usage, then resume.`);
  if (response.status === 402 && host === "api.mistral.ai"
      && matchStructured(detail, mistralNoPlanReasons))
    return new ProviderStopError(`${label} requires a paid plan or pay-as-you-go for this organization. Set up billing, then resume.`);
  if (unaffordableRequest(detail))
    return new ProviderCreditError(`${label}: available credits cannot cover this request. Add credits or choose a less expensive model, then resume.`);
  if (outOfFunds(detail))
    return new ProviderCreditError(`${label} reports that the account is out of credits. Add credits, then resume.`);
  if (creditForRequest(detail))
    return new ProviderCreditError(`${label} reports that available credits cannot cover this request. Add credits or choose a less expensive model, then resume.`);
  if (response.status === 412 && (providerSpendLimit(detail) || accountSpendSuspended(detail)))
    return new ProviderStopError(`${label} has paused requests at an account spending limit. Check available credits and the provider's spending limit, then resume.`);
  if (providerSpendLimit(detail))
    return new ProviderStopError(`${label} reports that the account spending limit was reached. Raise the provider limit, then resume.`);
  if (providerPlanRequired(detail))
    return new ProviderStopError(`${label} requires an active paid plan or payment method for this request. Check provider billing, then resume.`);
  if (providerBillingQuota(detail))
    return new ProviderStopError(`${label} reports a billing or usage quota restriction. Check credits, payment status, and spending limits, then resume.`);
  if (response.status === 429 || throttled(detail)) return new RateLimitError(retry, inFlightLimit(detail) ? "in_flight" : "rate_limit");
  // A bare 402 can also be a temporary in-flight cap. Retry it briefly; the scanner then saves
  // a partial checkpoint if the provider still has not supplied a specific reason.
  if (response.status === 402) return new RateLimitError(retry, "payment_check");
  if (response.status === 412 && retry !== undefined) return new RateLimitError(retry);
  const hint = response.status === 401 ? "The API key was rejected. Check it in Settings."
    : response.status === 403 ? "This key lacks access to the model or account. Check provider access."
    : response.status === 404 ? "The model or endpoint was not found. Check the model ID and endpoint URL."
    : response.status === 400 ? "The provider rejected the request. Check model support and request settings."
    : response.status === 413 ? "The request is too large for this model. Use a model with a larger context window or scan a smaller scope."
    : response.status === 412 ? "An account or request precondition failed. Check provider account status and billing."
    : "The provider request failed.";
  const message = `${label} HTTP ${response.status}. ${hint}`;
  return [400, 401, 403, 404, 412, 413, 422].includes(response.status) ? new ProviderStopError(message) : new Error(message);
}
/** Fail closed on reported native actions; StructuredOutput only serializes the schema result. */
export function inspectEvent(provider: "codex" | "claude" | "agy", line: string): void {
  const event = parsed(line); if (!event) return;
  if (provider === "codex" || provider === "agy") {
    const label = provider === "agy" ? "Antigravity CLI" : "Codex";
    if (!["thread.started", "turn.started", "item.started", "item.updated", "item.completed", "turn.completed", "turn.failed", "error"].includes(String(event.type))) throw new Error(`${label} emitted an unsupported event; the scan was stopped.`);
    if (typeof event.type === "string" && event.type.startsWith("item.")) {
      const item = record(event.item);
      // Error items can be nonfatal startup notices (for example disabled Code Mode).
      // They execute no tool; turn.failed and missing final results still fail closed.
      if (!item || !["agent_message", "reasoning", "error"].includes(String(item.type))) throw new Error(`${label} attempted a native tool action. The scan was stopped.`);
    }
    if (["turn.failed", "error"].includes(String(event.type))) {
      if (unaffordableRequest(event)) throw new ProviderCreditError("Available credits cannot cover this request. Add credits or choose a less expensive model, then resume.");
      if (outOfFunds(event)) throw new ProviderCreditError("The provider reports that the account is out of credits. Add credits, then resume.");
      if (creditForRequest(event)) throw new ProviderCreditError("The provider reports that credits cannot cover this request. Add credits or choose a less expensive model, then resume.");
      if (providerSpendLimit(event)) throw new ProviderStopError("The provider reports that the account spending limit was reached. Raise the provider limit, then resume.");
      if (providerPlanRequired(event)) throw new ProviderStopError("The provider requires an active paid plan or payment method. Check provider billing, then resume.");
      if (providerBillingQuota(event)) throw new ProviderStopError("The provider reports a billing or usage quota restriction. Check credits, payment status, and spending limits, then resume.");
      if (throttled(event)) throw new RateLimitError(retryAfterMs(event), inFlightLimit(event) ? "in_flight" : "rate_limit");
      if (hasStatus(event, 402)) throw new RateLimitError(retryAfterMs(event), "payment_check");
      const refused = cliProviderStop(event, label); if (refused) throw refused;
      throw new Error(`${label} could not complete this request. Check subscription access and model availability.`);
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
      if (unaffordableRequest(event)) throw new ProviderCreditError("Available credits cannot cover this request. Add credits or choose a less expensive model, then resume.");
      if (outOfFunds(event)) throw new ProviderCreditError("The provider reports that the account is out of credits. Add credits, then resume.");
      if (creditForRequest(event)) throw new ProviderCreditError("The provider reports that credits cannot cover this request. Add credits or choose a less expensive model, then resume.");
      if (providerSpendLimit(event)) throw new ProviderStopError("The provider reports that the account spending limit was reached. Raise the provider limit, then resume.");
      if (providerPlanRequired(event)) throw new ProviderStopError("The provider requires an active paid plan or payment method. Check provider billing, then resume.");
      if (providerBillingQuota(event)) throw new ProviderStopError("The provider reports a billing or usage quota restriction. Check credits, payment status, and spending limits, then resume.");
      if (throttled(event)) throw new RateLimitError(retryAfterMs(event), inFlightLimit(event) ? "in_flight" : "rate_limit");
      if (hasStatus(event, 402)) throw new RateLimitError(retryAfterMs(event), "payment_check");
      const refused = cliProviderStop(event, "Claude Code"); if (refused) throw refused;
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

/** A known scanner tool was requested with invalid arguments; no call from that batch may execute. */
export class InvalidSourceToolCall extends Error {
  constructor(readonly diagnostics: string) {
    super(`Subscription CLI requested invalid source-tool arguments. ${diagnostics}`);
    this.name = "InvalidSourceToolCall";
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
export function parseAnswer<T>(provider: "codex" | "claude" | "agy", output: string, taskSchema: z.ZodType<T>, onUsage?: (input: number, output: number, cached: number) => void, toolSet: ToolSet = scanToolSet): CliAnswer<T> {
  const events = output.split(/\r?\n/).filter(line => line.trim()).map(line => { inspectEvent(provider, line); return parsed(line)!; });
  let text: string | undefined, structured: unknown, input = 0, tokens = 0, cached = 0, completed = false;
  for (const event of events) {
    if (provider === "codex" || provider === "agy") {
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
  try { value = structured ?? JSON.parse(text ?? ""); }
  catch { throw new Error(invalid); }
  const checked = createEnvelopeSchema(taskSchema, toolSet).safeParse(value);
  if (!checked.success) {
    const response = record(record(value)?.response);
    const calls = response?.kind === "tools" ? response.toolCalls : undefined;
    if (Array.isArray(calls) && calls.length >= 1 && calls.length <= 8 &&
        calls.every(call => typeof record(call)?.name === "string" && !!toolSet.argumentSchema(record(call)!.name as string)) &&
        calls.some(call => !toolSet.callSchema.safeParse(call).success)) {
      throw new InvalidSourceToolCall(validationIssues(checked.error.issues, taskSchema, toolSet));
    }
    throw new Error(`${invalid} ${validationIssues(checked.error.issues, taskSchema, toolSet)}`);
  }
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
function numeric(value: unknown): number { return typeof value === "number" && Number.isFinite(value) && value >= 0 ? value : 0; }
