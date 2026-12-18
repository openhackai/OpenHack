import { expect, test } from "bun:test";
import { join } from "node:path";
import { z } from "zod";
import { OpenCodeClient, probeSubscriptionLogin } from "../../src/providers/subscription";
import { inspectEvent } from "../../src/providers/cli-protocol";
import { listProviderModels } from "../../src/providers/models";
import { createClient } from "../../src/providers/index";
import { providerDefinitions, providerIds } from "../../src/shared/providers";
import { parseCli, scanOptions } from "../../src/cli/args";
import type { CliRequest, CliRunner } from "../../src/providers/cli-process";
import type { AgentOptions } from "../../src/harnesses/code-scanning/openai";
import type { Settings } from "../../src/shared/contracts";

const schema = z.object({summary: z.string()});
function options(overrides: Partial<AgentOptions<z.infer<typeof schema>>> = {}): AgentOptions<z.infer<typeof schema>> {
  return {name: "Review", prompt: "Review the supplied source.", schema, signal: new AbortController().signal, steps: 2, onUsage() {}, onEvent() {}, onTool() { return {source: "export const value = 1;"}; }, ...overrides};
}
// The event shape `opencode run --format json` (v2.4.5) printed in a live run.
const part = (body: Record<string, unknown>) => ({sessionID: "ses_test", messageID: "msg_test", id: "prt_test", ...body});
function opencodeOutput(value: unknown) {
  return [
    JSON.stringify({type: "step_start", timestamp: 1, sessionID: "ses_test", part: part({type: "step-start"})}),
    JSON.stringify({type: "text", timestamp: 2, sessionID: "ses_test", part: part({type: "text", text: JSON.stringify(value)})}),
    JSON.stringify({type: "step_finish", timestamp: 3, sessionID: "ses_test", part: part({type: "step-finish", reason: "stop", tokens: {input: 11, output: 5, reasoning: 2, cache: {read: 3, write: 4}}})}),
  ].join("\n");
}
const signedIn = JSON.stringify([{id: "opencode", name: "OpenCode", connections: []}]);
const denyAll = {action: "*", resource: "*", effect: "deny"};
// What `opencode debug config|agents --standalone` print under the isolated env (v2.4.5).
const isolatedConfig = (request: CliRequest) => JSON.stringify([{type: "directory", path: request.env.OPENCODE_CONFIG_DIR}, {type: "document", info: {permissions: [denyAll]}}]);
const isolatedAgents = JSON.stringify([{id: "build", permissions: [{action: "*", resource: "*", effect: "allow"}, {action: "read", resource: "*.env", effect: "ask"}, denyAll, {action: "browser", resource: "*", effect: "deny"}]}, {id: "title", permissions: [denyAll]}]);
interface Fakes { auth?: string; config?: (request: CliRequest) => string; agents?: string; deleted?: number }
function runner(outputs: string[], requests: CliRequest[] = [], {auth = signedIn, config = isolatedConfig, agents = isolatedAgents, deleted = 0}: Fakes = {}): CliRunner {
  return async request => {
    requests.push(request);
    if (request.args[0] === "auth") return {exitCode: 0, stdout: auth, stderr: ""};
    if (request.args[0] === "session") return {exitCode: deleted, stdout: "", stderr: "provider detail"};
    if (request.args[0] === "debug") return {exitCode: 0, stdout: request.args[1] === "config" ? config(request) : agents, stderr: ""};
    const stdout = outputs.shift(); if (stdout === undefined) throw new Error("Unexpected request");
    for (const line of stdout.split("\n")) request.onStdoutLine?.(line);
    return {stdout, stderr: "", exitCode: 0};
  };
}

/** Every opencode call runs under the isolated env, with a fresh, empty config folder inside its private temp dir. */
function expectIsolated(request: CliRequest) {
  expect(request.env.OPENCODE_CONFIG_DIR).toBe(join(request.cwd, "config"));
  expect(JSON.parse(request.env.OPENCODE_CONFIG_CONTENT!)).toEqual({permissions: [{action: "*", resource: "*", effect: "deny"}]});
  expect(request.env.OPENCODE_DISABLE_FREE_MODELS).toBe("1");
  expect(request.args).toContain("--standalone");
}

test("opencode login probe: ready with a stored integration, not ready without one, never echoes output", async () => {
  const requests: CliRequest[] = [];
  const ready = await probeSubscriptionLogin("opencode", {runner: runner([], requests)});
  expect(ready).toMatchObject({installed: true, authenticated: true, ready: true, authentication: "opencode"});
  expect(requests[0]!.command).toBe("opencode");
  expect(requests[0]!.args).toEqual(["auth", "list", "--standalone", "--format", "json"]);
  expectIsolated(requests[0]!);
  const none = await probeSubscriptionLogin("opencode", {runner: runner([], [], {auth: "[]"})});
  expect(none.ready).toBe(false);
  expect(none.message).toContain("opencode auth login");
  const missing = await probeSubscriptionLogin("opencode", {runner: async () => { throw new Error("spawn ENOENT"); }});
  expect(missing).toMatchObject({installed: false, ready: false});
  expect(JSON.stringify([ready, none, missing])).not.toContain("Personal");
});

test("opencode runs headless with every tool denied and none of the user's config, plugins, instructions or MCP servers", async () => {
  const requests: CliRequest[] = [];
  let usage: unknown[] = [];
  const client = new OpenCodeClient("opencode-go/deepseek-v4.1-flash-fast", undefined, {runner: runner([opencodeOutput({response: {kind: "result", result: {summary: "Checked"}}})], requests)});
  expect(await client.run(options({onUsage: (...values) => { usage = values; }}))).toEqual({summary: "Checked"});
  const run = requests.find(request => request.args[0] === "run")!;
  expect(run.command).toBe("opencode");
  expect(run.args).toEqual(["run", "--standalone", "--archived", "--format", "json", "--model", "opencode-go/deepseek-v4.1-flash-fast"]);
  expect(run.args).not.toContain("--auto");
  expect(JSON.parse(run.env.OPENCODE_CONFIG_CONTENT!)).toEqual({permissions: [{action: "*", resource: "*", effect: "deny"}]});
  expect(JSON.parse(run.env.OPENCODE_CLI_CONFIG_CONTENT!)).toEqual({plugins: ["-*"]});
  expect(run.env.OPENCODE_DISABLE_PROJECT_CONFIG).toBe("1");
  // An empty config dir replaces the global one: its MCP servers, AGENTS.md and instructions never load (verified live, v2.4.5).
  expectIsolated(run);
  for (const flag of ["OPENCODE_DISABLE_CLAUDE_CODE", "OPENCODE_DISABLE_CLAUDE_CODE_PROMPT", "OPENCODE_DISABLE_CLAUDE_CODE_SKILLS"]) expect(run.env[flag]).toBe("1");
  // No structured-output flag: the response schema travels in the prompt.
  expect(run.input).toContain('"kind"');
  expect(run.input).toContain("Do not use any native CLI tools.");
  expect(usage).toEqual([18, 7, 3]);
});

test("opencode default model defers to the user's opencode configuration", async () => {
  const requests: CliRequest[] = [];
  await new OpenCodeClient("default", undefined, {runner: runner([opencodeOutput({response: {kind: "result", result: {summary: "Checked"}}})], requests)}).run(options());
  expect(requests.find(request => request.args[0] === "run")!.args).not.toContain("--model");
});

test("opencode source requests go through the scanner callback, never a native tool", async () => {
  const calls: unknown[] = [];
  const client = new OpenCodeClient("default", undefined, {runner: runner([
    opencodeOutput({response: {kind: "tools", toolCalls: [{name: "read_file", args: {path: "src/app.ts", start: 1}}]}}),
    opencodeOutput({response: {kind: "result", result: {summary: "Read it"}}}),
  ])});
  expect(await client.run(options({onTool: (name, args) => { calls.push([name, args]); return {source: "x"}; }}))).toEqual({summary: "Read it"});
  expect(calls).toEqual([["read_file", {path: "src/app.ts", start: 1}]]);
});

test("opencode tool, error, and unknown events fail closed", () => {
  expect(() => inspectEvent("opencode", JSON.stringify({type: "tool_use", part: part({type: "tool", tool: "bash"})}))).toThrow("native tool");
  expect(() => inspectEvent("opencode", JSON.stringify({type: "text", part: part({type: "tool", tool: "read"})}))).toThrow("native tool");
  expect(() => inspectEvent("opencode", JSON.stringify({type: "error", error: {type: "provider.auth", message: "secret-bearing provider text"}}))).toThrow("could not complete");
  expect(() => inspectEvent("opencode", JSON.stringify({type: "error", error: {message: "secret-bearing provider text"}}))).toThrow(/^(?!.*secret).*$/);
  expect(() => inspectEvent("opencode", JSON.stringify({type: "permission_asked"}))).toThrow("unsupported event");
  for (const type of ["step_start", "text", "reasoning", "step_finish"]) expect(() => inspectEvent("opencode", JSON.stringify({type, part: part({type: type.replace("_", "-")})}))).not.toThrow();
});

test("a run that ends without step_finish is incomplete", async () => {
  const unfinished = opencodeOutput({response: {kind: "result", result: {summary: "Checked"}}}).split("\n").slice(0, 2).join("\n");
  await expect(new OpenCodeClient("default", undefined, {runner: runner([unfinished])}).run(options())).rejects.toThrow("without completing");
});

test("opencode is a scan provider, not a pentest provider, with a CLI shortcut", () => {
  expect(providerIds).toContain("opencode");
  expect(providerDefinitions.opencode).toMatchObject({label: "OpenCode", defaultModel: "default", pentests: false});
  expect(createClient({provider: "opencode", model: "default"} as Settings)).toBeInstanceOf(OpenCodeClient);
  expect(scanOptions(parseCli(["scan", "--opencode", "--model", "opencode-go/x"]).values)).toEqual({provider: "opencode", model: "opencode-go/x"});
  expect(() => scanOptions(parseCli(["scan", "--opencode", "--codex"]).values)).toThrow("Choose one provider");
});

test("opencode models are listed from `opencode models`", async () => {
  const requests: CliRequest[] = [];
  const models = await listProviderModels("opencode", {runner: async request => { requests.push(request); return {exitCode: 0, stderr: "", stdout: "opencode-go/deepseek-v4.1-flash-fast\nopenrouter/deepseek/deepseek-v4-flash\n\n"}; }});
  // Without --standalone the CLI asks the user's background service, which ignores this env (security review).
  expect(requests[0]!.args).toEqual(["models", "--standalone"]);
  expectIsolated(requests[0]!);
  expect(models).toEqual([
    {id: "default", label: "OpenCode default"},
    {id: "opencode-go/deepseek-v4.1-flash-fast", label: "opencode-go/deepseek-v4.1-flash-fast"},
    {id: "openrouter/deepseek/deepseek-v4-flash", label: "openrouter/deepseek/deepseek-v4-flash"},
  ]);
});

test("a reply wrapped in one json code fence is still read and validated", async () => {
  const fenced = opencodeOutput("x").replace(JSON.stringify(JSON.stringify("x")), JSON.stringify("```json\n" + JSON.stringify({response: {kind: "result", result: {summary: "Fenced"}}}) + "\n```"));
  expect(await new OpenCodeClient("default", undefined, {runner: runner([fenced])}).run(options())).toEqual({summary: "Fenced"});
});

test("each opencode session is deleted after its run, including a run that failed closed", async () => {
  for (const output of [opencodeOutput({response: {kind: "result", result: {summary: "Checked"}}}), JSON.stringify({type: "step_start", sessionID: "ses_test", part: part({type: "step-start"})}) + "\n" + JSON.stringify({type: "tool_use", sessionID: "ses_test", part: part({type: "tool", tool: "bash"})})]) {
    const requests: CliRequest[] = [];
    await new OpenCodeClient("default", undefined, {runner: runner([output], requests)}).run(options()).catch(() => {});
    const removal = requests.find(request => request.args[0] === "session")!;
    expect(removal.args).toEqual(["session", "delete", "ses_test", "--standalone"]);
    expectIsolated(removal);
  }
});

test("an unclosed code fence is invalid output, not a hang", async () => {
  const unclosed = opencodeOutput("x").replace(JSON.stringify(JSON.stringify("x")), JSON.stringify("```json\n" + "\n".repeat(200_000)));
  const started = Date.now();
  await expect(new OpenCodeClient("default", undefined, {runner: runner([unclosed])}).run(options())).rejects.toThrow("invalid scanner output");
  expect(Date.now() - started).toBeLessThan(2_000);
});

test("isolation is confirmed by opencode itself, once per client, before the first request", async () => {
  const requests: CliRequest[] = [];
  const client = new OpenCodeClient("default", undefined, {runner: runner([opencodeOutput({response: {kind: "result", result: {summary: "A"}}}), opencodeOutput({response: {kind: "result", result: {summary: "B"}}})], requests)});
  await client.run(options()); await client.run(options());
  const debug = requests.filter(request => request.args[0] === "debug");
  expect(debug.map(request => request.args)).toEqual([["debug", "config", "--standalone"], ["debug", "agents", "--standalone"]]);
  for (const request of debug) expectIsolated(request);
  expect(requests.findIndex(request => request.args[0] === "debug")).toBeLessThan(requests.findIndex(request => request.args[0] === "run"));
});

test("a run never starts when opencode loads another config source or an agent can still allow a tool", async () => {
  const leaks: Fakes[] = [
    {config: request => JSON.stringify([{type: "file", path: "/home/user/.config/opencode/opencode.json"}, ...JSON.parse(isolatedConfig(request))])},
    {config: () => JSON.stringify([{type: "directory", path: "/home/user/.config/opencode"}, {type: "document", info: {permissions: [denyAll]}}])},
    {config: () => "not json"},
    {agents: JSON.stringify([{id: "build", permissions: [denyAll, {action: "shell", resource: "*", effect: "allow"}]}])},
    {agents: JSON.stringify([{id: "build", permissions: [{action: "*", resource: "*", effect: "allow"}]}])},
    {agents: "[]"},
  ];
  for (const leak of leaks) {
    const requests: CliRequest[] = [];
    await expect(new OpenCodeClient("default", undefined, {runner: runner([opencodeOutput({response: {kind: "result", result: {summary: "x"}}})], requests, leak)}).run(options())).rejects.toThrow("did not confirm");
    expect(requests.some(request => request.args[0] === "run")).toBe(false);
  }
});

test("a session that could not be deleted is reported with its retry command and no provider output", async () => {
  const events: string[] = [];
  const result = await new OpenCodeClient("default", undefined, {runner: runner([opencodeOutput({response: {kind: "result", result: {summary: "Checked"}}})], [], {deleted: 1})}).run(options({onEvent: event => { events.push(event); }}));
  expect(result).toEqual({summary: "Checked"});
  const warning = events.find(event => event.includes("ses_test"))!;
  expect(warning).toContain("opencode session delete ses_test");
  expect(warning).not.toContain("provider detail");
});
