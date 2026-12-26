import { withReviews } from "./review-fixture";
import { test, expect } from "bun:test";
import { mkdtemp, writeFile, rm } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { newReport, scan, ScanControl } from "../../../src/harnesses/code-scanning/scanner";
import { Store } from "../../../src/harnesses/code-scanning/store";
import type { AgentClient, AgentOptions } from "../../../src/harnesses/code-scanning/openai";
import { ProviderStopError, RateLimitError } from "../../../src/providers/cli-protocol";
import { shouldAutoResume } from "../../../src/harnesses/code-scanning/outcome";
const recon = { overview: "Fixture", stack: [], entryPoints: [], trustBoundaries: [], risks: [] };

async function project(files = 40) {
  const root = await mkdtemp(join(tmpdir(), "openhack-limits-"));
  const body = "// filler\n".repeat(850);
  await Promise.all(Array.from({ length: files }, (_, i) => writeFile(join(root, `file-${i}.ts`), body)));
  return root;
}

test("a scan never runs more agents at once than its ceiling", async () => {
  const root = await project(400);
  try {
    let inFlight = 0, most = 0;
    const client: AgentClient = { async run<T>(o: AgentOptions<T>) {
      inFlight++; most = Math.max(most, inFlight);
      await Bun.sleep(5);
      inFlight--;
      return o.schema.parse(withReviews(o.name === "Recon" ? recon : { findings: [] }, o.prompt));
    } };
    const report = newReport(root, "test");
    await scan({ report, store: new Store(root, join(root, ".openhack")), client, steps: 8, workers: 32, limits: { maxConcurrent: 3 }, signal: AbortSignal.timeout(15000), onChange() {} });
    expect(report.state).toBe("complete");
    expect(most).toBeLessThanOrEqual(3);
    expect(most).toBeGreaterThan(1);
  } finally { await rm(root, { recursive: true, force: true }); }
}, 20000);

test("a rate-limited agent is retried later instead of failing the scan", async () => {
  const root = await project(4);
  try {
    let limited = 0, sawWaiting = false;
    const client: AgentClient = { async run<T>(o: AgentOptions<T>) {
      if (o.name !== "Recon" && limited < 10) { limited++; throw new Error("Rate limit or quota exceeded."); }
      return o.schema.parse(withReviews(o.name === "Recon" ? recon : { findings: [] }, o.prompt));
    } };
    const report = newReport(root, "test");
    await scan({ report, store: new Store(root, join(root, ".openhack")), client, steps: 8, workers: 8, limits: { retryDelayMs: 10, maxRetryDelayMs: 20 }, signal: AbortSignal.timeout(15000), onChange() { if (report.providerWait?.retryAt) sawWaiting = true; } });
    expect(limited).toBe(10);
    expect(sawWaiting).toBe(true);
    expect(report.providerWait).toBeUndefined();
    expect(report.state).toBe("complete");
    // With no published price for the model, no cost is recorded.
    expect(report.usage.costUsd).toBeUndefined();
    expect(report.execution!.events.some(e => e.text.includes("rate-limiting"))).toBe(true);
  } finally { await rm(root, { recursive: true, force: true }); }
}, 20000);

test("a provider recheck stays waiting until a model request succeeds", async () => {
  const root = await project(4);
  try {
    const report = newReport(root, "test");
    const observed: { waiting: boolean; phase: string }[] = [];
    let reconAttempts = 0;
    const client: AgentClient = { async run<T>(o: AgentOptions<T>) {
      if (o.name === "Recon") {
        reconAttempts++;
        observed.push({ waiting: !!report.providerWait, phase: report.phase });
        if (reconAttempts < 3) throw new RateLimitError(10);
        o.onUsage(1, 1);
        observed.push({ waiting: !!report.providerWait, phase: report.phase });
      }
      return o.schema.parse(withReviews(o.name === "Recon" ? recon : { findings: [] }, o.prompt));
    } };
    await scan({ report, store: new Store(root, join(root, ".openhack")), client, steps: 8, workers: 1,
      limits: { retryDelayMs: 10, maxRetryDelayMs: 20 }, signal: AbortSignal.timeout(15_000), onChange() {} });
    expect(report.state).toBe("complete");
    expect(observed).toEqual([
      { waiting: false, phase: "Mapping trust boundaries" },
      { waiting: true, phase: "Waiting for provider" },
      { waiting: true, phase: "Waiting for provider" },
      { waiting: false, phase: "Mapping trust boundaries" },
    ]);
  } finally { await rm(root, { recursive: true, force: true }); }
}, 20_000);

test("an in-flight success does not hide another worker's provider cooldown", async () => {
  const root = await project(40);
  try {
    const report = newReport(root, "test");
    const control = new ScanControl();
    let releaseOther!: () => void;
    const otherHeld = new Promise<void>(resolve => { releaseOther = resolve; });
    let otherFinished!: () => void;
    const otherDone = new Promise<void>(resolve => { otherFinished = resolve; });
    let sawWait!: () => void;
    const waiting = new Promise<void>(resolve => { sawWait = resolve; });
    let reviews = 0;
    const client: AgentClient = { async run<T>(o: AgentOptions<T>) {
      if (o.name === "Recon") return o.schema.parse(recon);
      if (o.name.startsWith("Source review")) {
        reviews++;
        if (reviews === 1) throw new RateLimitError(2000);
        if (reviews === 2) { await otherHeld; otherFinished(); }
      }
      return o.schema.parse(withReviews({ findings: [] }, o.prompt));
    } };
    const running = scan({ report, store: new Store(root, join(root, ".openhack")), client, steps: 8, workers: 2,
      control, limits: { maxConcurrent: 2 }, signal: AbortSignal.timeout(15_000), onChange() { if (report.providerWait) sawWait(); } });
    await waiting;
    releaseOther();
    await otherDone;
    await Bun.sleep(10);
    expect(report.providerWait).toBeDefined();
    expect(report.phase).toBe("Waiting for provider");
    control.recheck();
    await running;
    expect(report.state).toBe("complete");
  } finally { await rm(root, { recursive: true, force: true }); }
}, 20_000);

test("a long provider reset is checked within a minute and Recheck wakes the waiting task", async () => {
  const root = await project(4);
  try {
    let ready = false;
    let signalWaiting!: () => void;
    const waiting = new Promise<void>(resolve => { signalWaiting = resolve; });
    const client: AgentClient = { async run<T>(o: AgentOptions<T>) {
      if (!ready) throw new RateLimitError(12 * 60 * 60 * 1000);
      return o.schema.parse(withReviews(o.name === "Recon" ? recon : { findings: [] }, o.prompt));
    } };
    const report = newReport(root, "test");
    const control = new ScanControl();
    const running = scan({report, store: new Store(root, join(root, ".openhack")), client, steps: 8, workers: 1,
      control, signal: AbortSignal.timeout(15_000), onChange() { if (report.providerWait) signalWaiting(); }});
    await waiting;
    expect(new Date(report.providerWait!.retryAt).getTime() - Date.now()).toBeLessThanOrEqual(60_000);
    ready = true;
    control.recheck();
    await running;
    expect(report.state).toBe("complete");
    expect(report.providerWait).toBeUndefined();
    expect(report.execution!.events.some(event => event.text.includes("Checking the provider again now"))).toBe(true);
  } finally { await rm(root, {recursive: true, force: true}); }
}, 20_000);

test("a permanent provider refusal stops with an actionable reason and keeps the checkpoint", async () => {
  const root = await project(4);
  try {
    let refused = 0;
    const client: AgentClient = { async run<T>(o: AgentOptions<T>) {
      if (o.name !== "Recon") { refused++; throw new ProviderStopError("Provider reports insufficient credits. Add balance, then resume."); }
      return o.schema.parse(withReviews(recon, o.prompt));
    } };
    const report = newReport(root, "test");
    await scan({ report, store: new Store(root, join(root, ".openhack")), client, steps: 2, workers: 1, signal: AbortSignal.timeout(5000), onChange() {} });
    expect(refused).toBe(1);
    expect(report.state).toBe("failed");
    expect(report.error).toContain("insufficient credits");
    expect(report.execution?.tasks.some(task => task.state === "queued")).toBe(true);
    expect(shouldAutoResume(report)).toBe(false);
  } finally { await rm(root, { recursive: true, force: true }); }
});

test("the spend limit stops every agent before its next request, pauses the scan, and Resume continues it", async () => {
  const root = await project(400);
  try {
    let calls = 0;
    const client: AgentClient = { async run<T>(o: AgentOptions<T>) {
      calls++;
      o.onUsage?.(1_000_000, 0, 0); // $10 a call at $10 per million input tokens
      // A slow agent: still working when the limit is reached, unless it is stopped.
      for (let i = 0; i < 20; i++) { o.signal?.throwIfAborted(); await Bun.sleep(10); }
      return o.schema.parse(withReviews(o.name === "Recon" ? recon : { findings: [] }, o.prompt));
    } };
    const report = newReport(root, "test");
    const store = new Store(root, join(root, ".openhack"));
    const started = Date.now();
    await scan({ report, store, client, steps: 8, workers: 6, limits: { spendUsd: 25, prices: { input: 10, cachedInput: 1, output: 30 } }, signal: AbortSignal.timeout(15000), onChange() {} });
    expect(report.state).toBe("partial");
    expect(report.paused).toEqual({ reason: "spend", limitUsd: 25 });
    expect(report.phase).toBe("Paused · spend limit reached");
    expect(report.execution!.tasks.some(t => t.state === "running")).toBe(false);
    expect(report.execution!.tasks.some(t => t.state === "queued")).toBe(true);
    // The agents already working stopped instead of running on.
    expect(Date.now() - started).toBeLessThan(3000);
    // The report keeps what the scan has cost so far, and Resume adds to it.
    const firstRun = report.usage.costUsd!;
    expect(firstRun).toBeGreaterThanOrEqual(25);
    expect(firstRun).toBe(calls * 10);
    const before = calls;
    report.paused = undefined; (report as { state: string }).state = "running";
    await scan({ report, store, client, steps: 8, workers: 6, signal: AbortSignal.timeout(15000), onChange() {} });
    expect(report.state).toBe("complete");
    expect(calls).toBeGreaterThan(before);
    // The resumed run had no prices, so it added nothing; the earlier estimate is kept.
    expect(report.usage.costUsd).toBe(firstRun);
  } finally { await rm(root, { recursive: true, force: true }); }
}, 30000);

test("an answer that crossed the spend limit is kept, so its task is not paid for again on Resume", async () => {
  const root = await project(40);
  try {
    const runs: string[] = [];
    // Like the real clients: ask beforeRequest, pay (onUsage), then check the signal before returning.
    const client: AgentClient = { async run<T>(o: AgentOptions<T>) {
      await o.beforeRequest?.();
      o.signal?.throwIfAborted();
      runs.push(o.name);
      o.onUsage?.(runs.length === 1 ? 3_000_000 : 1000, 0, 0); // the first answer alone costs $30, past the $25 limit
      o.signal?.throwIfAborted();
      return o.schema.parse(withReviews(o.name === "Recon" ? recon : { findings: [] }, o.prompt));
    } };
    const report = newReport(root, "test");
    const store = new Store(root, join(root, ".openhack"));
    await scan({ report, store, client, steps: 8, workers: 1, limits: { spendUsd: 25, prices: { input: 10, cachedInput: 1, output: 30 } }, signal: AbortSignal.timeout(15000), onChange() {} });
    expect(report.paused).toEqual({ reason: "spend", limitUsd: 25 });
    const first = runs[0]!;
    expect(report.execution!.tasks.filter(t => t.state === "complete").length).toBeGreaterThan(0);
    report.paused = undefined; (report as { state: string }).state = "running";
    await scan({ report, store, client, steps: 8, workers: 1, signal: AbortSignal.timeout(15000), onChange() {} });
    expect(report.state).toBe("complete");
    // The task whose answer was already paid for ran once, not again after Resume.
    expect(runs.filter(name => name === first)).toHaveLength(1);
  } finally { await rm(root, { recursive: true, force: true }); }
}, 30000);

test("one agent reaching the spend limit does not throw away another agent's answer already paid for", async () => {
  const root = await project(40);
  try {
    const started: string[] = [];
    let inFlight = 0, crossed = false, other = "";
    const client: AgentClient = { async run<T>(o: AgentOptions<T>) {
      await o.beforeRequest?.();
      o.signal?.throwIfAborted();
      started.push(o.name);
      inFlight++;
      try {
        if (!crossed && inFlight > 1) {
          // This agent's first answer crosses the limit; it then tries a second request and is stopped.
          crossed = true;
          other = started.at(-2)!;
          o.onUsage?.(3_000_000, 0, 0);
          await o.beforeRequest?.();
          o.signal?.throwIfAborted();
        }
        await Bun.sleep(40); // the other agent's answer arrives after the limit was reached
        o.onUsage?.(1000, 0, 0);
        o.signal?.throwIfAborted();
        return o.schema.parse(withReviews(o.name === "Recon" ? recon : { findings: [] }, o.prompt));
      } finally { inFlight--; }
    } };
    const report = newReport(root, "test");
    const store = new Store(root, join(root, ".openhack"));
    await scan({ report, store, client, steps: 8, workers: 2, limits: { spendUsd: 25, prices: { input: 10, cachedInput: 1, output: 30 } }, signal: AbortSignal.timeout(15000), onChange() {} });
    expect(crossed).toBe(true);
    expect(report.paused).toEqual({ reason: "spend", limitUsd: 25 });
    report.paused = undefined; (report as { state: string }).state = "running";
    await scan({ report, store, client, steps: 8, workers: 2, signal: AbortSignal.timeout(15000), onChange() {} });
    expect(report.state).toBe("complete");
    // The agent that was mid-answer when the limit was reached finished its task: it never ran again.
    expect(started.filter(name => name === other)).toHaveLength(1);
  } finally { await rm(root, { recursive: true, force: true }); }
}, 30000);

test("resuming a scan whose earlier requests have no recorded cost keeps the cost unknown", async () => {
  const root = await project(4);
  try {
    const client: AgentClient = { async run<T>(o: AgentOptions<T>) {
      o.onUsage?.(1_000_000, 0, 0);
      return o.schema.parse(withReviews(o.name === "Recon" ? recon : { findings: [] }, o.prompt));
    } };
    const report = newReport(root, "test");
    // As saved before cost was recorded: requests were made, and no cost is known for them.
    report.usage = { input: 5_000_000, output: 0, requests: 5 };
    await scan({ report, store: new Store(root, join(root, ".openhack")), client, steps: 8, workers: 4, limits: { prices: { input: 10, cachedInput: 1, output: 30 } }, signal: AbortSignal.timeout(15000), onChange() {} });
    expect(report.state).toBe("complete");
    expect(report.usage.requests).toBeGreaterThan(5);
    expect(report.usage.costUsd).toBeUndefined();
  } finally { await rm(root, { recursive: true, force: true }); }
}, 20000);
