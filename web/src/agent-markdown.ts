import type { Finding } from "../../src/shared/contracts";

const ORDER = ["critical", "high", "medium", "low"];

// Scanned paths and source are untrusted: outrun their backticks so they cannot end the code early.
const ticks = (text: string, min: number) =>
  "`".repeat(
    Math.max(min, ...(text.match(/`+/g) ?? []).map((run) => run.length + 1)),
  );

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
  // A line break would start new markdown blocks even inside a code span.
  const location = `${root ? `${root}/` : ""}${finding.file}:${range}`
    .replace(/\r/g, "\\r")
    .replace(/\n/g, "\\n");
  const span = ticks(location, 1);
  md += `**File:** ${span.length > 1 ? `${span} ${location} ${span}` : `\`${location}\``}\n`;
  md += `\n### Description\n\n${finding.summary}\n`;
  if (finding.impact) md += `\n### Impact\n\n${finding.impact}\n`;
  if (finding.evidence) {
    const fence = ticks(finding.evidence, 3);
    md += `\n### Vulnerable Code\n\n${fence}\n${finding.evidence}\n${fence}\n`;
  }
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
