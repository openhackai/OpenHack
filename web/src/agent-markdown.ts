import type { Finding } from "../../src/shared/contracts";

const ORDER = ["critical", "high", "medium", "low"];

/** Longest run of consecutive backticks in `value`. */
function longestBacktickRun(value: string): number {
  return Math.max(0, ...(value.match(/`+/g) ?? []).map((run) => run.length));
}

/**
 * Collapses line breaks in a field that must stay on one Markdown line.
 * Titles, paths and labels come from the model or the scanned repository;
 * a newline there would start a new heading or paragraph.
 */
function singleLine(value: string): string {
  return value.replace(/[\r\n\u2028\u2029]+/g, " ");
}

/** An inline code span that `value` cannot close early. */
function inlineCode(value: string): string {
  const text = singleLine(value);
  const fence = "`".repeat(longestBacktickRun(text) + 1);
  const pad = text.startsWith("`") || text.endsWith("`") ? " " : "";
  return `${fence}${pad}${text}${pad}${fence}`;
}

/**
 * A fenced block that `code` cannot close. Evidence is verbatim repository
 * source, so it may contain its own ``` line; the fence must be longer than
 * any backtick run inside it or the rest of the excerpt becomes live Markdown
 * (and instructions) for the agent that receives it.
 */
function fencedCode(code: string): string {
  const fence = "`".repeat(Math.max(3, longestBacktickRun(code) + 1));
  return `${fence}\n${code}\n${fence}`;
}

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
  let md = `${heading} ${singleLine(finding.title)}\n\n`;
  md += `**Severity:** ${finding.severity.toUpperCase()}\n`;
  md += `**Category:** ${singleLine(finding.cwe)}\n`;
  md += `**File:** ${inlineCode(`${root ? `${root}/` : ""}${finding.file}:${range}`)}\n`;
  md += `\n### Description\n\n${finding.summary}\n`;
  if (finding.impact) md += `\n### Impact\n\n${finding.impact}\n`;
  if (finding.evidence)
    md += `\n### Vulnerable Code\n\n${fencedCode(finding.evidence)}\n`;
  if (finding.dataFlow) md += `\n### Data Flow\n\n${finding.dataFlow}\n`;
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
    ? `in ${inlineCode(context.project)}${context.root ? ` (${inlineCode(context.root)})` : ""}`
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
