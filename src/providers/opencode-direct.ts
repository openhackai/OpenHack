import { readFile } from "node:fs/promises";
import { homedir } from "node:os";
import { join } from "node:path";

/**
 * Resolving an OpenCode model to a direct, OpenAI-compatible HTTPS endpoint.
 *
 * OpenCode stores the API keys the user already configured (OpenRouter, the OpenCode API, ...) in
 * its own `auth.json`, and every provider it routes to is reachable as an ordinary OpenAI-style
 * `/chat/completions` endpoint. Calling that endpoint directly, instead of shelling out to the
 * `opencode` CLI for each request, avoids the CLI's background server holding requests in flight
 * (which a provider counts against an in-flight budget until they settle), gives real HTTP status
 * codes, and runs the scan through OpenHack's own client and backoff.
 *
 * The key is read only to authenticate the request to the same provider the CLI would have used:
 * no new destination, no new egress. It is never logged, stored, or put in a report or a prompt.
 */

/** An OpenCode model id is `<provider>/<upstream model id>`, e.g. `openrouter/~openai/gpt-sol-latest`. */
export interface DirectEndpoint { provider: string; baseUrl: string; key: string; model: string; label: string }

/**
 * Base URLs for the providers OpenCode can route to, as OpenCode's own model registry lists them.
 * Only providers with a plain OpenAI-compatible `/chat/completions` surface belong here; a model
 * whose provider is not listed falls back to the CLI run, so this stays a safe allowlist.
 */
const KNOWN_BASES: Record<string, string> = {
  openrouter: "https://openrouter.ai/api/v1",
  opencode: "https://opencode.ai/inference/openai/v1",
};

/** Human labels for messages; only the provider segment, never the key. */
const LABELS: Record<string, string> = { openrouter: "OpenRouter", opencode: "OpenCode" };

type AuthEntry = { type?: string; key?: string };

/** OpenCode's credential file. Read-only; we take only the key for the provider the model names. */
function authPath(): string {
  const base = process.env.XDG_DATA_HOME?.trim() || join(homedir(), ".local", "share");
  return join(base, "opencode", "auth.json");
}

/** The provider segment and the upstream model id, split on the first slash. */
export function splitModel(modelId: string): { provider: string; model: string } | undefined {
  const slash = modelId.indexOf("/");
  if (slash <= 0 || slash === modelId.length - 1) return undefined;
  return { provider: modelId.slice(0, slash), model: modelId.slice(slash + 1) };
}

/**
 * The direct endpoint for an OpenCode model, or undefined when it cannot be resolved (unknown
 * provider, no stored API-key login, unreadable auth file) — in which case the caller runs the CLI.
 * Never throws for a missing key: a missing login is a normal "fall back to the CLI" signal.
 */
export async function resolveDirectEndpoint(modelId: string): Promise<DirectEndpoint | undefined> {
  const split = splitModel(modelId);
  if (!split) return undefined;
  const baseUrl = KNOWN_BASES[split.provider];
  if (!baseUrl) return undefined;

  let auth: Record<string, AuthEntry>;
  try { auth = JSON.parse(await readFile(authPath(), "utf8")) as Record<string, AuthEntry>; }
  catch { return undefined; }
  const entry = auth[split.provider];
  // Only a stored API key works for a direct call; an OAuth login (type !== "api") stays on the CLI.
  if (!entry || entry.type !== "api" || typeof entry.key !== "string" || !entry.key.trim()) return undefined;

  return { provider: split.provider, baseUrl, key: entry.key, model: split.model, label: LABELS[split.provider] ?? split.provider };
}
