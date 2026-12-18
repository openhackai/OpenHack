import { codeLanguage } from "./code-language";
import type { Finding, FindingRecord } from "../../src/shared/contracts";
import type { PentestFindingRecord } from "../../src/shared/pentest";

/** A fenced block whose fence is longer than any run of backticks inside, so the text cannot close it early. */
export function fenced(text: string, language = ""): string {
  const longest = Math.max(2, ...(text.match(/`+/g) ?? []).map(run => run.length));
  const fence = "`".repeat(longest + 1);
  return `${fence}${language}\n${text}\n${fence}\n`;
}

const ORDER = ["critical", "high", "medium", "low"];

/** Markdown a coding agent can act on, matching company/app "Copy for Agent". */
export function findingMarkdown(
  finding: Finding,
  root?: string,
  heading = "##",
) {
  const range =
    finding.endLine && finding.endLine !== finding.line
      ? `${finding.line}-${finding.endLine}`
      : `${finding.line}`;
  let md = `${heading} ${finding.title}\n\n`;
  md += `**Severity:** ${finding.severity.toUpperCase()}\n`;
  md += `**Category:** ${finding.cwe}\n`;
  md += `**File:** \`${root ? `${root}/` : ""}${finding.file}:${range}\`\n`;
  md += `\n### Description\n\n${finding.summary}\n`;
  if (finding.impact) md += `\n### Impact\n\n${finding.impact}\n`;
  if (finding.evidence) md += `\n### Vulnerable Code\n\n${fenced(finding.evidence, codeLanguage(finding.file))}`;
  if (finding.dataFlow) md += `\n### Data Flow\n\n${finding.dataFlow}\n`;
  if (finding.poc?.status === "written" && finding.poc.script) {
    md += `\n### Proof of Concept (not run)\n\nWritten by a model from the scanned code. Read it before running it.\n\n`;
    if (finding.poc.warnings?.length) md += `Check first:\n${finding.poc.warnings.map(warning => `- ${warning}`).join("\n")}\n\n`;
    if (finding.poc.prerequisites) md += `${finding.poc.prerequisites}\n\n`;
    md += fenced(finding.poc.script, finding.poc.language ?? "");
    if (finding.poc.expected) md += `\nExpected: ${finding.poc.expected}\n`;
  }
  if (finding.remediation)
    md += `\n### Recommended Fix\n\n${finding.remediation}\n`;
  return md.trim();
}

/** Several findings as one task, most severe first. */
export function findingsMarkdown(
  findings: (Finding & { root?: string; project?: string })[],
  context: { project?: string; root?: string } = {},
) {
  const sorted = [...findings].sort(
    (a, b) => ORDER.indexOf(a.severity) - ORDER.indexOf(b.severity),
  );
  if (sorted.length === 1)
    return findingMarkdown(sorted[0]!, sorted[0]!.root ?? context.root);
  const scope = context.project
    ? `in \`${context.project}\`${context.root ? ` (\`${context.root}\`)` : ""}`
    : "across these projects";
  let md = `# Fix ${sorted.length} security findings ${scope}\n\n`;
  md +=
    "Work through them in order. For each one, confirm the issue in the code, apply the recommended fix, and keep behaviour otherwise unchanged.\n\n";
  md += sorted
    .map((finding, index) =>
      findingMarkdown(
        { ...finding, title: `${index + 1}. ${finding.title}` },
        finding.root ?? context.root,
        "##",
      ),
    )
    .join("\n\n---\n\n");
  return md;
}

/** A pentest finding as a task: reproduce against the running app, fix the cause, re-run the proof. */
export function pentestFindingMarkdown(finding: PentestFindingRecord, heading = "##") {
  let md = `${heading} ${finding.title}\n\n`;
  md += `**Severity:** ${finding.severity.toUpperCase()}\n`;
  md += `**Category:** ${finding.cwe}${finding.vulnerability_class ? ` (${finding.vulnerability_class})` : ""}\n`;
  md += `**Endpoint:** \`${finding.endpoint}\`\n`;
  md += `**Target:** ${finding.targetUrl}\n`;
  if (finding.impact) md += `\n### Impact\n\n${finding.impact}\n`;
  if (finding.steps) md += `\n### Steps to Reproduce\n\n${finding.steps}\n`;
  if (finding.request_evidence) md += `\n### Request\n\n${fenced(finding.request_evidence, "http")}`;
  if (finding.response_evidence) md += `\n### Response\n\n${fenced(finding.response_evidence, "http")}`;
  if (finding.poc?.script) md += `\n### Proof of Concept\n\n${fenced(finding.poc.script)}`;
  if (finding.remediation) md += `\n### Recommended Fix\n\n${finding.remediation}\n`;
  return md.trim();
}

/** Code and pentest findings together, most severe first. */
export function mixedFindingsMarkdown(findings: (FindingRecord | PentestFindingRecord)[]) {
  const code = findings.filter((finding): finding is FindingRecord => !("source" in finding));
  const pentest = findings.filter((finding): finding is PentestFindingRecord => "source" in finding);
  if (!pentest.length) return findingsMarkdown(code);
  if (!code.length && pentest.length === 1) return pentestFindingMarkdown(pentest[0]!);
  const sorted = [...findings].sort((a, b) => ORDER.indexOf(a.severity) - ORDER.indexOf(b.severity));
  let md = `# Fix ${sorted.length} security findings\n\n`;
  md += "Work through them in order. For each one, confirm the issue, apply the recommended fix, and keep behaviour otherwise unchanged.\n\n";
  md += sorted.map((finding, index) => "source" in finding
    ? pentestFindingMarkdown({ ...finding, title: `${index + 1}. ${finding.title}` })
    : findingMarkdown({ ...finding, title: `${index + 1}. ${finding.title}` }, finding.root)).join("\n\n---\n\n");
  return md;
}
