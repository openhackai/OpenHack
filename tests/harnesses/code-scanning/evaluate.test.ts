import { expect, test } from "bun:test";
import { evaluateFindings } from "../../../src/harnesses/code-scanning/evaluate";

test("matches file and CWE case-insensitively and counts misses and false positives", () => {
  const result = evaluateFindings(
    [{ file: "server.js", cwe: "CWE-89" }, { file: "server.js", cwe: "CWE-22" }],
    [{ file: "./server.js", cwe: "cwe-89" }, { file: "other.js", cwe: "CWE-79" }],
  );
  expect(result).toMatchObject({ expected: 2, reported: 2, matched: 1, precision: 0.5, recall: 0.5, f1: 0.5 });
  expect(result.missed).toHaveLength(1);
  expect(result.falsePositives).toHaveLength(1);
});

test("a clean report scores zero precision and recall", () => {
  expect(evaluateFindings([{ file: "a.js", cwe: "CWE-79" }], [])).toMatchObject({ matched: 0, precision: 0, recall: 0, f1: 0 });
});
