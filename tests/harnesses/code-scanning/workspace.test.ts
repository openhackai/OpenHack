import { afterEach, describe, expect, test } from "bun:test";
import { mkdtemp, writeFile, readFile, stat, rm, symlink, mkdir, realpath } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { LocalWorkspace } from "../../../src/core/workspace";
import { Store } from "../../../src/harnesses/code-scanning/store";
import { newReport, initializeExecution, scan } from "../../../src/harnesses/code-scanning/scanner";
import { normalizeSavedOutcome, shouldAutoResume } from "../../../src/harnesses/code-scanning/outcome";
import { coverageSummary, segmentKey } from "../../../src/harnesses/code-scanning/coverage";
import type { AgentClient } from "../../../src/harnesses/code-scanning/openai";
import { CodexClient } from "../../../src/providers/subscription";
import { ProviderBillingSetupError, ProviderCreditError, ProviderStopError, RateLimitError } from "../../../src/providers/cli-protocol";
import { reviewed, withReviews } from "./review-fixture";

const dirs: string[] = [];
const workspaces: LocalWorkspace[] = [];
afterEach(async () => {
  await Promise.all(workspaces.splice(0).map(workspace => workspace.shutdown()));
  await Promise.all(dirs.splice(0).map(dir => rm(dir, {recursive: true, force: true})));
});
async function fixture() {
  const dir = await realpath(await mkdtemp(join(tmpdir(), "openhack-workspace-"))); dirs.push(dir);
  const home = join(dir, "home"), project = join(dir, "project"); await mkdir(project);
  await writeFile(join(project, "app.ts"), "export function query(id) {\n  return db.find(id);\n}\n");
  return {dir, home, project};
}
const candidate = {title: "Unscoped lookup", severity: "high", cwe: "CWE-862", file: "app.ts", line: 2, endLine: 2, evidence: "return db.find(id);", summary: "Missing ownership scope", dataFlow: "id to database", impact: "Cross-tenant access", remediation: "Scope to tenant"};
const client: AgentClient = {async run(options) {
  await options.beforeRequest?.(); options.signal.throwIfAborted();
  options.onTool("read_file", {path: "app.ts", start: 1}); options.onUsage(10, 5); options.onFinish?.("completed");
  const value = options.name === "Recon" ? {overview: "Fixture", stack: ["TypeScript"], entryPoints: ["app.ts"], trustBoundaries: ["Tenant"], risks: []}
    : ["Validation", "Advocacy", "Judgment"].includes(options.name) ? {verdict: "validated", severity: "high", reason: "Read fixture source"}
    : {findings: [candidate]};
  return options.schema.parse(withReviews(value, options.prompt));
}};
function workspace(home: string, override: AgentClient = client) {
  // Retries run with no delay in tests, so a scan that keeps failing reaches its terminal state at once.
  const result = new LocalWorkspace({home, clientFactory: () => override, limitsOverride: {retryDelayMs: 0, transientRetryDelayMs: 0}}); workspaces.push(result); return result;
}

test("each scan role uses its selected model, while omitted roles use the scan model", async () => {
  const {home, project} = await fixture();
  const calls: Array<{provider: string; model: string; name: string}> = [];
  const app = new LocalWorkspace({home, clientFactory: settings => ({async run(options) {
    calls.push({provider: settings.provider, model: settings.model, name: options.name});
    await options.beforeRequest?.(); options.onUsage(100, 20); options.onFinish?.("completed");
    if (options.name === "Recon") return options.schema.parse({overview: "Fixture", stack: [], entryPoints: [], trustBoundaries: [], risks: []});
    if (["Advocacy", "Validation", "Judgment"].includes(options.name)) return options.schema.parse({verdict: "validated", severity: "high", reason: "Read fixture source"});
    if (options.name === "Proof of concept") return options.schema.parse({possible: false, reason: "No safe local demonstration", language: "bash", prerequisites: "", script: "", expected: ""});
    return options.schema.parse(withReviews({findings: [candidate]}, options.prompt));
  }})});
  workspaces.push(app);
  const roleModels = {
    planner: {provider: "morph" as const, model: "morph-recon"},
    research: {provider: "morph" as const, model: "morph-hunter"},
    advocate: {provider: "morph" as const, model: "morph-advocate"},
    validator: {provider: "morph" as const, model: "morph-validator"},
    judge: {provider: "morph" as const, model: "morph-judge"},
    proof: {provider: "morph" as const, model: "morph-proof"},
  };
  const started = await app.startScan({path: project, provider: "openai", model: "primary-model", roleModels});
  const finished = await app.waitForScan(started.id);
  expect(finished.state).toBe("complete");
  expect(finished.roleModels).toEqual(roleModels);
  for (const role of ["planner", "research", "advocate", "validator", "judge", "proof"] as const) {
    const tasks = finished.execution?.tasks.filter(task => task.role === role) ?? [];
    expect(tasks.length).toBeGreaterThan(0);
    expect(tasks.every(task => task.provider === "morph" && task.model === roleModels[role].model)).toBe(true);
    expect(calls.some(call => call.model === roleModels[role].model)).toBe(true);
  }
  expect((await new Store(project, home).latest(started.id)).roleModels).toEqual(roleModels);

  calls.length = 0;
  const defaultScan = await app.startScan({path: project, provider: "openai", model: "primary-model"});
  const defaultResult = await app.waitForScan(defaultScan.id);
  expect(defaultResult.state).toBe("complete");
  expect(defaultResult.roleModels).toBeUndefined();
  expect(calls.every(call => call.provider === "openai" && call.model === "primary-model")).toBe(true);
});

for (const mode of ["single model", "model council"] as const) {
  test(`${mode} recovers incomplete broad reviews with focused retries`, async () => {
    const {home, project} = await fixture();
    const calls: Array<{provider: string; model: string; name: string; keys: string[]}> = [];
    const app = new LocalWorkspace({home, clientFactory: settings => ({async run(options) {
      await options.beforeRequest?.(); options.onUsage(10, 5); options.onFinish?.("completed");
      if (options.name === "Recon") return options.schema.parse({overview: "Fixture", stack: [], entryPoints: [], trustBoundaries: [], risks: []});
      calls.push({provider: settings.provider, model: settings.model, name: options.name, keys: reviewed(options.prompt).map(review => review.key)});
      return options.schema.parse({findings: [], reviews: options.name.endsWith("completion") ? reviewed(options.prompt) : []});
    }})});
    workspaces.push(app);
    const roleModels = mode === "model council" ? {research: {provider: "morph" as const, model: "hunter-model"}} : undefined;
    const started = await app.startScan({path: project, provider: "openai", model: "primary-model", roleModels});
    const finished = await app.waitForScan(started.id);
    expect(finished.state).toBe("complete");
    expect(coverageSummary(finished).limited).toBe(0);
    const broad = calls.filter(call => !call.name.startsWith("Recover"));
    const recoveries = calls.filter(call => call.name.startsWith("Recover") && !call.name.endsWith("completion"));
    const completions = calls.filter(call => call.name.startsWith("Recover") && call.name.endsWith("completion"));
    expect(broad.length).toBeGreaterThan(0);
    expect(finished.execution?.tasks.some(task => task.role === "research" && task.recoveryOf)).toBe(true);
    expect(recoveries.length).toBeGreaterThan(0);
    expect(completions).toHaveLength(recoveries.length);
    expect(recoveries.every(call => call.keys.length === 1)).toBe(true);
    expect(completions.map(call => call.keys).sort()).toEqual(recoveries.map(call => call.keys).sort());
    expect(calls.every(call => call.provider === (roleModels ? "morph" : "openai") && call.model === (roleModels ? "hunter-model" : "primary-model"))).toBe(true);
  });
}

test("resume keeps the scan's role models after workspace defaults change", async () => {
  const {home, project} = await fixture();
  let blocked = true;
  const calls: Array<{provider: string; model: string; name: string}> = [];
  const app = new LocalWorkspace({home, clientFactory: settings => ({async run(options) {
    calls.push({provider: settings.provider, model: settings.model, name: options.name});
    await options.beforeRequest?.();
    if (options.name === "Recon") return options.schema.parse({overview: "Fixture", stack: [], entryPoints: [], trustBoundaries: [], risks: []});
    if (blocked) throw new ProviderStopError("Provider stopped this review.");
    options.onFinish?.("completed");
    return options.schema.parse(withReviews({findings: []}, options.prompt));
  }})});
  workspaces.push(app);
  const started = await app.startScan({path: project, provider: "openai", model: "main-model", roleModels: {research: {provider: "morph", model: "hunter-model"}}});
  const stopped = await app.waitForScan(started.id);
  expect(stopped.state).toBe("failed");
  await app.updateSettings({provider: "codex", model: "new-default"});
  blocked = false;
  calls.length = 0;
  await app.resumeScan(started.id);
  const resumed = await app.waitForScan(started.id);
  expect(resumed.state).toBe("complete");
  expect(resumed.roleModels?.research).toEqual({provider: "morph", model: "hunter-model"});
  expect(calls.length).toBeGreaterThan(0);
  expect(calls.every(call => call.provider === "morph" && call.model === "hunter-model")).toBe(true);
});

test("a saved per-scan fallback finishes refused source reviews without repeating completed work", async () => {
  const {home, project} = await fixture();
  const calls: Array<{provider: string; model: string; name: string}> = [];
  const app = new LocalWorkspace({home, clientFactory: settings => ({async run(options) {
    calls.push({provider: settings.provider, model: settings.model, name: options.name});
    await options.beforeRequest?.();
    options.onFinish?.("completed");
    if (options.name === "Recon") return options.schema.parse({overview: "Fixture", stack: [], entryPoints: [], trustBoundaries: [], risks: []});
    if (settings.provider === "openai") return options.schema.parse({findings: [], reviews: reviewed(options.prompt).map(review => ({
      ...review, status: "unreviewed", defect: "none", reason: "I cannot perform targeted vulnerability discovery against this application.",
    }))});
    return options.schema.parse(withReviews({findings: []}, options.prompt));
  }})});
  workspaces.push(app);
  const started = await app.startScan({path: project, provider: "openai", model: "primary-model", roleModels: {research: {provider: "openai", model: "hunter-model"}}, fallback: {provider: "anthropic", model: "fallback-model"}});
  const finished = await app.waitForScan(started.id);
  expect(finished.state).toBe("complete");
  expect(finished.fallbackUsed).toBe(true);
  expect(finished.provider).toBe("openai");
  expect(finished.model).toBe("primary-model");
  expect(finished.fallback).toEqual({provider: "anthropic", model: "fallback-model"});
  expect(calls.filter(call => call.name === "Recon")).toHaveLength(1);
  expect(calls.some(call => call.model === "hunter-model")).toBe(true);
  expect(calls.some(call => call.provider === "anthropic" && call.model === "fallback-model" && call.name !== "Recon")).toBe(true);
  expect((await new Store(project, home).latest(started.id)).fallbackUsed).toBe(true);
});

const refusal = (prompt: string) => ({findings: [], reviews: reviewed(prompt).map(review => ({
  ...review, status: "unreviewed", defect: "none", reason: "I cannot perform targeted vulnerability discovery against this application.",
}))});

test("the fallback reviews source only: roles without their own model stay on the primary provider", async () => {
  const {home, project} = await fixture();
  const calls: Array<{provider: string; model: string; name: string}> = [];
  const app = new LocalWorkspace({home, clientFactory: settings => ({async run(options) {
    calls.push({provider: settings.provider, model: settings.model, name: options.name});
    await options.beforeRequest?.(); options.onFinish?.("completed");
    if (options.name === "Recon") return options.schema.parse({overview: "Fixture", stack: [], entryPoints: [], trustBoundaries: [], risks: []});
    if (["Advocacy", "Validation", "Judgment"].includes(options.name)) return options.schema.parse({verdict: "validated", severity: "high", reason: "Read fixture source"});
    if (options.name === "Proof of concept") return options.schema.parse({possible: false, reason: "No safe local demonstration", language: "bash", prerequisites: "", script: "", expected: ""});
    if (settings.provider === "openai") return options.schema.parse(refusal(options.prompt));
    return options.schema.parse(withReviews({findings: [candidate]}, options.prompt));
  }})});
  workspaces.push(app);
  const started = await app.startScan({path: project, provider: "openai", model: "primary-model", roleModels: {judge: {provider: "morph", model: "judge-model"}}, fallback: {provider: "anthropic", model: "fallback-model"}});
  const finished = await app.waitForScan(started.id);
  expect(finished.state).toBe("complete");
  expect(finished.fallbackUsed).toBe(true);
  expect(finished.findings).toHaveLength(1);
  const usedBy = (role: string) => [...new Set(finished.execution!.tasks.filter(task => task.role === role && task.state === "complete").map(task => `${task.provider}/${task.model}`))];
  expect(usedBy("research")).toContain("anthropic/fallback-model");
  for (const role of ["advocate", "validator", "proof"]) expect(usedBy(role)).toEqual(["openai/primary-model"]);
  expect(usedBy("judge")).toEqual(["morph/judge-model"]);
  for (const name of ["Advocacy", "Validation", "Proof of concept"]) {
    expect(calls.filter(call => call.name === name).map(call => call.provider)).toEqual(["openai"]);
  }
});

test("the fallback spends what is left of the scan's limit, and a manual resume starts a new allowance", async () => {
  const {home, project} = await fixture();
  // One dollar per input token, so each call's cost is its token count.
  const prices = {input: 1_000_000, cachedInput: 1_000_000, output: 0};
  let fallbackCalls = 0;
  const app = new LocalWorkspace({home, limitsOverride: {retryDelayMs: 0, transientRetryDelayMs: 0, spendUsd: 50, prices, rolePrices: {research: prices}},
    clientFactory: settings => ({async run(options) {
      await options.beforeRequest?.(); options.onFinish?.("completed");
      if (options.name === "Recon") { options.onUsage(49, 0); return options.schema.parse({overview: "Fixture", stack: [], entryPoints: [], trustBoundaries: [], risks: []}); }
      if (["Advocacy", "Validation", "Judgment"].includes(options.name)) return options.schema.parse({verdict: "validated", severity: "high", reason: "Read fixture source"});
      if (options.name === "Proof of concept") return options.schema.parse({possible: false, reason: "No safe local demonstration", language: "bash", prerequisites: "", script: "", expected: ""});
      if (settings.provider === "openai") return options.schema.parse(refusal(options.prompt));
      fallbackCalls++; options.onUsage(1, 0);
      return options.schema.parse(withReviews({findings: [candidate]}, options.prompt));
    }})});
  workspaces.push(app);
  const started = await app.startScan({path: project, provider: "openai", model: "primary-model", workers: 1, fallback: {provider: "anthropic", model: "fallback-model"}});
  const paused = await app.waitForScan(started.id);
  expect(fallbackCalls).toBe(1);
  expect(paused.autoResumeSpentUsd).toBe(50);
  expect(paused.state).toBe("partial");
  expect(paused.paused).toEqual({reason: "spend", limitUsd: 50});

  await app.resumeScan(started.id);
  const finished = await app.waitForScan(started.id);
  expect(finished.state).toBe("complete");
  expect(finished.autoResumeSpentUsd).toBe(finished.usage.costUsd! - 50);
  expect(finished.autoResumeSpentUsd).toBeLessThan(50);
});

test("only confirmed insufficient credits pause a scan and manual resume continues its checkpoint", async () => {
  const {home, project} = await fixture();
  let funded = false;
  const app = workspace(home, {async run(options) {
    if (!funded) throw new ProviderCreditError("Provider reports insufficient credits. Add credits, then resume.");
    return client.run(options);
  }});
  const started = await app.startScan({path: project});
  const paused = await app.waitForScan(started.id);
  expect(paused.state).toBe("partial");
  expect(paused.paused).toEqual({reason: "credits"});
  expect(shouldAutoResume(paused)).toBe(false);
  expect((await app.listScans())[0]?.paused?.reason).toBe("credits");
  funded = true;
  await app.resumeScan(started.id);
  const completed = await app.waitForScan(started.id);
  expect(completed.state).toBe("complete");
  expect(completed.paused).toBeUndefined();
  expect(completed.id).toBe(started.id);

  const blockedFixture = await fixture();
  const other = workspace(blockedFixture.home, {async run() {
    throw new ProviderStopError("Provider account is suspended.");
  }});
  const blocked = await other.startScan({path: blockedFixture.project});
  const failed = await other.waitForScan(blocked.id);
  expect(failed.state).toBe("failed");
  expect(failed.paused).toBeUndefined();
});

test("an ambiguous payment refusal retries briefly, then keeps a manual checkpoint", async () => {
  const {home, project} = await fixture();
  let calls = 0;
  let repaired = false;
  const app = workspace(home, {async run(options) {
    calls++;
    if (!repaired) throw new RateLimitError(0, "payment_check");
    return client.run(options);
  }});
  const started = await app.startScan({path: project});
  const partial = await app.waitForScan(started.id);
  expect(calls).toBe(4);
  expect(partial.state).toBe("partial");
  expect(partial.phase).toBe("Paused · provider payment response");
  expect(shouldAutoResume(partial)).toBe(false);
  repaired = true;
  await app.resumeScan(started.id);
  const completed = await app.waitForScan(started.id);
  expect(completed.state).toBe("complete");
  expect(completed.id).toBe(started.id);
});

test("Mistral's no-API-budget refusal pauses for billing setup and saved scans display the same state", async () => {
  const {home, project} = await fixture();
  let billingReady = false;
  const app = workspace(home, {async run(options) {
    if (!billingReady) throw new ProviderBillingSetupError("Mistral AI has no API budget configured. Enable pay-as-you-go with positive credits or choose a plan that includes API usage, then resume.");
    return client.run(options);
  }});
  const started = await app.startScan({path: project});
  const paused = await app.waitForScan(started.id);
  expect(paused.state).toBe("partial");
  expect(paused.paused).toEqual({reason: "credits", billingSetup: true});
  expect(shouldAutoResume(paused)).toBe(false);
  expect((await app.listScans())[0]?.paused).toEqual({reason: "credits", billingSetup: true});

  const previous = normalizeSavedOutcome({...paused, state: "failed", paused: undefined,
    error: "Mistral AI requires an active paid plan or payment method for this request. Check provider billing, then resume."});
  expect(previous.state).toBe("partial");
  expect(previous.paused).toEqual({reason: "credits", billingSetup: true});
  billingReady = true;
  await app.resumeScan(started.id);
  const completed = await app.waitForScan(started.id);
  expect(completed.state).toBe("complete");
  expect(completed.paused).toBeUndefined();
});

describe("local workspace", () => {
  test("real harness persists central reports and triage across scans and independent workspaces", async () => {
    const {home, project} = await fixture(), first = workspace(home);
    const started = await first.startScan({path: project, workers: 2});
    const report = await first.waitForScan(started.id);
    expect(report.state).toBe("complete"); expect(report.findings).toHaveLength(1);
    expect(report.findings[0]!.validation).toBe("validated");
    expect(await stat(join(project, ".openhack")).catch(() => null)).toBeNull();
    const row = (await first.listFindings())[0]!;
    await first.updateFinding(row.scanId, row.id, {status: "resolved", note: "Patched locally"});
    const second = workspace(home);
    expect((await second.getFinding(row.scanId, row.id)).note).toBe("Patched locally");
    const next = await second.startScan({path: project}); await second.waitForScan(next.id);
    const findings = await second.listFindings();
    expect(findings).toHaveLength(1); expect(findings[0]!.scanId).toBe(next.id); expect(findings[0]!.status).toBe("resolved");
    expect(await second.listScans()).toHaveLength(2);
    const storage = new Store(project, home);
    expect((await stat(join(storage.dir, "scans", `${next.id}.json`))).mode & 0o777).toBe(0o600);
    expect((await stat(home)).mode & 0o777).toBe(0o700);
  });
  test("only source-review workers receive review-entry output instructions", async () => {
    const {home, project} = await fixture();
    const prompts: {name: string; prompt: string}[] = [];
    const app = workspace(home, {async run(options) {
      prompts.push({name: options.name, prompt: options.prompt});
      return client.run(options);
    }});
    const scan = await app.startScan({path: project});
    expect((await app.waitForScan(scan.id)).state).toBe("complete");
    const recon = prompts.find(item => item.name === "Recon")!;
    expect(recon.prompt).not.toContain("Return exactly one reviews entry");
    expect(prompts.some(item => item.name !== "Recon" && item.prompt.includes("Return exactly one reviews entry"))).toBe(true);
    for (const item of prompts.filter(item => ["Validation", "Advocacy", "Judgment"].includes(item.name))) {
      expect(item.prompt).not.toContain("Return exactly one reviews entry");
    }
  });
  test("settings persist strict typed fields and never write API credentials", async () => {
    const {home} = await fixture(), app = workspace(home);
    const updated = await app.updateSettings({model: "test-model", port: 490, workers: 6, context: "Review auth"});
    expect(updated.port).toBe(490); expect((await workspace(home).getSettings()).workers).toBe(6);
    const stored = JSON.parse(await readFile(join(home, "settings.json"), "utf8"));
    expect(stored.apiKeyConfigured).toBeUndefined(); expect(stored.home).toBeUndefined();
    await expect(app.updateSettings({workers: 0})).rejects.toThrow();
    await expect(app.updateSettings({apiKey: "forbidden"} as never)).rejects.toThrow();
  });
  test("first-run setup progress persists with the workspace and stays out of scan settings", async () => {
    const {home} = await fixture(), app = workspace(home);
    expect((await app.getSettings()).onboarding).toBeUndefined();
    await app.updateSettings({onboarding: {step: 2, provider: "codex", path: "/tmp/project"}});
    expect((await workspace(home).getSettings()).onboarding).toEqual({step: 2, provider: "codex", path: "/tmp/project"});
    await app.updateSettings({onboarding: {step: 3, provider: "codex", path: "/tmp/project", done: true}});
    expect((await workspace(home).getSettings()).onboarding?.done).toBe(true);
    await expect(app.updateSettings({onboarding: {step: 9}})).rejects.toThrow();
    await expect(app.updateSettings({onboarding: {done: true, secret: "x"}} as never)).rejects.toThrow();
  });
  test("failed or interrupted runs can resume while live external owners cannot be claimed", async () => {
    const {home, project} = await fixture(), app = workspace(home);
    const stored = new Store(project, home), report = newReport(project, "test");
    initializeExecution(report, {steps: 2}); await stored.save(report);
    const release = await stored.lock(report.id);
    expect((await app.getScan(report.id)).state).toBe("running");
    await expect(app.resumeScan(report.id)).rejects.toThrow("another process");
    await expect(app.cancelScan(report.id)).rejects.toThrow("another process");
    await release();
    expect((await app.getScan(report.id)).state).toBe("cancelled");
    await app.resumeScan(report.id); expect((await app.waitForScan(report.id)).state).toBe("complete");
  });
  test("cancellation aborts requests, saves a checkpoint, and resumes through the same harness", async () => {
    const {home, project} = await fixture(); let hold = true;
    const blocking: AgentClient = {async run(options) {
      if (!hold) return client.run(options);
      options.signal.throwIfAborted();
      await new Promise<void>((_resolve, reject) => options.signal.addEventListener("abort", () => reject(options.signal.reason), {once: true}));
      throw new Error("unreachable");
    }};
    const app = workspace(home, blocking), started = await app.startScan({path: project});
    const cancelled = await app.cancelScan(started.id); expect(cancelled.state).toBe("cancelled");
    hold = false; await app.resumeScan(started.id); expect((await app.waitForScan(started.id)).state).toBe("complete");
  });
  test("separate project roots keep equal finding fingerprints independently triaged", async () => {
    const {home, project, dir} = await fixture(), other = join(dir, "other"); await mkdir(other);
    await writeFile(join(other, "app.ts"), await readFile(join(project, "app.ts")));
    const app = workspace(home);
    const first = await app.startScan({path: project}); await app.waitForScan(first.id);
    const row = (await app.listFindings())[0]!; await app.updateFinding(row.scanId, row.id, {status: "dismissed"});
    const second = await app.startScan({path: other}); await app.waitForScan(second.id);
    const findings = await app.listFindings(); expect(findings).toHaveLength(2);
    expect(findings.find(item => item.root === other)!.status).toBe("open");
    expect((await app.listScans(project)).map(scan => scan.id)).toEqual([first.id]);
    expect((await app.listFindings(project)).map(finding => finding.root)).toEqual([project]);
    expect((await app.listFindings(other)).map(finding => finding.root)).toEqual([other]);
    const alias = join(dir, "project-alias"); await symlink(project, alias);
    expect((await app.listScans(alias)).map(scan => scan.id)).toEqual([first.id]);
    expect((await app.listFindings(alias)).map(finding => finding.root)).toEqual([project]);
  });
  test("explicit provider-default reasoning survives a configured environment default", async () => {
    const {home} = await fixture(), app = workspace(home);
    const previous = process.env.OPENAI_REASONING_EFFORT;
    try {
      process.env.OPENAI_REASONING_EFFORT = "high";
      expect((await app.getSettings()).reasoning).toBe("high");
      await app.updateSettings({reasoning: null});
      expect((await workspace(home).getSettings()).reasoning).toBeUndefined();
    } finally {
      if (previous === undefined) delete process.env.OPENAI_REASONING_EFFORT;
      else process.env.OPENAI_REASONING_EFFORT = previous;
    }
  });
  test("starting an empty new scan keeps the previous findings visible", async () => {
    const {home, project} = await fixture(), app = workspace(home);
    const first = await app.startScan({path: project}); await app.waitForScan(first.id);
    const old = (await app.listFindings())[0]!;
    const report = newReport(project, "test"); initializeExecution(report, {steps: 2});
    await new Store(project, home).save(report);
    expect((await app.listFindings())[0]!.scanId).toBe(old.scanId);
  });
  test("dead process locks are recoverable and live locks reject a second owner", async () => {
    const {home, project} = await fixture(), store = new Store(project, home), report = newReport(project, "test");
    await store.save(report);
    const path = join(store.dir, "scans", `${report.id}.lock`);
    await writeFile(path, "99999999:dead", {mode: 0o600});
    const release = await store.lock(report.id);
    expect(await store.isRunning(report.id)).toBe(true);
    await expect(store.lock(report.id)).rejects.toThrow("Another process");
    await release(); expect(await store.isRunning(report.id)).toBe(false);
  });
  test("storage refuses a symlink home", async () => {
    const {home, dir} = await fixture(), actual = join(dir, "elsewhere"); await mkdir(actual); await symlink(actual, home);
    await expect(workspace(home).updateSettings({workers: 3})).rejects.toThrow("real directory");
  });
});

test("a finished scan with failed review agents is partial and resumes only unfinished work", async () => {
  const { home, project } = await fixture();
  let failAdvocacy = true;
  const calls: string[] = [];
  const partialClient: AgentClient = { async run(options) {
    calls.push(options.name);
    if (options.name === "Advocacy" && failAdvocacy) throw new Error("Fixture provider failure");
    return client.run(options);
  } };
  const app = workspace(home, partialClient);
  const started = await app.startScan({ path: project });
  // Advocacy keeps failing, so OpenHack auto-resumes to the limit; the scan then settles partial for the user to decide.
  const partial = await settle(app, started.id);
  expect(partial.state).toBe("partial");
  expect(partial.autoResumeAttempts).toBe(3);
  expect(partial.finishedAt).toBeTruthy();
  expect(partial.error).toContain("Fixture provider failure");
  expect(partial.execution!.tasks.some(task => task.role === "research" && task.state === "complete")).toBe(true);
  expect(partial.findings).toHaveLength(1);
  expect(partial.findings[0]!.validation).not.toBe("validated");
  expect((await app.listScans())[0]!.state).toBe("partial");

  // Old reports receive the same classification without rewriting evidence or error history.
  const store = new Store(project, home);
  await store.save({ ...partial, state: "failed", phase: "Scan needs attention" });
  const reportPath = join(store.dir, "scans", `${started.id}.json`);
  const before = await readFile(reportPath, "utf8");
  const legacy = await store.latest(started.id);
  expect(legacy.state).toBe("partial");
  expect(legacy.findings).toEqual(partial.findings);
  expect(legacy.error).toBe(partial.error);
  expect(await readFile(reportPath, "utf8")).toBe(before);

  const previousCalls = calls.length;
  failAdvocacy = false;
  await app.resumeScan(started.id);
  const complete = await app.waitForScan(started.id);
  expect(complete.state).toBe("complete");
  expect(complete.error).toBeUndefined();
  expect(complete.findings[0]!.validation).toBe("validated");
  // The re-judged finding is confirmed, so its proof of concept is written too.
  expect(calls.slice(previousCalls).sort()).toEqual(["Advocacy", "Judgment", "Proof of concept"]);
});

test("a scan with no successful source review remains failed", async () => {
  const { home, project } = await fixture();
  const app = workspace(home, { async run(options) {
    if (options.name !== "Recon") throw new Error("Every source reviewer failed");
    return client.run(options);
  } });
  const started = await app.startScan({ path: project });
  const report = await app.waitForScan(started.id);
  expect(report.state).toBe("failed");
  expect(report.findings).toHaveLength(0);
  expect((await new Store(project, home).latest(started.id)).state).toBe("failed");
});

test("a source snapshot failure stays failed even when a previous attempt made progress", async () => {
  const { home, project } = await fixture();
  const app = workspace(home);
  const started = await app.startScan({ path: project });
  const report = await app.waitForScan(started.id);
  const store = new Store(project, home);
  await store.save({ ...report, state: "failed", error: "Source changed since this checkpoint." });
  expect((await store.latest(started.id)).state).toBe("failed");
});

/**
 * Wait until a scan is truly done: a terminal state where no further automatic resume will fire — a non-partial result,
 * a spend-limit pause (never auto-resumed), or a partial that has used its resume budget. This keys on the real stop
 * conditions rather than timing, so the gap between one run ending and the next automatic resume starting is never
 * mistaken for the end.
 */
async function settle(app: LocalWorkspace, id: string): Promise<import("../../../src/harnesses/code-scanning/types").Report> {
  for (let i = 0; i < 800; i++) {
    const report = await app.getScan(id);
    const terminal = report.state !== "running" && app.activeScanCount === 0;
    const willNotResume = report.state !== "partial" || !!report.paused || (report.autoResumeAttempts ?? 0) >= 3;
    if (terminal && willNotResume) return report;
    await new Promise(resolve => setTimeout(resolve, 10));
  }
  throw new Error("scan did not settle");
}

test("a one-off failed judgment is retried within the run and reaches complete", async () => {
  const { home, project } = await fixture();
  let judged = 0;
  // The first Judgment fails (one agent unfinished → partial with review results); the automatic resume lets it through.
  const app = workspace(home, { async run(options) {
    if (options.name === "Judgment" && judged++ === 0) throw new Error("Subscription CLI returned invalid scanner output");
    return client.run(options);
  } });
  const started = await app.startScan({ path: project });
  const report = await app.waitForScan(started.id);
  expect(report.state).toBe("complete");
  expect(report.autoResumeAttempts ?? 0).toBe(0);
  expect(report.findings).toHaveLength(1);
});

test("a scan completes all source assignments after one malformed subscription tool call", async () => {
  const { home, project } = await fixture();
  await writeFile(join(project, "second.ts"), "export const ready = true;\n");
  const output = (response: unknown) => [
    JSON.stringify({type: "item.completed", item: {type: "agent_message", text: JSON.stringify(response)}}),
    JSON.stringify({type: "turn.completed", usage: {input_tokens: 10, output_tokens: 5, cached_input_tokens: 0}}),
  ].join("\n");
  let turns = 0;
  let researchPrompt = "";
  const research = new CodexClient("test", undefined, {runner: async request => {
    if (request.args.includes("status")) return {stdout: "Logged in using ChatGPT", stderr: "", exitCode: 0};
    const stdout = ++turns === 1
      ? output({response: {kind: "tools", toolCalls: [{name: "read_file", args: {path: "app.ts", start: 0}}]}})
      : turns === 2
      ? output({response: {kind: "tools", toolCalls: [{name: "read_file", args: {path: "app.ts", start: 1}}]}})
      : output({response: {kind: "result", result: withReviews({findings: [candidate]}, researchPrompt)}});
    for (const line of stdout.split("\n")) request.onStdoutLine?.(line);
    return {stdout, stderr: "", exitCode: 0};
  }});
  const app = workspace(home, {async run(options) {
    if (options.name === "Access & identity") {researchPrompt = options.prompt; return research.run(options);}
    return client.run(options);
  }});
  const started = await app.startScan({path: project});
  const report = await app.waitForScan(started.id);
  const saved = await app.getScan(started.id);
  expect(turns).toBe(3);
  expect(report.state).toBe("complete");
  expect(report.autoResumeAttempts ?? 0).toBe(0);
  expect(saved.state).toBe("complete");
  expect(saved.paused).toBeUndefined();
  expect(saved.error).toBeUndefined();
  expect(report.inventory.files).toBe(2);
  expect(new Set(report.readFiles)).toEqual(new Set(["app.ts", "second.ts"]));
  expect(coverageSummary(report)).toMatchObject({planned: 3, completed: 3, limited: 0, partial: false, reasons: []});
  expect(report.execution!.tasks.filter(task => task.role === "research").every(task =>
    task.segments?.every(segment => task.reviews?.some(review => review.key === segmentKey(segment) && review.status === "reviewed")))).toBe(true);
  expect(report.execution!.events.some(event => event.text.includes("Rejected invalid source arguments"))).toBe(true);
  expect(report.findings[0]?.validation).toBe("validated");
});

test("a scan that stays partial stops after the automatic-resume limit, not forever", async () => {
  const { home, project } = await fixture();
  // Every Judgment fails, so the scan is partial on every pass; auto-resume must give up at the limit.
  const app = workspace(home, { async run(options) {
    if (options.name === "Judgment") throw new Error("Subscription CLI returned invalid scanner output");
    return client.run(options);
  } });
  const started = await app.startScan({ path: project });
  const report = await app.waitForScan(started.id);
  expect(report.state).toBe("partial");
  expect(report.autoResumeAttempts).toBe(3);
});

test("cancelling an automatic retry ends the full wait without starting another retry", async () => {
  const { home, project } = await fixture();
  let judged = 0;
  let retryStarted!: () => void;
  const retry = new Promise<void>(resolve => { retryStarted = resolve; });
  const app = workspace(home, { async run(options) {
    if (options.name === "Judgment" && judged++ < 3) throw new Error("Fixture provider failure");
    if (options.name === "Judgment") {
      retryStarted();
      await new Promise<void>((_resolve, reject) => options.signal.addEventListener("abort", () => reject(options.signal.reason), {once: true}));
    }
    return client.run(options);
  } });
  const started = await app.startScan({ path: project });
  const finished = app.waitForScan(started.id);
  await retry;
  await app.cancelScan(started.id);
  const report = await finished;
  expect(report.state).toBe("cancelled");
  expect(report.autoResumeAttempts).toBe(1);
  expect(judged).toBe(4);
});

test("automatic retries share the original spend allowance and explain a spend pause", async () => {
  const { home, project } = await fixture();
  const report = newReport(project, "test"), store = new Store(project, home);
  const failing: AgentClient = { async run(options) {
    if (options.name === "Judgment") {
      await options.beforeRequest?.();
      options.onUsage(2_000_000, 0);
      throw new Error("Fixture provider failure");
    }
    return client.run(options);
  } };
  await scan({report, store, client: failing, steps: 2, signal: AbortSignal.timeout(15000), onChange() {}});
  expect(report.state).toBe("partial");
  report.state = "running";
  report.autoResumeSpentUsd = 24;
  await scan({report, store, client: failing, steps: 2, limits: {autoResume: true, spendUsd: 25, prices: {input: 1, cachedInput: 1, output: 1}}, signal: AbortSignal.timeout(15000), onChange() {}});
  expect(report.paused).toEqual({reason: "spend", limitUsd: 25});
  expect(report.phase).toBe("Paused · spend limit reached");
  expect(report.error).toContain("$25 spend limit");
  expect(report.autoResumeSpentUsd).toBe(26);
  expect(shouldAutoResume(report)).toBe(false);
});

test("a spend stop during comparison is saved as a spend pause", async () => {
  const { home, project } = await fixture();
  const app = workspace(home);
  const started = await app.startScan({path: project});
  const report = await app.waitForScan(started.id);
  expect(report.state).toBe("complete");
  report.state = "running";
  report.findings.push({...report.findings[0]!, id: "duplicate-finding"});
  report.autoResumeSpentUsd = 25;
  let comparisonCalls = 0;
  const comparison: AgentClient = {async run(options) {
    if (options.name === "Compare findings") comparisonCalls++;
    return client.run(options);
  }};
  await scan({report, store: new Store(project, home), client: comparison, steps: 2, limits: {autoResume: true, spendUsd: 25, prices: {input: 1, cachedInput: 1, output: 1}}, signal: AbortSignal.timeout(15000), onChange() {}});
  expect(report.paused).toEqual({reason: "spend", limitUsd: 25});
  expect(report.error).toContain("$25 spend limit");
  expect(comparisonCalls).toBe(1);
  expect(shouldAutoResume(report)).toBe(false);
});

test("ambiguous payment replies during comparison stop after three Retry-After waits", async () => {
  const {home, project} = await fixture();
  const app = workspace(home);
  const started = await app.startScan({path: project});
  const report = await app.waitForScan(started.id);
  expect(report.state).toBe("complete");
  report.state = "running";
  report.findings.push({...report.findings[0]!, id: "duplicate-finding"});
  let calls = 0;
  const comparison: AgentClient = {async run(options) {
    if (options.name === "Compare findings") { calls++; throw new RateLimitError(1, "payment_check"); }
    return client.run(options);
  }};
  await scan({report, store: new Store(project, home), client: comparison, steps: 2,
    signal: AbortSignal.timeout(5000), onChange() {}});
  expect(calls).toBe(4);
  expect(String(report.state)).toBe("partial");
  expect(report.phase).toBe("Paused · provider payment response");
  expect(shouldAutoResume(report)).toBe(false);
});

test("the auto-resume decision retries only recoverable partials, not spend pauses, and stops at the limit", () => {
  const base = { version: 1 as const, id: "s", project: "p", root: "/p", model: "m", startedAt: "", phase: "", inventory: { files: 0, bytes: 0, skipped: 0, limited: false }, readFiles: [], findings: [], usage: { input: 0, output: 0, requests: 0 }, events: [] };
  const report = (over: Partial<import("../../../src/harnesses/code-scanning/types").Report>) => ({ ...base, state: "partial" as const, phase: "Finding comparison incomplete", ...over });
  // A recoverable partial under the attempt budget resumes.
  expect(shouldAutoResume(report({ autoResumeAttempts: 0 }))).toBe(true);
  expect(shouldAutoResume(report({ autoResumeAttempts: 2 }))).toBe(true);
  // A spend-limit pause is never resumed — that would defeat the limit.
  expect(shouldAutoResume(report({ paused: { reason: "spend", limitUsd: 10 } }))).toBe(false);
  expect(shouldAutoResume(report({ paused: { reason: "credits" } }))).toBe(false);
  // An omission alone cannot be repaired by repeating the same source snapshot.
  expect(shouldAutoResume(report({ phase: "Review stopped · incomplete coverage", inventory: { files: 1, bytes: 0, skipped: 1, limited: true } }))).toBe(false);
  // The budget is bounded, so a scan that cannot finish stops instead of looping.
  expect(shouldAutoResume(report({ autoResumeAttempts: 3 }))).toBe(false);
  // Only partials are resumed; a complete or failed scan is left alone.
  expect(shouldAutoResume(report({ state: "complete" }))).toBe(false);
  expect(shouldAutoResume(report({ state: "failed" }))).toBe(false);
});

test("a project's context is added to its own scans, after the system instructions", async () => {
  const {dir, home, project} = await fixture();
  const other = join(dir, "other"); await mkdir(other); await writeFile(join(other, "app.ts"), "export const value = 1;\n");
  const app = workspace(home);
  const context = async (path: string, extra: {context?: string} = {}) => (await app.waitForScan((await app.startScan({path, ...extra})).id)).execution?.context;
  await app.updateSettings({context: "Check auth first."});
  expect(await context(project)).toBe("Check auth first.");
  expect(await app.getProjectSettings(project)).toEqual({context: ""});
  await app.updateProjectSettings(project, {context: "Multi-tenant API."});
  expect(await context(project)).toBe("Check auth first.\n\nAbout this project:\nMulti-tenant API.");
  expect(await context(other)).toBe("Check auth first.");
  // Instructions given for one scan replace the saved ones.
  expect(await context(project, {context: "Only this."})).toBe("Only this.");
  expect((await stat(join(new Store(project, home).dir, "settings.json"))).mode & 0o777).toBe(0o600);
  await expect(app.getProjectSettings(join(dir, "never-scanned"))).rejects.toThrow("Project not found.");
  await expect(app.updateProjectSettings(join(dir, "never-scanned"), {context: "x"})).rejects.toThrow("Project not found.");
});

test("a scan whose system and project instructions are both at their limit can still be resumed", async () => {
  const {home, project} = await fixture();
  let failing = true;
  const app = workspace(home, {async run(options) {
    if (failing && options.name !== "Recon") throw new Error("Provider unavailable");
    return client.run(options);
  }});
  await app.updateSettings({context: "a".repeat(12000)});
  await new Store(project, home).save(newReport(project, "test-model"));
  await app.updateProjectSettings(project, {context: "b".repeat(12000)});
  const first = await app.waitForScan((await app.startScan({path: project})).id);
  expect(first.state).not.toBe("complete");
  expect(first.execution!.context.length).toBeGreaterThan(24000);
  failing = false;
  await app.resumeScan(first.id);
  const resumed = await app.waitForScan(first.id);
  expect(resumed.state).toBe("complete");
  expect(resumed.execution!.context).toBe(first.execution!.context);
}, 30000);

test("a scan on a LiteLLM endpoint is priced from the proxy's /model/info; other endpoints at the same URL are not", async () => {
  // One dollar per million tokens in and out.
  const proxy = Bun.serve({port: 0, hostname: "127.0.0.1", fetch: request => new URL(request.url).pathname === "/v1/model/info"
    ? Response.json({data: [{model_name: "proxy-model", model_info: {mode: "chat", supports_function_calling: true, input_cost_per_token: 1e-6, output_cost_per_token: 1e-6}}]})
    : new Response("not found", {status: 404})});
  try {
    const baseUrl = `http://127.0.0.1:${proxy.port}/v1`;
    const endpoints = [
      {id: "11111111-1111-4111-8111-111111111111", name: "LiteLLM", baseUrl, api: "chat_completions" as const, auth: "none" as const, header: ""},
      {id: "22222222-2222-4222-8222-222222222222", name: "Local server", baseUrl, api: "chat_completions" as const, auth: "none" as const, header: ""},
    ];
    const costs: (number | undefined)[] = [];
    for (const endpoint of endpoints) {
      const {home, project} = await fixture();
      const app = workspace(home);
      await app.updateSettings({customEndpoints: endpoints});
      const started = await app.startScan({path: project, provider: `custom:${endpoint.id}`, model: "proxy-model", workers: 1});
      const finished = await app.waitForScan(started.id);
      expect(finished.state).toBe("complete");
      costs.push(finished.usage.costUsd);
    }
    expect(costs[0]).toBeGreaterThan(0);
    expect(costs[1]).toBeUndefined();
  } finally {
    proxy.stop(true);
  }
});
