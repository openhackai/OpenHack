import { credentialVariables, effectiveCredentials, type ApiCredentials } from "../core/credentials";
import { OpenAIClient, type AgentClient } from "../harnesses/code-scanning/openai";
import type { Settings } from "../shared/contracts";
import { MORPH_BASE_URL, customKeyName, customRef, isCustomRef, customRefId, providerDefinitions, type CustomEndpoint, type ProviderId, type ProviderRef, type ProviderStatus } from "../shared/providers";
import { AnthropicClient } from "./anthropic";
import { ChatCompletionsClient, endpointRequest } from "./chat-completions";
import { ClaudeCodeClient, CodexClient, OpenCodeClient, probeSubscriptionLogin, type SubscriptionProvider } from "./subscription";

export function defaultModel(provider: ProviderId): string {
  if (provider === "openai") return process.env.OPENAI_MODEL || providerDefinitions.openai.defaultModel;
  if (provider === "anthropic") return process.env.ANTHROPIC_MODEL || providerDefinitions.anthropic.defaultModel;
  if (provider === "morph") return process.env.MORPH_MODEL || providerDefinitions.morph.defaultModel;
  return providerDefinitions[provider].defaultModel;
}

export function createClient(settings: Settings, saved: ApiCredentials = {}): AgentClient {
  const credentials = effectiveCredentials(saved);
  switch (settings.provider) {
    case "openai": return new OpenAIClient(credentials.openai ?? "", settings.model, undefined, undefined, settings.reasoning);
    case "anthropic": return new AnthropicClient(credentials.anthropic ?? "", settings.model, undefined, settings.reasoning);
    case "morph": {
      if (!credentials.morph) throw new Error("Connect a Morph API key in Settings or set MORPH_API_KEY.");
      return new ChatCompletionsClient(credentials.morph, settings.model, MORPH_BASE_URL, "Morph");
    }
    case "codex": return new CodexClient(settings.model, settings.reasoning);
    case "claude-code": return new ClaudeCodeClient(settings.model, settings.reasoning);
    case "opencode": return new OpenCodeClient(settings.model, settings.reasoning);
    default: {
      if (!isCustomRef(settings.provider)) throw new Error("Unknown provider.");
      const endpoint = (settings.customEndpoints ?? []).find(e => e.id === customRefId(settings.provider));
      if (!endpoint) throw new Error("Set up the custom endpoint in Settings.");
      const key = endpoint.auth === "none" ? "unused" : credentials[customKeyName(endpoint.id)] ?? "";
      if (!key) throw new Error(`Add the API key for ${endpoint.name} in Settings.`);
      const request = endpointRequest(endpoint);
      return endpoint.api === "responses"
        ? new OpenAIClient(key, settings.model, endpoint.baseUrl.replace(/\/$/, ""), request, settings.reasoning, endpoint.name)
        : new ChatCompletionsClient(key, settings.model, endpoint.baseUrl, endpoint.name, request);
    }
  }
}

/** One status row per saved custom endpoint. */
function customStatuses(endpoints: CustomEndpoint[], saved: ApiCredentials): ProviderStatus[] {
  return endpoints.map(endpoint => {
    const slot = customKeyName(endpoint.id);
    const ready = endpoint.auth === "none" || !!saved[slot];
    return {
      id: customRef(endpoint.id), ready, savedKeyConfigured: !!saved[slot], ...(saved[slot] ? { credentialSource: "saved" as const } : {}),
      detail: ready ? `${endpoint.name} at ${endpoint.baseUrl}` : `Add the API key for ${endpoint.name}.`,
    };
  });
}

const cliFor = (id: "codex" | "claude-code" | "opencode"): SubscriptionProvider => id === "claude-code" ? "claude" : id;
/**
 * opencode's login check boots a private server (about 2 s), so a ready answer is kept for 5 minutes instead of 15 s.
 * "Check again" (refresh) always asks anew, so a fresh `opencode auth login` shows at once.
 */
let openCodeCache: {expires: number; pending: ReturnType<typeof probeSubscriptionLogin>} | undefined;
function openCodeLogin(refresh: boolean): ReturnType<typeof probeSubscriptionLogin> {
  if (refresh || !openCodeCache || openCodeCache.expires < Date.now()) {
    const pending = probeSubscriptionLogin("opencode");
    openCodeCache = {expires: Date.now() + 15_000, pending};
    pending.then(probe => { if (probe.ready && openCodeCache?.pending === pending) openCodeCache.expires = Date.now() + 300_000; }, () => { openCodeCache = undefined; });
  }
  return openCodeCache.pending;
}
let loginCache: {expires: number; pending: Promise<ProviderStatus[]>} | undefined;
async function subscriptionStatuses(refresh: boolean): Promise<ProviderStatus[]> {
  if (refresh || !loginCache || loginCache.expires < Date.now()) {
    const pending = Promise.all((["codex", "claude-code", "opencode"] as const).map(async id => {
      const probe = id === "opencode" ? await openCodeLogin(refresh) : await probeSubscriptionLogin(cliFor(id));
      return {id, ready: probe.ready, detail: probe.message};
    }));
    loginCache = {expires: Date.now() + 15_000, pending};
    pending.catch(() => { if (loginCache?.pending === pending) loginCache = undefined; });
  }
  return loginCache.pending;
}

export async function providerStatuses(refresh = false, saved: ApiCredentials = {}, customEndpoints: CustomEndpoint[] = []): Promise<ProviderStatus[]> {
  const credentials = effectiveCredentials(saved);
  const apiStatus = (id: "openai" | "anthropic" | "morph"): ProviderStatus => {
    const variable = credentialVariables[id]!;
    const credentialSource = process.env[variable]?.trim() ? "environment" : saved[id] ? "saved" : undefined;
    const detail = credentialSource === "environment" ? `${variable} is configured in the environment.`
      : credentials[id] ? "An API key is saved in this OpenHack workspace." : "Connect an API key in OpenHack setup or set the provider environment variable.";
    return { id, ready: !!credentials[id], detail, savedKeyConfigured: !!saved[id], ...(credentialSource ? { credentialSource } : {}) };
  };
  return [
    apiStatus("openai"),
    apiStatus("anthropic"),
    apiStatus("morph"),
    ...customStatuses(customEndpoints, credentials),
    ...await subscriptionStatuses(refresh),
  ];
}

const API_NAMES: Record<"openai" | "anthropic" | "morph", string> = { openai: "an OpenAI", anthropic: "an Anthropic", morph: "a Morph" };

export async function requireProvider(provider: ProviderRef, saved: ApiCredentials = {}, customEndpoints: CustomEndpoint[] = []): Promise<void> {
  if (provider === "openai" || provider === "anthropic" || provider === "morph") {
    if (!effectiveCredentials(saved)[provider]) throw new Error(`Connect ${API_NAMES[provider]} API key in OpenHack setup or set ${credentialVariables[provider]}.`);
    return;
  }
  if (isCustomRef(provider)) {
    const endpoint = customEndpoints.find(e => e.id === customRefId(provider));
    if (!endpoint) throw new Error("Set up the custom endpoint in Settings.");
    if (endpoint.auth !== "none" && !effectiveCredentials(saved)[customKeyName(endpoint.id)]) throw new Error(`Add the API key for ${endpoint.name} in Settings.`);
    return;
  }
  const status = await probeSubscriptionLogin(cliFor(provider));
  if (!status.ready) throw new Error(status.message);
}
