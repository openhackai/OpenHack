import { afterEach, expect, test } from "bun:test";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { KeyRejectedError, listProviderModels, liteLLMCatalog, liteLLMPrices, morphPrices, silkComputeCatalog } from "../../src/providers/models";
import type { CliRequest } from "../../src/providers/cli-process";
import { LocalWorkspace } from "../../src/core/workspace";

const directories: string[] = [];
afterEach(async () => { await Promise.all(directories.splice(0).map(directory => rm(directory, { recursive: true, force: true }))); });

test("OpenAI lists chat models newest first and leaves out non-chat models", async () => {
  const models = await listProviderModels("openai", { key: "sk-test", request: async (url, init) => {
    expect(url).toBe("https://api.openai.com/v1/models");
    expect(new Headers(init.headers).get("authorization")).toBe("Bearer sk-test");
    return Response.json({ data: [
      { id: "gpt-old", created: 1 }, { id: "gpt-new", created: 3 }, { id: "text-embedding-3-large", created: 4 },
      { id: "gpt-realtime", created: 5 }, { id: "o4-mini", created: 2 }, { id: "dall-e-3", created: 6 },
    ] });
  } });
  expect(models.map(model => model.id)).toEqual(["gpt-new", "o4-mini", "gpt-old"]);
});

test("Morph lists the key's own models, named from the catalog, including ones the catalog leaves out", async () => {
  const text = (tools: boolean) => [{ type: "text", supported_parameters: tools ? { tools: {} } : { temperature: {} } }];
  const seen: string[] = [];
  const models = await listProviderModels("morph", { key: "mk-test", request: async (url, init) => {
    seen.push(url);
    if (url === "https://morphllm.com/api/models/json") return Response.json({ data: [
      { id: "morph-ergo", name: "Morph: Amazon Ergo", output_modalities: text(true) },
      { id: "morph-kimik3", name: "Morph: Kimi K3", output_modalities: text(true) },
      { id: "morph-v3-fast", name: "Morph: v3 Fast Apply", output_modalities: text(false) },
      { id: "morph-speech", name: "Morph: Speech", output_modalities: text(false) },
    ] });
    expect(url).toBe("https://api.morphllm.com/v1/models");
    expect(new Headers(init.headers).get("authorization")).toBe("Bearer mk-test");
    return Response.json({ data: [
      { id: "morph-v3-fast" }, { id: "morph-ergo" }, { id: "morph-ergo-abliterated" }, { id: "morph-compactor" },
      { id: "morph-kimik3-fast" }, { id: "morph-speech-live" }, { id: "kimi-latest" }, { id: "morph-ergo" },
    ] });
  } });
  expect(seen).toContain("https://api.morphllm.com/v1/models");
  expect(models).toEqual([
    { id: "morph-ergo", label: "Amazon Ergo" },
    { id: "morph-ergo-abliterated", label: "Amazon Ergo Abliterated" },
    { id: "morph-kimik3-fast", label: "Kimi K3 Fast" },
    { id: "kimi-latest", label: "kimi-latest" },
  ]);
});

test("Morph still lists the key's models when the public catalog is unavailable", async () => {
  const models = await listProviderModels("morph", { key: "mk-test", request: async (url) =>
    url.startsWith("https://morphllm.com") ? new Response("down", { status: 503 }) : Response.json({ data: [{ id: "morph-ergo-abliterated" }, { id: "morph-v3-large" }] }) });
  expect(models).toEqual([{ id: "morph-ergo-abliterated", label: "morph-ergo-abliterated" }]);
});

test("Silk Compute lists the key's models, default first, with the prices that key pays", async () => {
  const request = async (url: string, init: RequestInit) => {
    expect(url).toBe("https://api.silkcompute.com/v1/models");
    expect(new Headers(init.headers).get("authorization")).toBe("Bearer sk-test");
    return Response.json({ object: "list", data: [
      { id: "glm-5.3-uncensored", context_length: 1048576, pricing: { prompt: "0.000001", completion: "0.000003", input_cache_read: "0.0000002" } },
      { id: "deepseek-v4.1-flash-1214-uncensored", pricing: { prompt: "0.0000005", completion: "0.000002" } },
      { id: "bad-price-model", pricing: { prompt: "0.000001", completion: "contact sales" } },
      { id: "free-cache-model", pricing: { prompt: "0.000001", completion: "0.000002", input_cache_read: "0" } },
      { id: "unpriced-model" },
    ] });
  };
  expect(await listProviderModels("silkcompute", { key: "sk-test", request })).toEqual([
    { id: "deepseek-v4.1-flash-1214-uncensored", label: "deepseek-v4.1-flash-1214-uncensored" },
    { id: "glm-5.3-uncensored", label: "glm-5.3-uncensored" },
    { id: "bad-price-model", label: "bad-price-model" },
    { id: "free-cache-model", label: "free-cache-model" },
    { id: "unpriced-model", label: "unpriced-model" },
  ]);
  const prices = new Map((await silkComputeCatalog("sk-test", request)).map(model => [model.id, model.prices]));
  expect(prices.get("glm-5.3-uncensored")!.input).toBeCloseTo(1);
  expect(prices.get("glm-5.3-uncensored")!.cachedInput).toBeCloseTo(0.2);
  expect(prices.get("glm-5.3-uncensored")!.output).toBeCloseTo(3);
  // Without a cached price, cached input counts at the full input price.
  expect(prices.get("deepseek-v4.1-flash-1214-uncensored")!.cachedInput).toBeCloseTo(0.5);
  expect(prices.get("bad-price-model")).toBeUndefined();
  expect(prices.get("free-cache-model")!.cachedInput).toBe(0);
  expect(prices.get("unpriced-model")).toBeUndefined();
});

test("Silk Compute rejects a bad key without echoing the response, and needs one to list models", async () => {
  const refused = await listProviderModels("silkcompute", { key: "bad", request: async () => new Response("secret detail", { status: 401 }) }).catch((failure: Error) => failure);
  expect(refused).toBeInstanceOf(KeyRejectedError);
  expect((refused as Error).message).toBe("Silk Compute rejected the API key. Check it and try again.");
  await expect(listProviderModels("silkcompute", {})).rejects.toThrow("Connect a Silk Compute API key");
});

test("Anthropic lists models in its own order with display names; errors never echo the body", async () => {
  const models = await listProviderModels("anthropic", { key: "key", request: async () => Response.json({ data: [{ id: "claude-new", display_name: "Claude New" }, { id: "claude-old" }] }) });
  expect(models).toEqual([{ id: "claude-new", label: "Claude New" }, { id: "claude-old", label: "claude-old" }]);
  const failure = listProviderModels("anthropic", { key: "bad", request: async () => new Response("secret detail", { status: 401 }) });
  await expect(failure).rejects.toThrow("Anthropic rejected the API key. Check it and try again.");
  await expect(listProviderModels("openai", {})).rejects.toThrow("Connect an OpenAI API key");
});

test("Codex lists its visible catalog by priority; Claude Code lists the aliases its help names", async () => {
  const calls: CliRequest[] = [];
  const runner = async (request: CliRequest) => {
    calls.push(request);
    if (request.command === "codex") return { exitCode: 0, stderr: "", stdout: JSON.stringify({ models: [
      { slug: "second", display_name: "Second", visibility: "list", priority: 2 },
      { slug: "hidden", visibility: "hide", priority: 0 },
      { slug: "first", display_name: "First", visibility: "list", priority: 1 },
    ] }) };
    return { exitCode: 0, stderr: "", stdout: "  --model <model>   Model for the current session. Use an\n   alias for the latest model (e.g.\n   'fable', 'opus', or 'sonnet') or a model's full name." };
  };
  expect(await listProviderModels("codex", { runner })).toEqual([{ id: "first", label: "First" }, { id: "second", label: "Second" }]);
  expect(calls[0]!.args).toEqual(["--no-daemon", "debug", "models"]);
  const empty = await mkdtemp(join(tmpdir(), "openhack-claude-config-"));
  directories.push(empty);
  expect((await listProviderModels("claude-code", { runner, claudeConfigDir: empty })).map(model => model.id)).toEqual(["fable", "opus", "sonnet", "haiku"]);
  expect(calls[1]!.env.ANTHROPIC_API_KEY).toBeUndefined();
});

test("Claude Code lists the signed-in account's model picker with exact IDs, newest account file first", async () => {
  const config = await mkdtemp(join(tmpdir(), "openhack-claude-config-"));
  directories.push(config);
  const catalog = join(config, "cache", "model-catalog");
  await mkdir(catalog, { recursive: true });
  const file = (fetchedAt: number, models: { id: string; name?: string }[]) => JSON.stringify({ version: 2, fetchedAt, catalog: { config: { models } } });
  await writeFile(join(catalog, "old-org-old-account-cc.json"), file(1, [{ id: "claude-old-1", name: "Old 1" }]));
  await writeFile(join(catalog, "org-account-cc.json"), file(2, [{ id: "claude-opus-5-5", name: "Opus 5.5" }, { id: "claude-opus-4-8", name: "Opus 4.8" }, { id: "bad id" }]));
  await writeFile(join(catalog, "published-abc.json"), "{}");
  const runner = async () => { throw new Error("The catalog is enough; the CLI is not run."); };
  expect(await listProviderModels("claude-code", { runner, claudeConfigDir: config })).toEqual([
    { id: "claude-opus-5-5", label: "Opus 5.5" },
    { id: "claude-opus-4-8", label: "Opus 4.8" },
  ]);
});

test("each provider keeps its own model; the default provider's model follows the switch", async () => {
  const home = await mkdtemp(join(tmpdir(), "openhack-models-settings-"));
  directories.push(home);
  const workspace = new LocalWorkspace({ home, clientFactory: () => ({ run: async () => { throw new Error("unused"); } }) });
  await workspace.updateSettings({ provider: "codex", model: "gpt-codex" });
  await workspace.updateSettings({ models: { "claude-code": "opus" } });
  const switched = await workspace.updateSettings({ provider: "claude-code" });
  expect(switched.model).toBe("opus");
  expect(switched.models).toMatchObject({ codex: "gpt-codex", "claude-code": "opus" });
  const back = await workspace.updateSettings({ provider: "codex" });
  expect(back.model).toBe("gpt-codex");
  await workspace.shutdown();
});

test("a custom endpoint that denies listing models (403) does not count as a rejected key; 401 does", async () => {
  const { KeyRejectedError } = await import("../../src/providers/models");
  const endpoint = { id: "e1", name: "Gateway", baseUrl: "https://gateway.example.com/v1", api: "chat_completions" as const, auth: "bearer" as const, header: "" };
  const denied = listProviderModels("custom:e1", { endpoint, key: "k", request: async () => new Response("no", { status: 403 }) });
  await expect(denied).rejects.toThrow("could not list models (HTTP 403)");
  await denied.catch(error => expect(error).not.toBeInstanceOf(KeyRejectedError));
  const refused = listProviderModels("custom:e1", { endpoint, key: "k", request: async () => new Response("no", { status: 401 }) });
  await refused.catch(error => expect(error).toBeInstanceOf(KeyRejectedError));
});

test("Together's array model list shows chat models with their display names", async () => {
  const endpoint = { id: "t", name: "Together AI", baseUrl: "https://api.together.xyz/v1", api: "chat_completions" as const, auth: "bearer" as const, header: "" };
  const models = await listProviderModels("custom:t", { endpoint, key: "fixture-key", request: async (url, init) => {
    expect(url).toBe("https://api.together.xyz/v1/models");
    expect(new Headers(init.headers).get("authorization")).toBe("Bearer fixture-key");
    return Response.json([
      { id: "org/Chat-B", display_name: "Chat B", type: "chat" },
      { id: "org/Embedding", type: "embedding" },
      { id: "org/Chat-A", type: "chat" },
    ]);
  } });
  expect(models).toEqual([{id: "org/Chat-A", label: "org/Chat-A"}, {id: "org/Chat-B", label: "Chat B"}]);
});

test("Together offers a working serverless model before old preview models", async () => {
  const endpoint = { id: "t", name: "Together AI", baseUrl: "https://api.together.xyz/v1", api: "chat_completions" as const, auth: "bearer" as const, header: "" };
  const models = await listProviderModels("custom:t", { endpoint, key: "fixture-key", request: async () => Response.json([
    { id: "agentica-org/DeepCoder-14B-Preview", type: "chat", created: 1746765219 },
    { id: "deepseek-ai/DeepSeek-V4.1-Flash-1214", type: "chat", created: 1774480496 },
    { id: "org/Newer", type: "chat", created: 1780000000 },
  ]) });
  expect(models.map(model => model.id)).toEqual([
    "deepseek-ai/DeepSeek-V4.1-Flash-1214", "org/Newer", "agentica-org/DeepCoder-14B-Preview",
  ]);
});

test("custom endpoints still accept an OpenAI-shaped model list", async () => {
  const endpoint = { id: "g", name: "Gateway", baseUrl: "https://gateway.example.com/v1", api: "chat_completions" as const, auth: "bearer" as const, header: "" };
  expect(await listProviderModels("custom:g", { endpoint, key: "fixture-key", request: async () => Response.json({data: [{id: "gateway-model"}]}) }))
    .toEqual([{id: "gateway-model", label: "gateway-model"}]);
});

test("provider-specific metadata on one row does not reject another custom endpoint's catalog", async () => {
  const endpoint = { id: "g", name: "Gateway", baseUrl: "https://gateway.example.com/v1", api: "chat_completions" as const, auth: "bearer" as const, header: "" };
  const models = await listProviderModels("custom:g", { endpoint, key: "fixture-key", request: async () => Response.json({ data: [
    { id: "valid" },
    { id: "object-capabilities", capabilities: { tools: true } },
    { id: "null-info", info: null },
  ] }) });
  expect(models).toEqual([
    { id: "null-info", label: "null-info" },
    { id: "object-capabilities", label: "object-capabilities" },
    { id: "valid", label: "valid" },
  ]);
});

const liteLLM = { id: "l", name: "LiteLLM", baseUrl: "http://localhost:4000/v1", api: "chat_completions" as const, auth: "bearer" as const, header: "" };
const liteLLMInfo = { data: [
  { model_name: "claude-sonnet", model_info: { mode: "chat", supports_function_calling: true, input_cost_per_token: 3e-6, output_cost_per_token: 1.5e-5, cache_read_input_token_cost: 3e-7 } },
  { model_name: "claude-sonnet", model_info: { mode: "chat", supports_function_calling: true, input_cost_per_token: 3e-6, output_cost_per_token: 1.5e-5 } },
  { model_name: "gpt-mini", model_info: { mode: "responses", supports_function_calling: true, input_cost_per_token: 4e-7, output_cost_per_token: 1.6e-6 } },
  { model_name: "my-finetune", model_info: { mode: null, supports_function_calling: null, input_cost_per_token: null, output_cost_per_token: null } },
  { model_name: "free-local", model_info: { mode: "chat", supports_function_calling: true, input_cost_per_token: 0, output_cost_per_token: 0 } },
  { model_name: "no-tools", model_info: { mode: "chat", supports_function_calling: false, input_cost_per_token: 1e-6, output_cost_per_token: 2e-6 } },
  { model_name: "text-embedding", model_info: { mode: "embedding", input_cost_per_token: 2e-8, output_cost_per_token: 0 } },
  { model_name: "image-gen", model_info: { mode: "image_generation", supports_function_calling: true } },
  { model_name: "openai/*", model_info: { mode: "chat", supports_function_calling: true } },
  { model_name: "no-info" },
] };

test("LiteLLM lists the key's tool-capable chat models from /model/info, once per name", async () => {
  const models = await listProviderModels("custom:l", { endpoint: liteLLM, key: "sk-proxy", request: async (url, init) => {
    expect(url).toBe("http://localhost:4000/v1/model/info");
    expect(new Headers(init.headers).get("authorization")).toBe("Bearer sk-proxy");
    expect(init.redirect).toBe("error");
    return Response.json(liteLLMInfo);
  } });
  expect(models).toEqual([
    { id: "claude-sonnet", label: "claude-sonnet" },
    { id: "free-local", label: "free-local" },
    { id: "gpt-mini", label: "gpt-mini" },
    { id: "my-finetune", label: "my-finetune" },
    { id: "no-info", label: "no-info" },
  ]);
});

test("LiteLLM models carry the proxy's prices per million tokens; unpriced and free models stay unpriced", async () => {
  const prices = new Map((await liteLLMCatalog(liteLLM, "sk-proxy", async () => Response.json(liteLLMInfo))).map(model => [model.id, model.prices]));
  expect(prices.get("claude-sonnet")!.input).toBeCloseTo(3);
  expect(prices.get("claude-sonnet")!.cachedInput).toBeCloseTo(0.3);
  expect(prices.get("claude-sonnet")!.output).toBeCloseTo(15);
  expect(prices.get("gpt-mini")!.cachedInput).toBeCloseTo(0.4);
  expect(prices.get("my-finetune")).toBeUndefined();
  expect(prices.get("free-local")).toBeUndefined();
  expect(await liteLLMPrices(liteLLM, "sk-proxy", "missing-model")).toBeUndefined();
});

test("LiteLLM sends the key in the endpoint's own header and reports a refused key", async () => {
  const headerAuth = { ...liteLLM, baseUrl: "https://proxy.example.com/", auth: "header" as const, header: "x-litellm-api-key" };
  const models = await listProviderModels("custom:l", { endpoint: headerAuth, key: "sk-proxy", request: async (url, init) => {
    expect(url).toBe("https://proxy.example.com/model/info");
    const headers = new Headers(init.headers);
    expect(headers.get("x-litellm-api-key")).toBe("sk-proxy");
    expect(headers.get("authorization")).toBeNull();
    return Response.json({ data: [{ model_name: "gpt-mini", model_info: { mode: "chat", supports_function_calling: true } }] });
  } });
  expect(models).toEqual([{ id: "gpt-mini", label: "gpt-mini" }]);
  const refused = await listProviderModels("custom:l", { endpoint: liteLLM, key: "bad", request: async () => new Response("secret detail", { status: 401 }) }).catch((failure: Error) => failure);
  expect(refused).toBeInstanceOf(KeyRejectedError);
});

test("an endpoint not saved as LiteLLM keeps the plain /models list", async () => {
  const endpoint = { ...liteLLM, name: "Ollama", baseUrl: "http://localhost:11434/v1" };
  const models = await listProviderModels("custom:l", { endpoint, key: "k", request: async url => {
    expect(url).toBe("http://localhost:11434/v1/models");
    return Response.json({ data: [{ id: "llama" }] });
  } });
  expect(models).toEqual([{ id: "llama", label: "llama" }]);
});

const aimlapi = { id: "a", name: "AI/ML API", baseUrl: "https://api.aimlapi.com/v1", api: "chat_completions" as const, auth: "bearer" as const, header: "" };

test("AI/ML API shows only tool-capable Chat Completions models with catalog names", async () => {
  const models = await listProviderModels("custom:a", { endpoint: aimlapi, key: "test-key", request: async (url, init) => {
    expect(url).toBe("https://api.aimlapi.com/v1/models?include=all");
    expect(new Headers(init.headers).get("authorization")).toBe("Bearer test-key");
    return Response.json({ data: [
      { id: "chat-z", type: "openai/chat-completions", capabilities: ["tools"], info: { name: "Z Chat" } },
      { id: "chat-a", type: "openai/chat-completions", capabilities: ["tools", "streaming"], info: { name: "A Chat" } },
      { id: "no-tools", type: "openai/chat-completions", capabilities: ["streaming"] },
      { id: "bad-capabilities", type: "openai/chat-completions", capabilities: { tools: true } },
      { id: "null-info", type: "openai/chat-completions", capabilities: ["tools"], info: null },
      { id: "image", type: "openai/image-generations", capabilities: ["tools"] },
      { id: "unknown", capabilities: ["tools"] },
    ] });
  } });
  expect(models).toEqual([{ id: "chat-a", label: "A Chat" }, { id: "chat-z", label: "Z Chat" }, { id: "null-info", label: "null-info" }]);
  const lookalike = { ...aimlapi, baseUrl: "https://api.aimlapi.com.example/v1" };
  const other = await listProviderModels("custom:a", { endpoint: lookalike, key: "k", request: async url => {
    expect(url).toBe("https://api.aimlapi.com.example/v1/models");
    return Response.json({ data: [{ id: "image", type: "openai/image-generations" }] });
  } });
  expect(other).toEqual([{ id: "image", label: "image" }]);
});

test("AI/ML API checks the key on its balance endpoint without forwarding it to lookalike hosts", async () => {
  const { checkEndpointKey, KeyRejectedError } = await import("../../src/providers/models");
  const denied = checkEndpointKey(aimlapi, "bad-key", async (url, init) => {
    expect(url).toBe("https://api.aimlapi.com/v1/billing/balance");
    expect(new Headers(init.headers).get("authorization")).toBe("Bearer bad-key");
    expect(init.redirect).toBe("error");
    return new Response("secret body", { status: 401 });
  });
  await denied.catch(error => expect(error).toBeInstanceOf(KeyRejectedError));
  await expect(denied).rejects.toThrow("AI/ML API rejected the API key.");
  await checkEndpointKey(aimlapi, "good-key", async () => Response.json({ balance: 1 }));
  let asked = false;
  await checkEndpointKey({ ...aimlapi, baseUrl: "https://api.aimlapi.com.example/v1" }, "key", async () => {
    asked = true;
    return new Response(null, { status: 401 });
  });
  expect(asked).toBe(false);
});

test("AI/ML API appears as a branded hosted preset", async () => {
  const { PROVIDER_PRESETS, presetForUrl } = await import("../../web/src/provider-presets");
  const { brandMarks } = await import("../../web/src/components/provider-brand-marks");
  expect(PROVIDER_PRESETS).toContainEqual({ key: "aimlapi", brand: "aimlapi", label: "AI/ML API", baseUrl: "https://api.aimlapi.com/v1" });
  expect(presetForUrl("https://API.aimlapi.com/v1/")?.key).toBe("aimlapi");
  expect(brandMarks.aimlapi?.title).toBe("AI/ML API");
});

test("Perplexity Orchestrator preset lists models from the Orchestrator endpoint", async () => {
  const { PROVIDER_PRESETS, presetForUrl } = await import("../../web/src/provider-presets");
  const { brandMarks } = await import("../../web/src/components/provider-brand-marks");
  const preset = PROVIDER_PRESETS.find((item) => item.key === "perplexity");
  expect(preset?.baseUrl).toBe("https://api.perplexity.ai/orchestrator/v1");
  expect(presetForUrl("https://API.PERPLEXITY.AI/orchestrator/v1/")?.key).toBe("perplexity");
  expect(brandMarks.perplexity?.title).toBe("Perplexity");
  expect(brandMarks.perplexity?.viewBox).toBe("0 0 30 32");
  const endpoint = { id: "p", name: "Perplexity Orchestrator", baseUrl: preset!.baseUrl, api: "chat_completions" as const, auth: "bearer" as const, header: "" };
  const models = await listProviderModels("custom:p", { endpoint, key: "test-key", request: async (url, init) => {
    expect(url).toBe("https://api.perplexity.ai/orchestrator/v1/models");
    expect(new Headers(init.headers).get("authorization")).toBe("Bearer test-key");
    return Response.json({ data: [{ id: "perplexity/glm-5.3-flash" }] });
  } });
  expect(models).toEqual([{ id: "perplexity/glm-5.3-flash", label: "perplexity/glm-5.3-flash" }]);
});

test("Google Gemini preset uses the OpenAI-compatible endpoint and official mark", async () => {
  const { PROVIDER_PRESETS, presetForUrl } = await import("../../web/src/provider-presets");
  const { BrandMark } = await import("../../web/src/components/provider-icons");
  const { createElement } = await import("react");
  const { renderToStaticMarkup } = await import("react-dom/server");
  const { readFile } = await import("node:fs/promises");
  const preset = PROVIDER_PRESETS.find((item) => item.key === "gemini");
  expect(preset?.baseUrl).toBe("https://generativelanguage.googleapis.com/v1beta/openai");
  expect(presetForUrl("https://GENERATIVELANGUAGE.GOOGLEAPIS.COM/v1beta/openai/")?.key).toBe("gemini");
  const endpoint = { id: "g", name: "Google Gemini", baseUrl: preset!.baseUrl, api: "chat_completions" as const, auth: "bearer" as const, header: "" };
  const models = await listProviderModels("custom:g", { endpoint, key: "test-key", request: async (url, init) => {
    expect(url).toBe("https://generativelanguage.googleapis.com/v1beta/openai/models");
    expect(new Headers(init.headers).get("authorization")).toBe("Bearer test-key");
    return Response.json({ data: [
      { id: "models/gemini-2.5-flash-image" },
      { id: "models/gemini-4-neon", display_name: "Gemini 4 Neon" },
      { id: "models/gemini-3.8-flash" },
      { id: "models/gemini-embedding-001" },
    ] });
  } });
  expect(models).toEqual([
    { id: "gemini-4-neon", label: "Gemini 4 Neon" },
    { id: "gemini-3.8-flash", label: "gemini-3.8-flash" },
  ]);
  expect(renderToStaticMarkup(createElement(BrandMark, { brand: "gemini" }))).toContain('href="/gemini.svg"');
  expect(await readFile(new URL("../../web/public/gemini.svg", import.meta.url), "utf8")).toContain('viewBox="0 0 65 65"');
});

test("OpenCode Go lists tool-capable chat models and checks Go entitlement", async () => {
  const { PROVIDER_PRESETS, presetForUrl } = await import("../../web/src/provider-presets");
  const { BrandMark } = await import("../../web/src/components/provider-icons");
  const { createElement } = await import("react");
  const { renderToStaticMarkup } = await import("react-dom/server");
  const { readFile } = await import("node:fs/promises");
  const { checkEndpointKey } = await import("../../src/providers/models");
  const preset = PROVIDER_PRESETS.find((item) => item.key === "opencode-go");
  expect(preset?.baseUrl).toBe("https://opencode.ai/inference/go/openai/v1");
  expect(preset?.label).toBe("OpenCode");
  expect(presetForUrl("https://OPENCODE.AI/inference/go/openai/v1/")?.key).toBe("opencode-go");
  const endpoint = { id: "g", name: "OpenCode Go", baseUrl: preset!.baseUrl, api: "chat_completions" as const, auth: "bearer" as const, header: "" };
  const models = await listProviderModels("custom:g", { endpoint, key: "test-key", request: async (url, init) => {
    expect(url).toBe("https://opencode.ai/inference/go/v1/models");
    expect(new Headers(init.headers).get("authorization")).toBe("Bearer test-key");
    return Response.json({ data: [
      { id: "tool-chat", name: "Tool Chat", type: "chat", capabilities: { tools: { supported: true } } },
      { id: "no-tools", type: "chat", capabilities: { tools: { supported: false } } },
      { id: "embedding", type: "embedding", capabilities: { tools: { supported: true } } },
    ] });
  } });
  expect(models).toEqual([{ id: "tool-chat", label: "Tool Chat" }]);
  const usage = async (url: string, init: RequestInit) => {
    expect(url).toBe("https://opencode.ai/inference/go/v1/usage");
    expect(new Headers(init.headers).get("authorization")).toBe("Bearer test-key");
    return Response.json({});
  };
  await checkEndpointKey(endpoint, "test-key", usage);
  await expect(checkEndpointKey(endpoint, "test-key", async () => new Response(null, { status: 401 }))).rejects.toBeInstanceOf(KeyRejectedError);
  await expect(checkEndpointKey(endpoint, "test-key", async () => new Response(null, { status: 403 }))).rejects.toThrow("OpenCode Go access is not enabled");
  expect(renderToStaticMarkup(createElement(BrandMark, { brand: "opencode" }))).toContain('href="/opencode.svg"');
  expect(await readFile(new URL("../../web/public/opencode.svg", import.meta.url), "utf8")).toContain('viewBox="0 0 512 512"');
});

test("an OpenRouter key is checked on its key endpoint, since its model list is public", async () => {
  const { checkEndpointKey, KeyRejectedError } = await import("../../src/providers/models");
  const openrouter = { id: "o", name: "OpenRouter", baseUrl: "https://openrouter.ai/api/v1", api: "chat_completions" as const, auth: "bearer" as const, header: "" };
  const seen: string[] = [];
  const bad = checkEndpointKey(openrouter, "sk-or-bad", async (url, init) => {
    seen.push(`${url} ${new Headers(init?.headers).get("authorization")}`);
    return new Response("{}", { status: 401 });
  });
  await bad.catch(error => expect(error).toBeInstanceOf(KeyRejectedError));
  await expect(bad).rejects.toThrow("OpenRouter rejected the API key.");
  expect(seen).toEqual(["https://openrouter.ai/api/v1/key Bearer sk-or-bad"]);
  await checkEndpointKey(openrouter, "sk-or-good", async () => Response.json({ data: { label: "k" } }));
  // Other endpoints are not asked.
  let asked = false;
  await checkEndpointKey({ ...openrouter, baseUrl: "https://api.groq.com/openai/v1" }, "k", async () => { asked = true; return new Response("", { status: 401 }); });
  expect(asked).toBe(false);
});

test("Morph models missing from the catalog are priced as the model they extend", () => {
  const kimi = { input: 1.324, cachedInput: 0.326, output: 9 };
  const fast = { input: 6, cachedInput: 0.6, output: 22.5 };
  const catalog = [
    { id: "morph-kimik3", label: "Kimi K3", tools: true, prices: kimi },
    { id: "morph-kimik3-fast", label: "Kimi K3 Fast", tools: true, prices: fast },
    { id: "morph-v3-fast", label: "v3 Fast Apply", tools: false },
  ];
  expect(morphPrices(catalog, "morph-kimik3")).toEqual(kimi);
  expect(morphPrices(catalog, "morph-kimik3-fast")).toEqual(fast);
  expect(morphPrices(catalog, "morph-kimik3-abliterated")).toEqual(kimi);
  expect(morphPrices(catalog, "morph-kimik3-fast-abliterated")).toEqual(fast);
  expect(morphPrices(catalog, "morph-v3-fast")).toBeUndefined();
  expect(morphPrices(catalog, "kimi-latest")).toBeUndefined();
});
