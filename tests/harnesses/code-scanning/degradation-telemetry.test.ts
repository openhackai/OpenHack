import { test, expect } from "bun:test";
import { mkdtemp, writeFile, rm } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { coverageSummary } from "../../../src/harnesses/code-scanning/coverage";
import { newReport, scan } from "../../../src/harnesses/code-scanning/scanner";
import { Store } from "../../../src/harnesses/code-scanning/store";
import { degradationStages, reportSchema, type DegradationStage } from "../../../src/harnesses/code-scanning/types";
import type { AgentClient, AgentOptions } from "../../../src/harnesses/code-scanning/openai";
import { withReviews } from "./review-fixture";

const recon = { overview: "Fixture", stack: [], entryPoints: [], trustBoundaries: [], risks: [] };
const zeroDegradations = () => Object.fromEntries(degradationStages.map(stage => [stage, 0])) as Record<DegradationStage, number>;

async function fixtureProject(files: Record<string, string>) {
  const root = await mkdtemp(join(tmpdir(), "openhack-degradation-"));
  for (const [name, content] of Object.entries(files)) await writeFile(join(root, name), content);
  return root;
}

const candidateFor = (file: string, evidence: string, cwe: string, title: string, line = 1) => ({
  title,
  severity: "high" as const,
  cwe,
  file,
  line,
  endLine: line,
  summary: "Untrusted input reaches sensitive sink.",
  evidence,
  dataFlow: `${file}:${line} passes input directly.`,
  impact: "Unauthorized behavior.",
  remediation: "Validate and sanitize input.",
});

test("records poc_unavailable and consolidation_unavailable without leaking raw error secrets", async () => {
  const root = await fixtureProject({
    "app.ts": "export function a(x: string) { return eval(x); }\nexport function b(y: string) { return eval(y); }\n",
  });
  const fakeSecret = "sk-fake-secret-do-not-leak-12345";
  try {
    let submitted = false;
    const client: AgentClient = {
      async run<T>(o: AgentOptions<T>) {
        if (o.name === "Recon") return o.schema.parse(recon);
        if (o.name === "Compare findings") throw new Error(`Upstream boom: ${fakeSecret}`);
        if (o.name === "Proof of concept") throw new Error(`Model error quoting ${fakeSecret}`);
        if (o.name === "Advocacy" || o.name === "Validation" || o.name === "Judgment") {
          return o.schema.parse({ verdict: "validated", reason: "Confirmed in source.", severity: "high" });
        }
        if (!submitted) {
          submitted = true;
          return o.schema.parse(withReviews({
            findings: [
              candidateFor("app.ts", "export function a(x: string) { return eval(x); }", "CWE-95", "Eval injection A", 1),
              candidateFor("app.ts", "export function b(y: string) { return eval(y); }", "CWE-95", "Eval injection B", 2),
            ],
          }, o.prompt));
        }
        return o.schema.parse(withReviews({ findings: [] }, o.prompt));
      },
    };
    const report = newReport(root, "test");
    await scan({ report, store: new Store(root, join(root, ".openhack")), client, steps: 8, workers: 4, signal: AbortSignal.timeout(15000), onChange() {} });

    expect(report.state).toBe("partial");
    expect(report.phase).toBe("Finding comparison incomplete");
    expect(report.findings.every(f => f.validation === "validated" && f.poc?.status === "unavailable")).toBe(true);

    const degradations = report.execution!.degradations ?? [];
    expect(degradations.some(d => d.stage === "poc_unavailable")).toBe(true);
    expect(degradations.some(d => d.stage === "consolidation_unavailable")).toBe(true);
    expect(JSON.stringify(degradations)).not.toContain(fakeSecret);

    const summary = coverageSummary(report);
    expect(summary.degradations.poc_unavailable).toBe(2);
    expect(summary.degradations.consolidation_unavailable).toBe(1);
    expect(summary.partial).toBe(true);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
}, 20000);

test("records verdict_downgraded when reviewer stops at tool_limit", async () => {
  const root = await fixtureProject({
    "app.ts": "export function run(x: string) { return eval(x); }\n",
  });
  try {
    let submitted = false;
    const client: AgentClient = {
      async run<T>(o: AgentOptions<T>) {
        if (o.name === "Recon") return o.schema.parse(recon);
        if (o.name === "Advocacy") {
          o.onFinish?.("tool_limit");
          return o.schema.parse({ verdict: "validated", reason: "Cut off at limit.", severity: "high" });
        }
        if (o.name === "Validation" || o.name === "Judgment") {
          return o.schema.parse({ verdict: "validated", reason: "Confirmed.", severity: "high" });
        }
        if (!submitted) {
          submitted = true;
          return o.schema.parse(withReviews({
            findings: [candidateFor("app.ts", "export function run(x: string) { return eval(x); }", "CWE-95", "Eval injection", 1)],
          }, o.prompt));
        }
        return o.schema.parse(withReviews({ findings: [] }, o.prompt));
      },
    };
    const report = newReport(root, "test");
    await scan({ report, store: new Store(root, join(root, ".openhack")), client, steps: 8, workers: 4, signal: AbortSignal.timeout(15000), onChange() {} });

    expect(report.findings[0]?.validation).toBe("uncertain");
    const summary = coverageSummary(report);
    expect(summary.degradations.verdict_downgraded).toBe(1);
    expect(report.execution!.degradations?.some(d => d.stage === "verdict_downgraded" && d.summary.includes("tool-round limit"))).toBe(true);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
}, 20000);

test("records research_recovery and rate_limit_backoff telemetry", async () => {
  const root = await fixtureProject({
    "app.ts": "export const ok = 1;\n",
  });
  try {
    let rateLimitedOnce = false;
    let unreviewedOnce = false;
    const client: AgentClient = {
      async run<T>(o: AgentOptions<T>) {
        if (o.name === "Recon") return o.schema.parse(recon);
        if (!rateLimitedOnce) {
          rateLimitedOnce = true;
          throw new Error("Rate limit 429 too many requests");
        }
        if (!unreviewedOnce && o.prompt.includes("REVIEW KEY")) {
          unreviewedOnce = true;
          const keys = [...o.prompt.matchAll(/^REVIEW KEY (.+)$/gm)].map(m => m[1]!);
          return o.schema.parse({
            findings: [],
            reviews: keys.map(key => ({ key, status: "unreviewed", defect: "none", reason: "Skipped on first pass." })),
          });
        }
        return o.schema.parse(withReviews({ findings: [] }, o.prompt));
      },
    };
    const report = newReport(root, "test");
    await scan({
      report,
      store: new Store(root, join(root, ".openhack")),
      client,
      steps: 8,
      workers: 4,
      limits: { retryDelayMs: 5 },
      signal: AbortSignal.timeout(15000),
      onChange() {},
    });

    expect(report.state).toBe("complete");
    const summary = coverageSummary(report);
    expect(summary.degradations.rate_limit_backoff).toBe(1);
    expect(summary.degradations.research_recovery).toBe(1);
    const backoff = report.execution!.degradations?.find(d => d.stage === "rate_limit_backoff");
    expect(backoff?.retry).toBe(1);
    expect(backoff?.slots).toBeGreaterThanOrEqual(1);
    const recovery = report.execution!.degradations?.find(d => d.stage === "research_recovery");
    expect(recovery?.count).toBe(1);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
}, 20000);

test("legacy reports without execution.degradations parse cleanly with zero counts", () => {
  const legacy = newReport("/tmp/legacy", "test");
  legacy.state = "complete";
  legacy.execution = {
    version: 1,
    workers: 2,
    steps: 4,
    context: "",
    paused: false,
    elapsed: 1,
    cached: 0,
    tasks: [],
    events: [],
    planVersion: 2,
  };
  const parsed = reportSchema.parse(legacy);
  expect(parsed.execution?.degradations).toBeUndefined();
  const summary = coverageSummary(parsed);
  expect(summary.degradations).toEqual(zeroDegradations());
  expect(summary.partial).toBe(false);
  expect(summary.reasons).toEqual([]);
});
