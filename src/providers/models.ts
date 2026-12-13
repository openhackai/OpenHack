import { mkdtemp, readdir, rm } from "node:fs/promises";
import { homedir, tmpdir } from "node:os";
import { join } from "node:path";
import { z } from "zod";
import type { ProviderId, ProviderModel } from "../shared/providers";
import { runCli, subscriptionEnvironment, type CliRunner } from "./cli-process";

export interface ModelListOptions {
  /** API keys for the two API providers (effective credentials, never logged). */
  key?: string;
  request?: (url: string, init: RequestInit) => Promise<Response>;
  runner?: CliRunner;
  signal?: AbortSignal;
  /** Claude Code's configuration directory (CLAUDE_CONFIG_DIR, else ~/.claude). */
  claudeConfigDir?: string;
}

/** Models a provider offers this machine, newest or recommended first. Never echoes provider error bodies. */
export async function listProviderModels(provider: ProviderId, options: ModelListOptions = {}): Promise<ProviderModel[]> {
  const signal = AbortSignal.any([options.signal ?? new AbortController().signal, AbortSignal.timeout(20_000)]);
  const request = options.request ?? fetch;
  switch (provider) {
    case "openai": return openAIModels(options.key, request, signal);
    case "anthropic": return anthropicModels(options.key, request, signal);
    case "codex": return codexModels(options.runner ?? runCli, signal);
    case "claude-code": return claudeCodeModels(options.runner ?? runCli, signal, options.claudeConfigDir ?? process.env.CLAUDE_CONFIG_DIR ?? join(homedir(), ".claude"));
  }
}

/** Chat models from GET /v1/models; audio, image, embedding and other non-chat models are left out. */
async function openAIModels(key: string | undefined, request: NonNullable<ModelListOptions["request"]>, signal: AbortSignal): Promise<ProviderModel[]> {
  if (!key) throw new Error("Connect an OpenAI API key to list its models.");
  const response = await request("https://api.openai.com/v1/models", { headers: { Authorization: `Bearer ${key}` }, redirect: "error", signal });
  if (!response.ok) { await response.body?.cancel().catch(() => {}); throw new Error(response.status === 401 ? "OpenAI rejected the API key. Check it and try again." : `OpenAI could not list models (HTTP ${response.status}).`); }
  const body = z.object({ data: z.array(z.object({ id: z.string(), created: z.number().optional() }).passthrough()) }).parse(await response.json());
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
  if (!response.ok) { await response.body?.cancel().catch(() => {}); throw new Error(response.status === 401 ? "Anthropic rejected the API key. Check it and try again." : `Anthropic could not list models (HTTP ${response.status}).`); }
  const body = z.object({ data: z.array(z.object({ id: z.string(), display_name: z.string().optional() }).passthrough()) }).parse(await response.json());
  return body.data.map(model => ({ id: model.id, label: model.display_name || model.id }));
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
