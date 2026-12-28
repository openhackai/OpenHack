import { mkdtemp, readdir, rm } from "node:fs/promises";
import { homedir, tmpdir } from "node:os";
import { join } from "node:path";
import { z } from "zod";
import { MORPH_BASE_URL, SILKCOMPUTE_BASE_URL, isCustomRef, isLiteLLMEndpoint, isOpenCodeGoEndpoint, providerDefinitions, type CustomEndpoint, type ProviderId, type ProviderRef, type ProviderModel } from "../shared/providers";
import { endpointRequest } from "./chat-completions";
import { runCli, subscriptionEnvironment, type CliRunner } from "./cli-process";
import { MAX_LIST_BYTES, readJsonLimited } from "./bounded-json";

/** The provider refused the API key (HTTP 401). The message never echoes the response. */
export class KeyRejectedError extends Error {}

export interface ModelListOptions {
  /** API keys for the two API providers (effective credentials, never logged). */
  key?: string;
  request?: (url: string, init: RequestInit) => Promise<Response>;
  runner?: CliRunner;
  signal?: AbortSignal;
  /** Claude Code's configuration directory (CLAUDE_CONFIG_DIR, else ~/.claude). */
  claudeConfigDir?: string;
  /** The custom endpoint, for listing its models. */
  endpoint?: CustomEndpoint;
}

/** Models a provider offers this machine, newest or recommended first. Never echoes provider error bodies. */
export async function listProviderModels(provider: ProviderRef, options: ModelListOptions = {}): Promise<ProviderModel[]> {
  const signal = AbortSignal.any([options.signal ?? new AbortController().signal, AbortSignal.timeout(20_000)]);
  const request = options.request ?? fetch;
  if (isCustomRef(provider)) return customModels(options.endpoint, options.key, request, signal);
  switch (provider) {
    case "openai": return openAIModels(options.key, request, signal);
    case "anthropic": return anthropicModels(options.key, request, signal);
    case "morph": return morphModels(options.key, request, signal);
    case "silkcompute": return (await silkComputeCatalog(options.key, request, signal)).map(({ id, label }) => ({ id, label }));
    case "codex": return codexModels(options.runner ?? runCli, signal);
    case "claude-code": return claudeCodeModels(options.runner ?? runCli, signal, options.claudeConfigDir ?? process.env.CLAUDE_CONFIG_DIR ?? join(homedir(), ".claude"));
  }
}

/** Chat models from GET /v1/models; audio, image, embedding and other non-chat models are left out. */
async function openAIModels(key: string | undefined, request: NonNullable<ModelListOptions["request"]>, signal: AbortSignal): Promise<ProviderModel[]> {
  if (!key) throw new Error("Connect an OpenAI API key to list its models.");
  const response = await request("https://api.openai.com/v1/models", { headers: { Authorization: `Bearer ${key}` }, redirect: "error", signal });
  if (!response.ok) { await response.body?.cancel().catch(() => {}); throw (response.status === 401 ? new KeyRejectedError("OpenAI rejected the API key. Check it and try again.") : new Error(`OpenAI could not list models (HTTP ${response.status}).`)); }
  const body = z.object({ data: z.array(z.object({ id: z.string(), created: z.number().optional() }).passthrough()) }).parse(await readJsonLimited(response, MAX_LIST_BYTES));
  const chat = /^(gpt-|o\d|chatgpt-)/;
  const excluded = /(audio|realtime|tts|transcribe|image|embedding|search|moderation|instruct|dall-e|whisper|computer-use)/;
  return body.data.filter(model => chat.test(model.id) && !excluded.test(model.id))
    .sort((a, b) => (b.created ?? 0) - (a.created ?? 0) || a.id.localeCompare(b.id))
    .map(model => ({ id: model.id, label: model.id }));
}

/** GET /v1/models, which Anthropic already returns newest first. */
async function anthropicModels(key: string | undefined, request: NonNullable<ModelListOptions["request"]>, signal: AbortSignal): Promise<ProviderModel[]> {
  if (!key) throw new Error("Connect an Anthropic API key to list its models.");
  const response = await request("https://api.anthropic.com/v1/models?limit=100", { headers: { "x-api-key": key, "anthropic-version": "2023-06-01" }, redirect: "error", signal });
  if (!response.ok) { await response.body?.cancel().catch(() => {}); throw (response.status === 401 ? new KeyRejectedError("Anthropic rejected the API key. Check it and try again.") : new Error(`Anthropic could not list models (HTTP ${response.status}).`)); }
  const body = z.object({ data: z.array(z.object({ id: z.string(), display_name: z.string().optional() }).passthrough()) }).parse(await readJsonLimited(response, MAX_LIST_BYTES));
  return body.data.map(model => ({ id: model.id, label: model.display_name || model.id }));
}

/** Morph's public catalog: names, prices and which models take tools. */
const morphCatalogSchema = z.object({ data: z.array(z.object({
  id: z.string(), name: z.string().optional(), variant: z.string().optional(),
  input_modalities: z.array(z.object({ pricing: z.array(z.object({ type: z.string(), cost_usd: z.string() }).passthrough()).optional() }).passthrough()).optional(),
  output_modalities: z.array(z.object({
    type: z.string(),
    supported_parameters: z.record(z.string(), z.unknown()).optional(),
    pricing: z.array(z.object({ type: z.string(), cost_usd: z.string() }).passthrough()).optional(),
  }).passthrough()).optional(),
}).passthrough()) });
export interface MorphModelInfo { id: string; label: string; tools: boolean; prices?: { input: number; cachedInput: number; output: number } }

/** Morph's catalog (morphllm.com/api/models/json), one entry per model; batch variants are left out. */
/**
 * A Morph model's prices (USD per million tokens). Morph's API reports tokens, not
 * cost, and its catalog leaves out some models a key can use, such as
 * `morph-kimik3-abliterated`. Those are priced as the nearest listed model their ID
 * extends (`morph-kimik3`), so cost estimates and spend limits still apply.
 */
export function morphPrices(catalog: readonly MorphModelInfo[], model: string): MorphModelInfo["prices"] {
  const priced = new Map(catalog.flatMap(item => item.prices ? [[item.id, item.prices] as const] : []));
  for (let id = model; id.includes("-"); id = id.slice(0, id.lastIndexOf("-"))) {
    const prices = priced.get(id);
    if (prices) return prices;
  }
  return undefined;
}

export async function morphCatalog(request: NonNullable<ModelListOptions["request"]> = fetch, signal?: AbortSignal): Promise<MorphModelInfo[]> {
  const response = await request("https://morphllm.com/api/models/json", { redirect: "follow", signal: signal ?? AbortSignal.timeout(20_000) });
  if (!response.ok) { await response.body?.cancel().catch(() => {}); throw new Error(`Morph could not list models (HTTP ${response.status}).`); }
  const catalog = morphCatalogSchema.parse(await readJsonLimited(response, MAX_LIST_BYTES));
  const seen = new Set<string>();
  const perMillion = (value: string | undefined) => value === undefined ? undefined : Number(value) * 1_000_000;
  return catalog.data.flatMap(model => {
    if (seen.has(model.id) || model.variant) return [];
    seen.add(model.id);
    const text = model.output_modalities?.find(output => output.type === "text");
    const input = model.input_modalities?.flatMap(modality => modality.pricing ?? []) ?? [];
    const prompt = perMillion(input.find(price => price.type === "prompt")?.cost_usd);
    const cached = perMillion(input.find(price => price.type === "cached_prompt")?.cost_usd);
    const output = perMillion(text?.pricing?.find(price => price.type === "completion")?.cost_usd);
    return [{
      id: model.id, label: (model.name ?? model.id).replace(/^Morph:\s*/, ""),
      tools: !!text?.supported_parameters && "tools" in text.supported_parameters,
      ...(prompt !== undefined && output !== undefined ? { prices: { input: prompt, cachedInput: cached ?? prompt, output } } : {}),
    }];
  });
}

/** Morph models that are not chat models: code apply, compaction, search and speech. */
const MORPH_NON_CHAT = /^morph-v\d|compactor|warp-grep|transcribe|embed|rerank/;

/**
 * Morph models from the key's own GET /v1/models, in Morph's order. That list
 * includes models the public catalog leaves out (abliterated and faster
 * variants, aliases), so it is the source of truth. The catalog only adds
 * display names and drops models it says take no tools (scans and pentests
 * need them). A model the catalog does not know is named after its catalog
 * base ("morph-ergo-abliterated" → "Amazon Ergo Abliterated"). If the catalog
 * cannot be read, the key's list is used as is.
 */
async function morphModels(key: string | undefined, request: NonNullable<ModelListOptions["request"]>, signal: AbortSignal): Promise<ProviderModel[]> {
  if (!key) throw new Error("Connect a Morph API key to list its models.");
  const [available, catalog] = await Promise.all([
    request(`${MORPH_BASE_URL}/models`, { headers: { Authorization: `Bearer ${key}` }, redirect: "error", signal }).then(async response => {
      if (!response.ok) { await response.body?.cancel().catch(() => {}); throw (response.status === 401 ? new KeyRejectedError("Morph rejected the API key. Check it and try again.") : new Error(`Morph could not list models (HTTP ${response.status}).`)); }
      return z.object({ data: z.array(z.object({ id: z.string() }).passthrough()) }).parse(await readJsonLimited(response, MAX_LIST_BYTES)).data.map(model => model.id);
    }),
    morphCatalog(request, signal).catch(() => [] as MorphModelInfo[]),
  ]);
  const known = new Map(catalog.map(model => [model.id, model]));
  const titleCase = (word: string) => word.charAt(0).toUpperCase() + word.slice(1);
  /** The longest catalog model this ID extends, and the suffix words after it. */
  function base(id: string): { model: MorphModelInfo; suffix: string } | undefined {
    const parts = id.split("-");
    for (let end = parts.length - 1; end > 0; end--) {
      const model = known.get(parts.slice(0, end).join("-"));
      if (model) return { model, suffix: parts.slice(end).map(titleCase).join(" ") };
    }
    return undefined;
  }
  const seen = new Set<string>();
  return available.flatMap(id => {
    if (seen.has(id) || MORPH_NON_CHAT.test(id)) return [];
    seen.add(id);
    const entry = known.get(id);
    if (entry) return entry.tools ? [{ id, label: entry.label }] : [];
    const parent = base(id);
    if (parent && !parent.model.tools) return [];
    return [{ id, label: parent ? `${parent.model.label} ${parent.suffix}` : id }];
  });
}

const silkComputeListSchema = z.object({ data: z.array(z.object({
  id: z.string(),
  pricing: z.object({ prompt: z.string(), completion: z.string(), input_cache_read: z.string().optional() }).passthrough().optional(),
}).passthrough()) });
export interface SilkComputeModelInfo extends ProviderModel { prices?: { input: number; cachedInput: number; output: number } }

/**
 * Silk Compute's models from the key's own GET /v1/models: the default model first,
 * then Silk Compute's order. Each one carries the price that key pays (USD per token
 * in the response, per million here), so cost estimates and spend limits apply.
 */
export async function silkComputeCatalog(key: string | undefined, request: NonNullable<ModelListOptions["request"]> = fetch, signal: AbortSignal = AbortSignal.timeout(20_000)): Promise<SilkComputeModelInfo[]> {
  if (!key) throw new Error("Connect a Silk Compute API key to list its models.");
  const response = await request(`${SILKCOMPUTE_BASE_URL}/models`, { headers: { Authorization: `Bearer ${key}` }, redirect: "error", signal });
  if (!response.ok) { await response.body?.cancel().catch(() => {}); throw (response.status === 401 ? new KeyRejectedError("Silk Compute rejected the API key. Check it and try again.") : new Error(`Silk Compute could not list models (HTTP ${response.status}).`)); }
  const body = silkComputeListSchema.parse(await readJsonLimited(response, MAX_LIST_BYTES));
  // Anything but a plain number leaves the model unpriced, so a cost never reads as NaN. Cached input may be free.
  const perMillion = (value: string | undefined) => {
    const rate = value?.trim() ? Number(value) : NaN;
    return Number.isFinite(rate) && rate >= 0 ? rate * 1_000_000 : undefined;
  };
  const first = (id: string) => id === providerDefinitions.silkcompute.defaultModel ? 0 : 1;
  return body.data.map(({ id, pricing }) => {
    const input = perMillion(pricing?.prompt), output = perMillion(pricing?.completion);
    const cachedInput = perMillion(pricing?.input_cache_read ?? pricing?.prompt);
    return { id, label: id, ...(input && output && cachedInput !== undefined ? { prices: { input, cachedInput, output } } : {}) };
  }).sort((a, b) => first(a.id) - first(b.id));
}

/** A Silk Compute model's prices for this key, when they can be read. */
export async function silkComputePrices(key: string | undefined, model: string): Promise<SilkComputeModelInfo["prices"]> {
  return silkComputeCatalog(key).then(models => models.find(item => item.id === model)?.prices).catch(() => undefined);
}

const liteLLMInfoSchema = z.object({ data: z.array(z.object({
  model_name: z.string(),
  model_info: z.object({
    mode: z.string().nullish(),
    supports_function_calling: z.boolean().nullish(),
    input_cost_per_token: z.number().nullish(),
    output_cost_per_token: z.number().nullish(),
    cache_read_input_token_cost: z.number().nullish(),
  }).passthrough().nullish(),
}).passthrough()) });
export interface LiteLLMModelInfo extends ProviderModel { prices?: { input: number; cachedInput: number; output: number } }
/** LiteLLM modes that answer a chat request. A model LiteLLM has no metadata for reports no mode and stays listed. */
const LITELLM_CHAT_MODES = new Set(["chat", "responses"]);

/**
 * A LiteLLM proxy's models from GET {baseUrl}/model/info, which lists only the models the key may use and,
 * unlike /models, says what each one is: embedding, image, speech and other non-chat routes are left out, and
 * so are models LiteLLM knows cannot call tools (scans and pentests need them). Wildcard routes such as
 * `openai/*` are not a model to pick. Each model carries the price the proxy charges (USD per token in the
 * response, per million here), so cost estimates and spend limits apply.
 */
export async function liteLLMCatalog(endpoint: CustomEndpoint, key: string | undefined, request: NonNullable<ModelListOptions["request"]> = fetch, signal: AbortSignal = AbortSignal.timeout(20_000)): Promise<LiteLLMModelInfo[]> {
  const send = endpointRequest(endpoint, request);
  const response = await send(`${endpoint.baseUrl.replace(/\/$/, "")}/model/info`, { headers: { Authorization: `Bearer ${key ?? ""}` }, redirect: "error", signal })
    .catch(() => { throw new Error(`${endpoint.name} could not be reached. Check the URL.`); });
  if (!response.ok) { await response.body?.cancel().catch(() => {});
    throw (response.status === 401 ? new KeyRejectedError(`${endpoint.name} rejected the API key.`) : new Error(`${endpoint.name} could not list models (HTTP ${response.status}). Type the model ID instead.`)); }
  const body = liteLLMInfoSchema.safeParse(await readJsonLimited(response, MAX_LIST_BYTES).catch(() => null));
  if (!body.success) throw new Error(`${endpoint.name} did not return a model list. Type the model ID instead.`);
  // Free or unpriced models stay unpriced, as with Silk Compute, so a spend limit never reads a missing price as $0.
  const perMillion = (value: number | null | undefined) => typeof value === "number" && Number.isFinite(value) && value >= 0 ? value * 1_000_000 : undefined;
  const seen = new Set<string>();
  // One name can have several deployments behind it; it is one model to pick.
  return body.data.data.flatMap(({ model_name: id, model_info: info }) => {
    if (seen.has(id) || id.includes("*")) return [];
    if (info?.mode && !LITELLM_CHAT_MODES.has(info.mode)) return [];
    if (info?.supports_function_calling === false) return [];
    seen.add(id);
    const input = perMillion(info?.input_cost_per_token), output = perMillion(info?.output_cost_per_token);
    const cachedInput = perMillion(info?.cache_read_input_token_cost ?? info?.input_cost_per_token);
    return [{ id, label: id, ...(input && output && cachedInput !== undefined ? { prices: { input, cachedInput, output } } : {}) }];
  }).sort((a, b) => a.id.localeCompare(b.id));
}

/** A LiteLLM model's prices on this proxy for this key, when they can be read. */
export async function liteLLMPrices(endpoint: CustomEndpoint, key: string | undefined, model: string): Promise<LiteLLMModelInfo["prices"]> {
  return liteLLMCatalog(endpoint, key).then(models => models.find(item => item.id === model)?.prices).catch(() => undefined);
}

const AIMLAPI_HOST = "api.aimlapi.com";

function endpointHost(endpoint: CustomEndpoint): string {
  try { return new URL(endpoint.baseUrl).hostname.toLowerCase(); } catch { return ""; }
}

/** GET {baseUrl}/models on the custom endpoint (OpenAI's list shape). */
/**
 * Some providers list their models to anyone, so a working model list does not prove the key.
 * Those that have a key-check endpoint are asked directly (OpenRouter: GET /key,
 * AI/ML API: GET /v1/billing/balance; both return 401 for a bad key).
 */
export async function checkEndpointKey(endpoint: CustomEndpoint, key: string, request: NonNullable<ModelListOptions["request"]> = fetch): Promise<void> {
  const host = endpointHost(endpoint);
  const url = host === AIMLAPI_HOST ? `https://${AIMLAPI_HOST}/v1/billing/balance`
    : isOpenCodeGoEndpoint(endpoint.baseUrl) ? "https://opencode.ai/inference/go/v1/usage"
    : host === "openrouter.ai" || host.endsWith(".openrouter.ai") ? `${endpoint.baseUrl.replace(/\/$/, "")}/key`
    : undefined;
  if (!url) return;
  const response = await request(url, { headers: { Authorization: `Bearer ${key}` }, redirect: "error", signal: AbortSignal.timeout(20_000) })
    .catch(() => undefined);
  if (!response) return; // unreachable now: the model list already reached it, so don't block on this
  await response.body?.cancel().catch(() => {});
  if (isOpenCodeGoEndpoint(endpoint.baseUrl) && response.status === 403) throw new KeyRejectedError("OpenCode Go access is not enabled for this API key. Check the subscription and key permissions.");
  if (response.status === 401 || response.status === 403) throw new KeyRejectedError(`${endpoint.name} rejected the API key.`);
}

async function customModels(endpoint: CustomEndpoint | undefined, key: string | undefined, request: NonNullable<ModelListOptions["request"]>, signal: AbortSignal): Promise<ProviderModel[]> {
  if (!endpoint) throw new Error("Set up the custom endpoint to list its models.");
  if (endpoint.auth !== "none" && !key) throw new Error(`Add the API key for ${endpoint.name} to list its models.`);
  if (isLiteLLMEndpoint(endpoint)) return (await liteLLMCatalog(endpoint, key, request, signal)).map(({ id, label }) => ({ id, label }));
  const send = endpointRequest(endpoint, request);
  const aimlapi = endpointHost(endpoint) === AIMLAPI_HOST;
  const openCodeGo = isOpenCodeGoEndpoint(endpoint.baseUrl);
  const gemini = endpointHost(endpoint) === "generativelanguage.googleapis.com" && new URL(endpoint.baseUrl).pathname.replace(/\/$/, "") === "/v1beta/openai";
  const modelsUrl = openCodeGo ? "https://opencode.ai/inference/go/v1/models" : `${endpoint.baseUrl.replace(/\/$/, "")}/models${aimlapi ? "?include=all" : ""}`;
  const response = await send(modelsUrl, { headers: { Authorization: `Bearer ${key ?? ""}` }, redirect: "error", signal })
    .catch(() => { throw new Error(`${endpoint.name} could not be reached. Check the URL.`); });
  // A 403 on the list is not proof the key is bad: some endpoints serve models but deny listing them.
  if (!response.ok) { await response.body?.cancel().catch(() => {});
    throw (response.status === 401 ? new KeyRejectedError(`${endpoint.name} rejected the API key.`) : new Error(`${endpoint.name} could not list models (HTTP ${response.status}). Type the model ID instead.`)); }
  const model = z.object({ id: z.string(), name: z.string().optional(), display_name: z.string().optional(), type: z.string().optional(), created: z.number().optional() }).passthrough();
  const body = z.union([z.object({ data: z.array(model) }), z.array(model)]).safeParse(await readJsonLimited(response, MAX_LIST_BYTES).catch(() => null));
  if (!body.success) throw new Error(`${endpoint.name} did not return a model list. Type the model ID instead.`);
  const listed = Array.isArray(body.data) ? body.data : body.data.data;
  if (openCodeGo) {
    const chat = z.object({ capabilities: z.object({ tools: z.object({ supported: z.literal(true) }) }) }).passthrough();
    return listed.flatMap(item => item.type === "chat" && chat.safeParse(item).success
      ? [{ id: item.id, label: item.name || item.id }]
      : []).sort((a, b) => a.label.localeCompare(b.label));
  }
  if (gemini) {
    // Google's OpenAI-compatible catalog prefixes IDs with `models/`, while
    // Chat Completions takes the bare Gemini ID. The catalog also includes
    // image, speech, embedding and other models that cannot review source.
    const nonChat = /(?:image|audio|live|transcribe|tts|embedding|decision|banana|robotics|computer-use|omni)/;
    return listed.flatMap(item => {
      const id = item.id.replace(/^models\//, "");
      return id.startsWith("gemini-") && !nonChat.test(id)
        ? [{ id, label: item.display_name || id }]
        : [];
    }).sort((a, b) => Number(b.id === "gemini-4-neon") - Number(a.id === "gemini-4-neon") || a.id.localeCompare(b.id));
  }
  if (aimlapi) {
    // Catalog rows for other API types can have different metadata shapes. Inspect
    // each chat row independently so one malformed entry cannot hide the list.
    const details = z.object({ capabilities: z.array(z.string()), info: z.object({ name: z.string().optional() }).nullable().optional() }).passthrough();
    return listed.flatMap(item => {
      if (item.type !== "openai/chat-completions") return [];
      const parsed = details.safeParse(item);
      if (!parsed.success || !parsed.data.capabilities.includes("tools")) return [];
      return [{ id: item.id, label: parsed.data.info?.name || item.id }];
    }).sort((a, b) => a.id.localeCompare(b.id));
  }
  const host = endpointHost(endpoint);
  const together = ["together.xyz", "together.ai"].some(domain => host === domain || host.endsWith(`.${domain}`));
  const choices = listed.filter(item => !together || !item.type || item.type === "chat");
  // Together's catalog also includes old chat models that no longer have a serverless route.
  // Put a current, verified serverless model first so an untouched picker can run a scan.
  // Keep the rest available for accounts with dedicated endpoints and explicit selections.
  if (together) choices.sort((a, b) =>
    Number(b.id === "deepseek-ai/DeepSeek-V4.1-Flash-1214") - Number(a.id === "deepseek-ai/DeepSeek-V4.1-Flash-1214") ||
    (b.created ?? 0) - (a.created ?? 0) || a.id.localeCompare(b.id));
  else choices.sort((a, b) => a.id.localeCompare(b.id));
  return choices.map(item => ({ id: item.id, label: together ? item.display_name || item.id : item.id }));
}

async function inTempDirectory<T>(run: (cwd: string) => Promise<T>): Promise<T> {
  const directory = await mkdtemp(join(tmpdir(), "openhack-models-"));
  try { return await run(directory); } finally { await rm(directory, { recursive: true, force: true }); }
}

/** The model catalog of the signed-in Codex CLI (`codex debug models`), in Codex's own order. */
async function codexModels(runner: CliRunner, signal: AbortSignal): Promise<ProviderModel[]> {
  const result = await inTempDirectory(cwd => runner({ command: "codex", args: ["--no-daemon", "debug", "models"], cwd, env: subscriptionEnvironment(), signal, timeoutMs: 20_000 }))
    .catch(() => { throw new Error("Codex could not list its models. Check that Codex is installed and signed in."); });
  if (result.exitCode !== 0) throw new Error("Codex could not list its models. Update Codex and check that it is signed in.");
  let parsed: unknown;
  try { parsed = JSON.parse(result.stdout); } catch { throw new Error("Codex returned a model list OpenHack could not read."); }
  const catalog = z.object({ models: z.array(z.object({ slug: z.string(), display_name: z.string().optional(), visibility: z.string().optional(), priority: z.number().optional() }).passthrough()) }).safeParse(parsed);
  if (!catalog.success) throw new Error("Codex returned a model list OpenHack could not read.");
  return catalog.data.models.filter(model => model.visibility === undefined || model.visibility === "list")
    .sort((a, b) => (a.priority ?? 1e9) - (b.priority ?? 1e9))
    .map(model => ({ id: model.slug, label: model.display_name || model.slug }));
}

const claudeCatalogSchema = z.object({
  fetchedAt: z.number().optional(),
  catalog: z.object({ config: z.object({ models: z.array(z.object({ id: z.string(), name: z.string().optional() }).passthrough()) }) }),
});

/**
 * Claude Code's model picker for the signed-in account. Claude Code keeps it
 * in <config>/cache/model-catalog/<org>-<account>-cc.json (no secrets: model
 * IDs, names and sections). The newest account file wins, in Claude Code's
 * own order (its main picker first, then older versions).
 */
async function claudeCodeCatalog(configDir: string): Promise<ProviderModel[]> {
  const directory = join(configDir, "cache", "model-catalog");
  const names = (await readdir(directory).catch(() => [])).filter(name => name.endsWith("-cc.json") && !name.startsWith("published-"));
  let best: { fetchedAt: number; models: ProviderModel[] } | undefined;
  for (const name of names) {
    const file = Bun.file(join(directory, name));
    if (file.size > 2 * 1024 * 1024) continue;
    const parsed = claudeCatalogSchema.safeParse(await file.json().catch(() => null));
    if (!parsed.success) continue;
    const models = parsed.data.catalog.config.models.filter(model => /^claude-[a-z0-9.-]+$/.test(model.id)).map(model => ({ id: model.id, label: model.name || model.id }));
    const fetchedAt = parsed.data.fetchedAt ?? 0;
    if (models.length && (!best || fetchedAt > best.fetchedAt)) best = { fetchedAt, models };
  }
  return best?.models ?? [];
}

/**
 * Claude Code has no model list command. Use the account's model picker it
 * caches; without one, the aliases its --help names ("opus", "sonnet", ...),
 * which it resolves to the newest model the plan can use.
 */
async function claudeCodeModels(runner: CliRunner, signal: AbortSignal, configDir: string): Promise<ProviderModel[]> {
  const catalog = await claudeCodeCatalog(configDir);
  if (catalog.length) return catalog;
  const result = await inTempDirectory(cwd => runner({ command: "claude", args: ["--help"], cwd, env: subscriptionEnvironment(), signal, timeoutMs: 15_000 }))
    .catch(() => { throw new Error("Claude Code could not be reached. Check that it is installed."); });
  const help = result.stdout.replace(/\s+/g, " ");
  const example = help.match(/--model <model>.*?\(e\.g\.([^)]*)\)/i)?.[1] ?? "";
  const aliases = [...example.matchAll(/'([a-z][a-z0-9-]*)'/g)].map(match => match[1]!);
  const names = [...new Set([...aliases, "opus", "sonnet", "haiku"])];
  return names.map(alias => ({ id: alias, label: `${alias.charAt(0).toUpperCase()}${alias.slice(1)} (latest)` }));
}
