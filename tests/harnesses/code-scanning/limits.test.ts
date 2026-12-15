import { withReviews } from "./review-fixture";
import { test, expect } from "bun:test";
import { mkdtemp, writeFile, rm } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { newReport, scan } from "../../../src/harnesses/code-scanning/scanner";
import { Store } from "../../../src/harnesses/code-scanning/store";
import type { AgentClient, AgentOptions } from "../../../src/harnesses/code-scanning/openai";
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
    let limited = 0;
    const client: AgentClient = { async run<T>(o: AgentOptions<T>) {
      if (o.name !== "Recon" && limited < 2) { limited++; throw new Error("Rate limit or quota exceeded."); }
      return o.schema.parse(withReviews(o.name === "Recon" ? recon : { findings: [] }, o.prompt));
    } };
    const report = newReport(root, "test");
    await scan({ report, store: new Store(root, join(root, ".openhack")), client, steps: 8, workers: 8, limits: { retryDelayMs: 10 }, signal: AbortSignal.timeout(15000), onChange() {} });
    expect(limited).toBe(2);
    expect(report.state).toBe("complete");
    expect(report.execution!.events.some(e => e.text.includes("rate-limiting"))).toBe(true);
  } finally { await rm(root, { recursive: true, force: true }); }
}, 20000);

test("the spend limit stops every agent at once, pauses the scan, and Resume continues it", async () => {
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
    // Hard stop: the agents already working were stopped, not left to finish.
    expect(Date.now() - started).toBeLessThan(3000);
    const before = calls;
    report.paused = undefined; (report as { state: string }).state = "running";
    await scan({ report, store, client, steps: 8, workers: 6, signal: AbortSignal.timeout(15000), onChange() {} });
    expect(report.state).toBe("complete");
    expect(calls).toBeGreaterThan(before);
  } finally { await rm(root, { recursive: true, force: true }); }
}, 30000);
