import { expect, test } from "bun:test";
import type { FindingRecord, Report } from "../src/shared/contracts";
import { renderScanJson, renderScanMarkdown, renderScanSarif } from "../src/harnesses/code-scanning/report";

const report: Report = {
  version: 1, id: "scan-1", project: "fixture", root: "/fixture", model: "fixture-model",
  startedAt: "2026-01-01T00:00:00.000Z", finishedAt: "2026-01-01T00:01:00.000Z", state: "complete", phase: "Complete",
  inventory: { files: 1, bytes: 12, skipped: 0, limited: false }, readFiles: [], findings: [],
  usage: { input: 0, output: 0, requests: 0 }, events: [],
};

const finding = (overrides: Partial<FindingRecord> = {}): FindingRecord => ({
  key: "scan-1:finding-1", id: "finding-1", scanId: "scan-1", project: "fixture", root: "/fixture",
  title: "SQL injection", severity: "high", cwe: "CWE-89", file: "src/db.ts", line: 10, endLine: 12,
  summary: "User input reaches the query.", evidence: "db.query(`SELECT ${id}`)", dataFlow: "route -> db.query",
  impact: "An attacker can read other users' rows.", remediation: "Use parameterised queries.",
  validation: "validated", validationReason: "Traced the input to the sink.",
  status: "open", note: "", updatedAt: "", ...overrides,
});

test("Markdown report carries severity, CWE, location, validation and triage, and omits rejected findings", () => {
  const markdown = renderScanMarkdown(report, [
    finding({ note: "Fix before release" }),
    finding({ id: "finding-2", key: "scan-1:finding-2", title: "Rejected candidate", validation: "rejected" }),
  ]);
  expect(markdown).toContain("# Security scan: fixture");
  expect(markdown).toContain("## SQL injection");
  expect(markdown).toContain("**Severity:** HIGH");
  expect(markdown).toContain("**CWE:** CWE-89");
  expect(markdown).toContain("`src/db.ts:10-12`");
  expect(markdown).toContain("**Validation:** validated");
  expect(markdown).toContain("**Status:** open");
  expect(markdown).toContain("**Note:** Fix before release");
  expect(markdown).toContain("### Evidence");
  expect(markdown).not.toContain("Rejected candidate");
});

test("Markdown evidence with backticks cannot close its fence", () => {
  const markdown = renderScanMarkdown(report, [finding({ evidence: "```\n## Injected heading\n```" })]);
  const fences = markdown.split("\n").filter(line => /^`{3,}/.test(line));
  expect(fences.length % 2).toBe(0);
  expect(markdown).toContain("## Injected heading");
});

test("SARIF report is 2.1.0 with mapped levels, relative URIs, line regions and fingerprints", () => {
  const sarif = renderScanSarif(report, [
    finding({ severity: "critical", file: "src\\db.ts" }),
    finding({ id: "finding-2", key: "scan-1:finding-2", severity: "medium", cwe: "CWE-79", file: "/src/view.ts", line: 3, endLine: 3 }),
    finding({ id: "finding-3", key: "scan-1:finding-3", severity: "low", cwe: "CWE-16", file: "src/util.ts", line: 1, endLine: 1 }),
    finding({ id: "finding-4", key: "scan-1:finding-4", validation: "rejected" }),
  ]);
  expect(sarif.version).toBe("2.1.0");
  expect(sarif.$schema).toContain("sarif-2.1.0");
  const run = sarif.runs[0]!;
  expect(run.tool.driver.name).toBe("OpenHack");
  expect(run.tool.driver.rules.map(rule => rule.id)).toEqual(["CWE-16", "CWE-79", "CWE-89"]);
  expect(run.results.map(result => result.level)).toEqual(["error", "warning", "note"]);
  expect(run.results[0]!.ruleId).toBe("CWE-89");
  expect(run.results[0]!.locations[0]!.physicalLocation.artifactLocation.uri).toBe("src/db.ts");
  expect(run.results[0]!.locations[0]!.physicalLocation.region).toEqual({ startLine: 10, endLine: 12 });
  expect(run.results[0]!.partialFingerprints).toEqual({ openhackId: "finding-1" });
  expect(run.results[1]!.locations[0]!.physicalLocation.artifactLocation.uri).toBe("src/view.ts");
  expect(run.results).toHaveLength(3);
});

test("JSON report carries the scan and its exported findings", () => {
  const parsed = JSON.parse(renderScanJson(report, [finding()])) as { scan: Report; findings: FindingRecord[] };
  expect(parsed.scan.id).toBe("scan-1");
  expect(parsed.findings.map(item => item.id)).toEqual(["finding-1"]);
});

test("JSON report omits rejected findings and their evidence from the whole export", () => {
  const rejected = finding({
    id: "finding-2", key: "scan-1:finding-2", validation: "rejected",
    title: "Rejected candidate", evidence: "REJECTED-EVIDENCE-MARKER",
  });
  const scan: Report = { ...report, findings: [rejected] };
  const text = renderScanJson(scan, [finding(), rejected]);
  expect(text).not.toContain("REJECTED-EVIDENCE-MARKER");
  expect(text).not.toContain("Rejected candidate");
  const parsed = JSON.parse(text) as { scan: Report; findings: FindingRecord[] };
  expect(parsed.scan.findings).toEqual([]);
  expect(parsed.findings.map(item => item.id)).toEqual(["finding-1"]);

  expect(renderScanJson(scan, [finding(), rejected], { includeRejected: true })).toContain("REJECTED-EVIDENCE-MARKER");
});

test("SARIF escapes special characters in artifact paths and keeps fingerprints", () => {
  const files = ["src/config#old.ts", "src/what?.ts", "src/100%.ts", "src/my file.ts"];
  const sarif = renderScanSarif(report, files.map((file, index) => finding({
    id: `finding-${index}`, key: `scan-1:finding-${index}`, file, line: 1, endLine: 1,
  })));
  const results = sarif.runs[0]!.results;
  expect(results.map(result => result.locations[0]!.physicalLocation.artifactLocation.uri).sort()).toEqual([
    "src/100%25.ts", "src/config%23old.ts", "src/my%20file.ts", "src/what%3F.ts",
  ].sort());
  expect(results.map(result => result.partialFingerprints.openhackId).sort()).toEqual(
    files.map((_, index) => `finding-${index}`).sort(),
  );
});

test("Markdown escapes model-written text so it cannot inject headings, images, HTML or code fences", () => {
  const markdown = renderScanMarkdown(report, [finding({
    title: "Injected\n## Fake title",
    summary: "![tracker](https://attacker.example/pixel.png)\n## Fake heading",
    dataFlow: '<img src="x" onerror="alert(1)">',
    impact: "```js\ninjected\n```",
    remediation: "[fix](https://attacker.example)",
    validationReason: "## Validation heading",
    note: "1. ordered item",
    poc: {
      status: "written", language: "bash", script: "echo hi",
      prerequisites: "## Prereq", expected: "## Expected", warnings: ["## Warning"],
    },
  })]);
  expect(markdown).toContain("## Injected \\#\\# Fake title");
  expect(markdown).not.toContain("\n## Fake heading");
  expect(markdown).not.toContain("![tracker]");
  expect(markdown).toContain("\\[tracker\\]");
  expect(markdown).not.toMatch(/(^|[^\\])<img/);
  expect(markdown).toContain("\\<img");
  expect(markdown).not.toContain("\n```js\ninjected");
  expect(markdown).toContain("\\`\\`\\`js");
  expect(markdown).toContain("### Validation\n\n\\#\\# Validation heading");
  expect(markdown).toContain("- **Note:** 1\\. ordered item");
  expect(markdown).toContain("- \\#\\# Warning");
  expect(markdown).toContain("\\#\\# Prereq");
  expect(markdown).toContain("Expected: \\#\\# Expected");
  expect(markdown).toContain("\\[fix\\](https://attacker.example)");
});

test("Markdown keeps a backtick in a file name inside its code span", () => {
  const markdown = renderScanMarkdown(report, [finding({ file: "src/weird`name.ts" })]);
  expect(markdown).toContain("``src/weird`name.ts:10-12``");
});
