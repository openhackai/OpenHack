import { z } from "zod";

export const providerIds = ["openai", "anthropic", "morph", "silkcompute", "codex", "claude-code"] as const;
export type ProviderId = typeof providerIds[number];
export const providerDefinitions: Record<ProviderId, {label: string; defaultModel: string; description: string; pentests: boolean}> = {
  openai: {label: "OpenAI API", defaultModel: "gpt-5-mini", description: "Uses your OpenAI API key. Billed to your OpenAI API account.", pentests: true},
  anthropic: {label: "Anthropic API", defaultModel: "claude-sonnet-4-6", description: "Uses your Anthropic API key. Billed to your Anthropic API account.", pentests: true},
  morph: {label: "Morph", defaultModel: "morph-glm53-744b", description: "Uses your Morph API key. Open models served by Morph, billed to your Morph account.", pentests: true},
  silkcompute: {label: "Silk Compute", defaultModel: "deepseek-v4.1-flash-1214-uncensored", description: "Uses your Silk Compute API key. Uncensored open models served by Silk Compute, billed to your Silk Compute account.", pentests: true},
  codex: {label: "Codex", defaultModel: "gpt-6-sol", description: "Uses your installed Codex CLI and its existing login. ChatGPT plan limits or API billing apply based on that login.", pentests: false},
  "claude-code": {label: "Claude Code", defaultModel: "claude-opus-4-8", description: "Uses your installed Claude Code CLI and its Claude login. Your plan's usage limits apply.", pentests: false},
};

/** Morph's OpenAI-compatible API. */
export const MORPH_BASE_URL = "https://api.morphllm.com/v1";

/** Silk Compute's OpenAI-compatible API. */
export const SILKCOMPUTE_BASE_URL = "https://api.silkcompute.com/v1";

/**
 * Anthropic's OpenAI-compatible Chat Completions endpoint. Pentests reach Anthropic
 * through this, since the engine speaks OpenAI wire protocols; the native Messages API
 * is used for scanning (src/providers/anthropic.ts), not here.
 */
export const ANTHROPIC_BASE_URL = "https://api.anthropic.com/v1/";

/** Below this, a pentest's instructions and one reply leave no room to work. */
export const MIN_CONTEXT_TOKENS = 32_000;

/**
 * A custom endpoint: where it is, which OpenAI API it speaks, and how it takes
 * its key. The key itself is a saved credential, never part of settings.
 */
export const customEndpointSchema = z.object({
  /** Stable id; the provider ref for this endpoint is `custom:<id>`. */
  id: z.string().regex(/^[a-f0-9-]{36}$/),
  name: z.string().trim().min(1).max(60),
  baseUrl: z.string().trim().max(2048).url().refine(value => /^https?:\/\//i.test(value), "Use an http or https URL."),
  /** "chat_completions" (POST /chat/completions) or "responses" (POST /responses). */
  api: z.enum(["chat_completions", "responses"]),
  /** "bearer": Authorization: Bearer <key>; "header": the key in `header`; "none": no key. */
  auth: z.enum(["bearer", "header", "none"]),
  header: z.string().trim().max(100).regex(/^[A-Za-z0-9-]*$/, "Header names use letters, digits and dashes.").default(""),
  /**
   * Chat Completions only: the tokens one pentest conversation may use, reply included. The engine shortens
   * older command output to stay within it. Unset: never shortened.
   */
  contextTokens: z.number().int("Enter the context limit as a whole number of tokens.").min(MIN_CONTEXT_TOKENS, `The context limit is at least ${MIN_CONTEXT_TOKENS} tokens.`).max(2_000_000, "The context limit is at most 2000000 tokens.").optional(),
}).strict().refine(value => value.auth !== "header" || value.header.length > 0, { message: "Name the header that carries the key.", path: ["header"] });
export type CustomEndpoint = z.infer<typeof customEndpointSchema>;

/** Up to this many custom endpoints may be saved. */
export const MAX_CUSTOM_ENDPOINTS = 20;
export const customEndpointsSchema = z.array(customEndpointSchema).max(MAX_CUSTOM_ENDPOINTS)
  .refine(list => new Set(list.map(e => e.id)).size === list.length, "Custom endpoint ids must be unique.");

/**
 * A provider reference: a base provider id, or `custom:<endpoint id>`. This is
 * what `settings.provider` and the per-provider model record are keyed by.
 */
export type ProviderRef = ProviderId | `custom:${string}`;
export const customRef = (id: string): ProviderRef => `custom:${id}`;
/**
 * An early build had one custom endpoint, saved as provider `custom` with its key in the `custom` slot.
 * It is read as an ordinary endpoint with this fixed id, so its settings and its key still find each other.
 */
export const LEGACY_CUSTOM_ID = "00000000-0000-4000-8000-00000000c057";
export const isCustomRef = (ref: string): ref is `custom:${string}` => ref.startsWith("custom:");
export const customRefId = (ref: string): string => ref.slice("custom:".length);
/** The credential slot for an endpoint's key: `custom:<id>`. */
export const customKeyName = (id: string): string => `custom:${id}`;

/**
 * Whether a configured provider is eligible for pentests: every API provider and every
 * saved custom endpoint, hosted presets included. The subscription CLIs are not.
 */
export function canRunPentests(ref: string, endpoints: readonly Pick<CustomEndpoint, "id" | "baseUrl">[] = []): boolean {
  if (!isCustomRef(ref)) return (providerDefinitions as Record<string, { pentests?: boolean }>)[ref]?.pentests === true;
  return endpoints.some((item) => item.id === customRefId(ref));
}

export function isOpenCodeGoEndpoint(baseUrl: string): boolean {
  try {
    const url = new URL(baseUrl);
    return url.origin === "https://opencode.ai" && url.pathname.replace(/\/+$/, "") === "/inference/go/openai/v1";
  } catch { return false; }
}

/** A display label for a provider ref. Custom endpoints need the endpoint list to resolve their name. */
export function providerLabel(ref: string, customEndpoints: readonly { id: string; name: string }[] = []): string {
  if (isCustomRef(ref)) return customEndpoints.find(e => e.id === customRefId(ref))?.name ?? "Custom endpoint";
  return (providerDefinitions as Record<string, { label: string }>)[ref]?.label ?? ref;
}

export interface ProviderStatus {
  id: ProviderRef;
  ready: boolean;
  detail: string;
  credentialSource?: "environment" | "saved";
  savedKeyConfigured?: boolean;
}

/** A model a provider offers; listed live from the API or the signed-in CLI. */
export interface ProviderModel {
  /** The exact model ID passed to the provider. */
  id: string;
  /** Display name ("Opus 5.5"); the ID when the provider gives none. */
  label: string;
}
export interface ProviderModelsResponse { models: ProviderModel[] }
