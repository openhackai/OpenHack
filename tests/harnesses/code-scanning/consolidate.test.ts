import { expect, test } from "bun:test";
import { applyGroups, compareFindings } from "../../../src/harnesses/code-scanning/consolidate";
import type { Finding } from "../../../src/harnesses/code-scanning/types";

function finding(id: string, cwe = "CWE-200"): Finding {
  return { id, cwe, title: id, file: id + ".ts", line: 1, endLine: 1, evidence: id, severity: "medium",
    dataFlow: "one flow", impact: "one impact", remediation: "fix", summary: "summary",
    validation: "validated", validationReason: "Judge reviewed the source." };
}

test("comparison retains original evidence and rejects conflicting IDs, unknown IDs and protected triage", async () => {
  const a = finding("a"), b = finding("b"), c = finding("c", "CWE-89");
  const original = [a, b, c];
  const result = await compareFindings(original, { async run(o) {
    return o.schema.parse({ groups: [{ primary: "a", duplicates: ["b"] }, { primary: "a", duplicates: ["outside"] }] });
  } }, { signal: new AbortController().signal, onEvent() {}, onUsage() {} });
  const merged = applyGroups(original, result, new Set());
  expect(merged).toEqual([{ ...a, duplicateReports: [b] }, c]);
  expect(a.duplicateReports).toBeUndefined();
  expect(applyGroups(original, result, new Set(["b"]))).toEqual(original);
  for (const groups of [
    [{ primary: "a", duplicates: ["c"] }],
    [{ primary: "a", duplicates: ["b", "absent"] }],
    [{ primary: "a", duplicates: ["b"] }, { primary: "b", duplicates: ["a"] }],
    [{ primary: "a", duplicates: ["a"] }],
  ]) expect(applyGroups(original, groups, new Set())).toEqual(original);
});

test("singletons and disputed judgments do not trigger a comparison", async () => {
  const a = finding("a"), b = finding("b");
  b.validation = "uncertain";
  const groups = await compareFindings([a, b], { run() { throw new Error("unexpected model request"); } },
    { signal: new AbortController().signal, onEvent() {}, onUsage() {} });
  expect(groups).toEqual([]);
});

test("different CWE labels may describe the same source statement", async () => {
  const first = finding("one", "CWE-269");
  const second = { ...finding("two", "CWE-915"), file: first.file };
  const original = [first, second];
  const groups = await compareFindings(original, { async run(o) {
    expect(o.prompt).toContain("different CWE labels");
    return o.schema.parse({groups: [{primary: first.id, duplicates: [second.id]}]});
  } }, { signal: new AbortController().signal, onEvent() {}, onUsage() {} });
  expect(applyGroups(original, groups, new Set())).toEqual([{...first, duplicateReports: [second]}]);
});
