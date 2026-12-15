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

test("a scan stops starting agents at its spend limit and can be resumed", async () => {
  const root = await project(400);
  try {
    const client: AgentClient = { async run<T>(o: AgentOptions<T>) {
      o.onUsage?.(1_000_000, 0, 0); // $10 a call at $10 per million input tokens
      return o.schema.parse(withReviews(o.name === "Recon" ? recon : { findings: [] }, o.prompt));
    } };
    const report = newReport(root, "test");
    await scan({ report, store: new Store(root, join(root, ".openhack")), client, steps: 8, workers: 1, limits: { spendUsd: 25, prices: { input: 10, cachedInput: 1, output: 30 } }, signal: AbortSignal.timeout(15000), onChange() {} });
    expect(report.state).toBe("partial");
    expect(report.phase).toBe("Spend limit reached");
    expect(report.error).toContain("$25 spend limit");
    expect(report.execution!.tasks.some(t => t.state === "queued")).toBe(true);
    expect(report.usage.requests).toBeLessThanOrEqual(4);
  } finally { await rm(root, { recursive: true, force: true }); }
}, 20000);
