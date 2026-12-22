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
// The event shape `opencode run --format json` (v1.19.6) printed in a live run.
const part = (body: Record<string, unknown>) => ({sessionID: "ses_test", messageID: "msg_test", id: "prt_test", ...body});
function opencodeOutput(value: unknown) {
  return [
    JSON.stringify({type: "step_start", timestamp: 1, sessionID: "ses_test", part: part({type: "step-start"})}),
    JSON.stringify({type: "text", timestamp: 2, sessionID: "ses_test", part: part({type: "text", text: JSON.stringify(value)})}),
    JSON.stringify({type: "step_finish", timestamp: 3, sessionID: "ses_test", part: part({type: "step-finish", reason: "stop", tokens: {input: 11, output: 5, reasoning: 2, cache: {read: 3, write: 4}}})}),
  ].join("\n");
}
// `opencode auth list` prints a human summary ending in a credential count; a login means at least one.
const signedIn = "┌  Credentials ~/.local/share/opencode/auth.json\n│\n●  OpenRouter api\n│\n└  1 credentials\n";
const signedOut = "┌  Credentials /tmp/x/opencode/auth.json\n│\n└  0 credentials\n";
// What `opencode debug config` and `debug agent <name>` print under the isolated env (v1.19.6): no global mcp or
// plugins, a deny-all permission, and every native tool off for each agent the config defines.
const allToolsOff = {tools: {bash: false, edit: false, write: false, read: false, grep: false, glob: false, list: false, patch: false, webfetch: false, task: false, todowrite: false, todoread: false, skill: false, question: false, invalid: false}};
const isolatedConfig = JSON.stringify({plugin: [], permission: {"*": "deny"}, agent: {build: {}, plan: {}}});
interface Fakes { auth?: string; config?: string; agent?: (name: string) => string; deleted?: number }
function runner(outputs: string[], requests: CliRequest[] = [], {auth = signedIn, config = isolatedConfig, agent = () => JSON.stringify(allToolsOff), deleted = 0}: Fakes = {}): CliRunner {
  return async request => {
    requests.push(request);
    if (request.args[0] === "auth") return {exitCode: 0, stdout: auth, stderr: ""};
    if (request.args[0] === "session") return {exitCode: deleted, stdout: "", stderr: "provider detail"};
    if (request.args[0] === "debug") return {exitCode: 0, stdout: request.args[1] === "config" ? config : agent(request.args[2]!), stderr: ""};
    const stdout = outputs.shift(); if (stdout === undefined) throw new Error("Unexpected request");
    for (const line of stdout.split("\n")) request.onStdoutLine?.(line);
    return {stdout, stderr: "", exitCode: 0};
  };
}

/** Every opencode call runs under the isolated env — empty XDG_CONFIG_HOME, deny-all permission, tools off — with --pure. */
function expectIsolated(request: CliRequest) {
  expect(request.env.XDG_CONFIG_HOME).toBe(join(request.cwd, "config"));
  const content = JSON.parse(request.env.OPENCODE_CONFIG_CONTENT!);
  expect(content.permission).toEqual({"*": "deny"});
  expect(Object.values(content.agent.build.tools as Record<string, boolean>).every(enabled => enabled === false)).toBe(true);
  expect(request.env.OPENCODE_DISABLE_FREE_MODELS).toBe("1");
  expect(request.args).toContain("--pure");
}

test("opencode login probe: ready with a stored login, not ready without one, never echoes output", async () => {
  const requests: CliRequest[] = [];
  const ready = await probeSubscriptionLogin("opencode", {runner: runner([], requests)});
  expect(ready).toMatchObject({installed: true, authenticated: true, ready: true, authentication: "opencode"});
  expect(requests[0]!.command).toBe("opencode");
  expect(requests[0]!.args).toEqual(["auth", "list", "--pure"]);
  expectIsolated(requests[0]!);
  const none = await probeSubscriptionLogin("opencode", {runner: runner([], [], {auth: signedOut})});
  expect(none.ready).toBe(false);
  expect(none.message).toContain("opencode auth login");
  // A future JSON array of logins is also understood.
  const jsonReady = await probeSubscriptionLogin("opencode", {runner: runner([], [], {auth: JSON.stringify([{id: "openrouter"}])})});
  expect(jsonReady.ready).toBe(true);
  const missing = await probeSubscriptionLogin("opencode", {runner: async () => { throw new Error("spawn ENOENT"); }});
  expect(missing).toMatchObject({installed: false, ready: false});
  // The probe never returns the provider names it saw.
  expect(JSON.stringify([ready, none, jsonReady, missing])).not.toContain("OpenRouter");
});

test("opencode runs headless with every tool denied and none of the user's config, plugins, instructions or MCP servers", async () => {
  const requests: CliRequest[] = [];
  let usage: unknown[] = [];
  const client = new OpenCodeClient("opencode-go/deepseek-v4.1-flash-fast", undefined, {runner: runner([opencodeOutput({response: {kind: "result", result: {summary: "Checked"}}})], requests)});
  expect(await client.run(options({onUsage: (...values) => { usage = values; }}))).toEqual({summary: "Checked"});
  const run = requests.find(request => request.args[0] === "run")!;
  expect(run.command).toBe("opencode");
  expect(run.args).toEqual(["run", "--pure", "--format", "json", "--model", "opencode-go/deepseek-v4.1-flash-fast"]);
  expect(run.args).not.toContain("--auto");
  expect(JSON.parse(run.env.OPENCODE_CONFIG_CONTENT!).permission).toEqual({"*": "deny"});
  expect(run.env.OPENCODE_DISABLE_PROJECT_CONFIG).toBe("1");
  // An empty XDG_CONFIG_HOME plus --pure drops the global config: its MCP servers, plugins and instructions never load (verified live, v1.19.6).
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
  expect(requests[0]!.args).toEqual(["models", "--pure"]);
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
    expect(removal.args).toEqual(["session", "delete", "ses_test", "--pure"]);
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
  // Config first, then every agent the config defines, each under --pure. Done once, before the first run, and not repeated.
  expect(debug.map(request => request.args)).toEqual([["debug", "config", "--pure"], ["debug", "agent", "build", "--pure"], ["debug", "agent", "plan", "--pure"]]);
  for (const request of debug) expectIsolated(request);
  expect(requests.findIndex(request => request.args[0] === "debug")).toBeLessThan(requests.findIndex(request => request.args[0] === "run"));
});

test("a run never starts when opencode loads another config source or an agent can still run a tool", async () => {
  const leaks: Fakes[] = [
    {config: JSON.stringify({mcp: {weather: {}}, plugin: [], permission: {"*": "deny"}, agent: {build: {}}})},    // a global MCP server loaded
    {config: JSON.stringify({plugin: ["./x.js"], permission: {"*": "deny"}, agent: {build: {}}})},                 // a global plugin loaded
    {config: JSON.stringify({plugin: [], permission: {bash: "deny"}, agent: {build: {}}})},                        // permission is not deny-all
    {config: JSON.stringify({plugin: [], permission: {"*": "deny"}, agent: {}})},                                  // no agents to confirm
    {config: "not json"},
    {agent: () => JSON.stringify({tools: {...allToolsOff.tools, bash: true}})},                                    // a tool still enabled
    {agent: () => JSON.stringify({})},                                                                             // no resolved tools reported
    {agent: () => "not json"},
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
