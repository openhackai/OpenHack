// Scores scan reports against an expected-findings fixture. No model calls.
import { readFileSync } from "node:fs";
import { evaluateFindings } from "../src/harnesses/code-scanning/evaluate";

const args = process.argv.slice(2);
const value = (flag: string) => { const index = args.indexOf(flag); return index >= 0 ? args[index + 1] : undefined; };
if (args.includes("--help") || args.includes("-h")) {
  console.log("Usage: bun scripts/eval.ts --expected <expected.json> --report <scan.json> [--json]");
  process.exit(0);
}
const expectedPath = value("--expected"), reportPath = value("--report");
if (!expectedPath || !reportPath) { console.error("Provide --expected and --report. See --help."); process.exit(2); }
const expected = (JSON.parse(readFileSync(expectedPath, "utf8")) as { findings?: { file: string; cwe: string; title?: string }[] }).findings ?? [];
const report = JSON.parse(readFileSync(reportPath, "utf8")) as { findings?: { file?: string; cwe?: string; title?: string; severity?: string }[] };
const result = evaluateFindings(expected, report.findings ?? []);
if (args.includes("--json")) console.log(JSON.stringify(result, null, 2));
else {
  console.log(`findings: expected ${result.expected}, reported ${result.reported}, matched ${result.matched}`);
  console.log(`precision ${result.precision}, recall ${result.recall}, f1 ${result.f1}`);
  if (result.missed.length) console.log(`missed:\n${result.missed.map(item => `  - ${item.file} ${item.cwe} ${item.title ?? ""}`).join("\n")}`);
  if (result.falsePositives.length) console.log(`unmatched reported:\n${result.falsePositives.map(item => `  - ${item.file ?? "?"} ${item.cwe ?? "?"} ${item.title ?? ""}`).join("\n")}`);
}
