import { afterEach, beforeEach, expect, test } from "bun:test";
import { mkdtemp, mkdir, writeFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { z } from "zod";
import { resolveDirectEndpoint, splitModel } from "../../src/providers/opencode-direct";
import { OpenCodeClient } from "../../src/providers/subscription";
import type { AgentOptions } from "../../src/harnesses/code-scanning/openai";

// A fake XDG_DATA_HOME so the resolver reads a fixture auth.json, never the machine's real one.
let home: string;
const savedXdg = process.env.XDG_DATA_HOME;
async function writeAuth(auth: Record<string, unknown>): Promise<void> {
  const dir = join(home, "opencode");
  await mkdir(dir, { recursive: true });
  await writeFile(join(dir, "auth.json"), JSON.stringify(auth));
}
beforeEach(async () => { home = await mkdtemp(join(tmpdir(), "openhack-ocdirect-")); process.env.XDG_DATA_HOME = home; });
afterEach(async () => { if (savedXdg === undefined) delete process.env.XDG_DATA_HOME; else process.env.XDG_DATA_HOME = savedXdg; await rm(home, { recursive: true, force: true }); });

test("a model id splits into its provider segment and the upstream model, on the first slash only", () => {
  expect(splitModel("openrouter/~openai/gpt-sol-latest")).toEqual({ provider: "openrouter", model: "~openai/gpt-sol-latest" });
  expect(splitModel("opencode/claude-haiku-5-5")).toEqual({ provider: "opencode", model: "claude-haiku-5-5" });
  expect(splitModel("noslash")).toBeUndefined();
  expect(splitModel("/leading")).toBeUndefined();
  expect(splitModel("trailing/")).toBeUndefined();
});

test("an API-key login resolves to the provider's OpenAI-compatible endpoint with its stored key", async () => {
  await writeAuth({ openrouter: { type: "api", key: "sk-or-test" }, opencode: { type: "api", key: "oc_sk_test" } });
  const openrouter = await resolveDirectEndpoint("openrouter/~openai/gpt-sol-latest");
  expect(openrouter).toEqual({ provider: "openrouter", baseUrl: "https://openrouter.ai/api/v1", key: "sk-or-test", model: "~openai/gpt-sol-latest", label: "OpenRouter" });
  const opencode = await resolveDirectEndpoint("opencode/claude-haiku-5-5");
  expect(opencode).toEqual({ provider: "opencode", baseUrl: "https://opencode.ai/inference/openai/v1", key: "oc_sk_test", model: "claude-haiku-5-5", label: "OpenCode" });
});

test("a subscription (OAuth) login does not resolve, so the scan falls back to the CLI that can use it", async () => {
  await writeAuth({ openrouter: { type: "oauth", access: "tok", refresh: "r" } });
  expect(await resolveDirectEndpoint("openrouter/~openai/gpt-sol-latest")).toBeUndefined();
});

test("an unlisted provider, a missing login, or a missing key all fall back to the CLI without throwing", async () => {
  await writeAuth({ opencode: { type: "api", key: "oc_sk_test" } });
  // Unlisted provider (no known OpenAI-compatible base).
  expect(await resolveDirectEndpoint("someprovider/model-x")).toBeUndefined();
  // Provider the model names has no stored login.
  expect(await resolveDirectEndpoint("openrouter/~x")).toBeUndefined();
  // Login present but the key is blank.
  await writeAuth({ openrouter: { type: "api", key: "   " } });
  expect(await resolveDirectEndpoint("openrouter/~x")).toBeUndefined();
});

test("an unreadable or absent auth file falls back to the CLI, never throwing", async () => {
  // No auth.json written at all.
  expect(await resolveDirectEndpoint("openrouter/~x")).toBeUndefined();
});

test("OpenCodeClient routes an API-key model through the direct endpoint, not the opencode CLI", async () => {
  await writeAuth({ openrouter: { type: "api", key: "sk-or-test" } });
  let hitUrl = "";
  let sentKey = "";
  const httpRequest = async (url: string, init: RequestInit): Promise<Response> => {
    hitUrl = url;
    sentKey = new Headers(init.headers).get("authorization") ?? "";
    return new Response(JSON.stringify({ choices: [{ finish_reason: "stop", message: { content: JSON.stringify({ summary: "Reviewed via direct endpoint." }) } }] }), { status: 200, headers: { "content-type": "application/json" } });
  };
  // The CLI runner must never be called for an API-key model; fail loudly if it is.
  const runner = async () => { throw new Error("CLI runner was used; expected the direct endpoint"); };
  const schema = z.object({ summary: z.string() });
  const options: AgentOptions<z.infer<typeof schema>> = { name: "Review", prompt: "Review the source.", schema, signal: new AbortController().signal, steps: 1, onUsage() {}, onEvent() {}, onTool() { return { source: "export const x = 1;" }; } };
  const client = new OpenCodeClient("openrouter/~openai/gpt-sol-latest", undefined, { runner, httpRequest });
  const result = await client.run(options);
  expect(result).toEqual({ summary: "Reviewed via direct endpoint." });
  expect(hitUrl).toBe("https://openrouter.ai/api/v1/chat/completions");
  // The stored key is sent as a bearer token to the provider, and nowhere else.
  expect(sentKey).toBe("Bearer sk-or-test");
});
