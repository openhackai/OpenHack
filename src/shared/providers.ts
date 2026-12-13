import { z } from "zod";

export const providerIds = ["openai", "anthropic", "morph", "custom", "codex", "claude-code"] as const;
export type ProviderId = typeof providerIds[number];
export const providerDefinitions: Record<ProviderId, {label: string; defaultModel: string; description: string; pentests: boolean}> = {
  openai: {label: "OpenAI API", defaultModel: "gpt-5-mini", description: "Uses your OpenAI API key. Billed to your OpenAI API account.", pentests: true},
  anthropic: {label: "Anthropic API", defaultModel: "claude-sonnet-4-6", description: "Uses your Anthropic API key. Billed to your Anthropic API account.", pentests: false},
  morph: {label: "Morph", defaultModel: "morph-glm53-744b", description: "Uses your Morph API key. Open models served by Morph, billed to your Morph account.", pentests: true},
  custom: {label: "Custom endpoint", defaultModel: "", description: "Any OpenAI-compatible endpoint: a gateway, a cloud deployment or a model on this machine.", pentests: true},
  codex: {label: "Codex login", defaultModel: "gpt-6-sol", description: "Uses your installed Codex CLI and its existing login. ChatGPT plan limits or API billing apply based on that login.", pentests: false},
  "claude-code": {label: "Claude Code login", defaultModel: "claude-opus-4-8", description: "Uses your installed Claude Code CLI and its Claude login. Your plan's usage limits apply.", pentests: false},
};

/** Morph's OpenAI-compatible API. */
export const MORPH_BASE_URL = "https://api.morphllm.com/v1";

/**
 * A custom endpoint: where it is, which OpenAI API it speaks, and how it takes
 * its key. The key itself is a saved credential, never part of settings.
 */
export const customEndpointSchema = z.object({
  name: z.string().trim().min(1).max(60),
  baseUrl: z.string().trim().max(2048).url().refine(value => /^https?:\/\//i.test(value), "Use an http or https URL."),
  /** "chat_completions" (POST /chat/completions) or "responses" (POST /responses). */
  api: z.enum(["chat_completions", "responses"]),
  /** "bearer": Authorization: Bearer <key>; "header": the key in `header`; "none": no key. */
  auth: z.enum(["bearer", "header", "none"]),
  header: z.string().trim().max(100).regex(/^[A-Za-z0-9-]*$/, "Header names use letters, digits and dashes.").default(""),
}).strict().refine(value => value.auth !== "header" || value.header.length > 0, { message: "Name the header that carries the key.", path: ["header"] });
export type CustomEndpoint = z.infer<typeof customEndpointSchema>;

export interface ProviderStatus {
  id: ProviderId;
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
