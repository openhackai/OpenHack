import { afterEach, expect, spyOn, test } from "bun:test";
import { chmod, mkdtemp, realpath, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { LocalWorkspace } from "../src/core/workspace";
import { readCredentials } from "../src/core/credentials";
import { customEndpointSchema, LEGACY_CUSTOM_ID } from "../src/shared/providers";

const roots: string[] = [];
afterEach(async () => { await Promise.all(roots.splice(0).map(root => rm(root, { recursive: true, force: true }))); });
async function home(settings: unknown, credentials?: unknown) {
  const directory = await realpath(await mkdtemp(join(tmpdir(), "openhack-settings-")));
  roots.push(directory);
  await chmod(directory, 0o700);
  await writeFile(join(directory, "settings.json"), typeof settings === "string" ? settings : JSON.stringify(settings));
  if (credentials) await writeFile(join(directory, "credentials.json"), JSON.stringify(credentials), { mode: 0o600 });
  return directory;
}

test("settings from the early build with one custom provider still load, with its endpoint, model and key", async () => {
  const directory = await home({
    provider: "custom", model: "team-model", models: { custom: "team-model", openai: "gpt-5-mini" },
    custom: { name: "Team endpoint", baseUrl: "https://llm.example.com/v1", api: "chat_completions", auth: "bearer", header: "" },
    workers: 8, steps: 20, reasoning: null, context: "", port: 6969,
  }, { custom: "sk-team-key", openai: "sk-openai" });
  const warn = spyOn(console, "error").mockImplementation(() => {});
  try {
    const settings = await new LocalWorkspace({ home: directory }).getConfiguration();
    const ref = `custom:${LEGACY_CUSTOM_ID}`;
    expect(settings.provider).toBe(ref as typeof settings.provider);
    expect(settings.model).toBe("team-model");
    expect(settings.models).toEqual({ [ref]: "team-model", openai: "gpt-5-mini" });
    expect(settings.customEndpoints).toEqual([{ id: LEGACY_CUSTOM_ID, name: "Team endpoint", baseUrl: "https://llm.example.com/v1", api: "chat_completions", auth: "bearer", header: "" }]);
    expect(settings.workers).toBe(8);
    expect(warn).not.toHaveBeenCalled();
    const credentials = await readCredentials(directory);
    expect(credentials[ref]).toBe("sk-team-key");
    expect(credentials.openai).toBe("sk-openai");
    expect(credentials.custom).toBeUndefined();
  } finally { warn.mockRestore(); }
});

test("an existing OpenCode Go preset displays as OpenCode without changing its endpoint or model", async () => {
  const id = "9a10b045-7b46-4a47-9a5f-a2bf0f3dce28";
  const ref = `custom:${id}`;
  const directory = await home({
    provider: ref, model: "glm-5.3-fast", models: { [ref]: "glm-5.3-fast" },
    customEndpoints: [{ id, name: "OpenCode Go", baseUrl: "https://opencode.ai/inference/go/openai/v1", api: "chat_completions", auth: "bearer", header: "" }],
  });
  const settings = await new LocalWorkspace({ home: directory }).getConfiguration();
  expect(settings.customEndpoints?.[0]).toMatchObject({ id, name: "OpenCode", baseUrl: "https://opencode.ai/inference/go/openai/v1" });
  expect(settings.provider).toBe(ref);
  expect(settings.model).toBe("glm-5.3-fast");
});

test("a setting this version does not know, or a value outside its limits, is left out and said once", async () => {
  const directory = await home({ provider: "anthropic", model: "claude-fixture", workers: 5000, steps: 12, port: 7000, futureSetting: { anything: true }, context: 42 });
  const warn = spyOn(console, "error").mockImplementation(() => {});
  try {
    const workspace = new LocalWorkspace({ home: directory });
    const settings = await workspace.getConfiguration();
    expect(settings).toMatchObject({ provider: "anthropic", model: "claude-fixture", workers: 32, steps: 12, port: 7000, context: "" });
    await workspace.getConfiguration();
    expect(warn).toHaveBeenCalledTimes(1);
    expect(String(warn.mock.calls[0]![0])).toBe("OpenHack could not use the saved workers, context and used the default, and left out 1 saved setting this version does not have. Check Settings.");
    // Saving writes a file every version can read.
    const saved = await workspace.updateSettings({ steps: 15 });
    expect(saved).toMatchObject({ provider: "anthropic", workers: 32, steps: 15 });
    expect((await new LocalWorkspace({ home: directory }).getConfiguration()).steps).toBe(15);
  } finally { warn.mockRestore(); }
});

test("a provider that no longer exists falls back to the default provider and keeps the other settings", async () => {
  const directory = await home({ provider: "some-retired-provider", model: "x", steps: 9, port: 7001 });
  const warn = spyOn(console, "error").mockImplementation(() => {});
  try {
    const settings = await new LocalWorkspace({ home: directory }).getConfiguration();
    expect(settings.provider).toBe("openai");
    expect(settings).toMatchObject({ steps: 9, port: 7001 });
    // A custom provider whose endpoint and model are gone cannot be used either.
    const orphan = await home({ provider: `custom:${LEGACY_CUSTOM_ID}`, steps: 7 });
    const recovered = await new LocalWorkspace({ home: orphan }).getConfiguration();
    expect(recovered.provider).toBe("openai");
    expect(recovered.steps).toBe(7);
  } finally { warn.mockRestore(); }
});

test("only a file that is not JSON stops OpenHack, and the message names the file and the way out", async () => {
  for (const content of ["{not json", "[]", "\"text\""]) {
    const directory = await home(content);
    await expect(new LocalWorkspace({ home: directory }).getConfiguration()).rejects.toThrow(`Fix ${join(directory, "settings.json")}, or delete it to start again with the default settings.`);
  }
});

test("an early custom endpoint that no longer parses is left out without stopping OpenHack", async () => {
  const directory = await home({ provider: "custom", model: "team-model", custom: { name: "Team", baseUrl: "not-a-url" }, workers: 8 });
  const warn = spyOn(console, "error").mockImplementation(() => {});
  try {
    const settings = await new LocalWorkspace({ home: directory }).getConfiguration();
    expect(settings.provider).toBe("openai");
    expect(settings.customEndpoints ?? []).toEqual([]);
    expect(settings.workers).toBe(8);
  } finally { warn.mockRestore(); }
});

test("a model saved for a provider that cannot be loaded is not handed to the default provider", async () => {
  const directory = await home({ provider: "some-retired-provider", model: "team-model", steps: 12 });
  const warn = spyOn(console, "error").mockImplementation(() => {});
  try {
    const settings = await new LocalWorkspace({ home: directory }).getConfiguration();
    expect(settings.provider).toBe("openai");
    expect(settings.model).not.toBe("team-model");
    expect(settings.models?.openai).toBe(settings.model);
    expect(settings.steps).toBe(12);
  } finally { warn.mockRestore(); }
  // With no saved provider, the model is OpenAI's and is kept.
  const plain = await new LocalWorkspace({ home: await home({ model: "gpt-team" }) }).getConfiguration();
  expect(plain.model).toBe("gpt-team");
});

test("an endpoint with no model yet says so by name instead of calling the request invalid", async () => {
  // An OpenAI-compatible endpoint that cannot list its models has none until one is typed in Settings.
  const id = "11111111-2222-4333-8444-555555555555";
  const directory = await home({ provider: "openai", model: "gpt-5-mini", customEndpoints: [{ id, name: "Team gateway", baseUrl: "http://127.0.0.1:9/v1", api: "chat_completions", auth: "none", header: "" }], workers: 8, steps: 20, context: "", port: 6969 });
  const workspace = new LocalWorkspace({ home: directory });
  const message = "Team gateway requires a model. Enter its model ID in Settings, under Providers.";
  await expect(workspace.startScan({ path: directory, provider: `custom:${id}` as never })).rejects.toThrow(message);
  await expect(workspace.updateSettings({ provider: `custom:${id}` as never })).rejects.toThrow(message);
  await expect(workspace.createChat({ message: "hi", provider: `custom:${id}`, root: null })).rejects.toThrow(message);
  // With a model it is saved as before.
  const saved = await workspace.updateSettings({ provider: `custom:${id}` as never, model: "team-model" });
  expect(saved.model).toBe("team-model");
});

test("an endpoint's context limit reaches a Chat Completions pentest only, and is off unless set", async () => {
  const id = "123e4567-e89b-12d3-a456-426614174000";
  const model = async (extra: object) => {
    const directory = await home({ provider: `custom:${id}`, model: "local-model", customEndpoints: [{ id, name: "Model server", baseUrl: "http://127.0.0.1:9/v1", api: "chat_completions", auth: "none", header: "", ...extra }], workers: 8, steps: 20, context: "", port: 6969 });
    const workspace = new LocalWorkspace({ home: directory });
    return (workspace as unknown as { pentestModel(): Promise<{ ok: boolean; contextTokens?: number }> }).pentestModel();
  };
  expect(await model({ contextTokens: 64_000 })).toMatchObject({ ok: true, contextTokens: 64_000 });
  expect(await model({})).not.toHaveProperty("contextTokens");
  expect(await model({ contextTokens: 64_000, api: "responses" })).not.toHaveProperty("contextTokens");
});

test("a context limit too small to work in is refused", () => {
  const endpoint = { id: "123e4567-e89b-12d3-a456-426614174000", name: "Model server", baseUrl: "http://127.0.0.1:9/v1", api: "chat_completions", auth: "none", header: "" };
  expect(customEndpointSchema.safeParse({ ...endpoint, contextTokens: 32_000 }).success).toBe(true);
  for (const contextTokens of [0, 8_000, 64_000.5]) expect(customEndpointSchema.safeParse({ ...endpoint, contextTokens }).success).toBe(false);
});
