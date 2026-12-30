import type { FindingRecord, Report } from "../../shared/contracts";
import { rank, type Status } from "./types";
import { version } from "../../../package.json";

/** Report formats `openhack export` and `GET /api/scans/:id/report` can render. */
export const scanReportFormats = ["markdown", "sarif", "json"] as const;
export type ScanReportFormat = typeof scanReportFormats[number];

export interface ScanReportOptions {
  /** Include findings the validator rejected. Rejected findings are left out by default. */
  includeRejected?: boolean;
  /** Only include findings with this triage status. */
  status?: Status;
}

/** Findings a report carries, most severe first. Rejected findings are omitted unless asked for. */
function exportedFindings(findings: FindingRecord[], options: ScanReportOptions = {}): FindingRecord[] {
  return findings
    .filter(finding => (options.includeRejected || finding.validation !== "rejected") && (!options.status || finding.status === options.status))
    .sort((a, b) => rank(a.severity) - rank(b.severity) || a.file.localeCompare(b.file) || a.line - b.line);
}

/** A fenced block whose fence is longer than any run of backticks inside, so evidence cannot close it early. */
function fenced(text: string, language = ""): string {
  const longest = Math.max(2, ...(text.match(/`+/g) ?? []).map(run => run.length));
  const fence = "`".repeat(longest + 1);
  return `${fence}${language}\n${text}\n${fence}`;
}

const languageAliases: Record<string, string> = {
  tsx: "typescript", jsx: "javascript", mjs: "javascript", cjs: "javascript",
  vue: "xml", svelte: "xml", h: "c", hpp: "cpp", kts: "kotlin", gemfile: "ruby",
  procfile: "bash", toml: "ini", conf: "ini", config: "ini", gql: "graphql",
};

function codeLanguage(path: string): string {
  const key = path.toLowerCase().split(/[/.]/).pop() ?? "";
  if (!/^[a-z0-9_+-]+$/.test(key)) return "";
  return Object.hasOwn(languageAliases, key) ? languageAliases[key]! : key;
}

/** A Markdown report a person or a coding agent can act on. */
export function renderScanMarkdown(report: Report, findings: FindingRecord[], options: ScanReportOptions = {}): string {
  const exported = exportedFindings(findings, options);
  const lines: string[] = [
    `# Security scan: ${report.project}`,
    "",
    `- **Scan:** ${report.id}`,
    `- **State:** ${report.state}`,
    `- **Model:** ${report.model}`,
    `- **Started:** ${report.startedAt}`,
    `- **Finished:** ${report.finishedAt ?? "—"}`,
    `- **Findings:** ${exported.length}`,
  ];
  if (report.error) lines.push(`- **Error:** ${report.error}`);
  lines.push("");
  if (!exported.length) return `${lines.join("\n")}No findings to report.\n`;
  for (const finding of exported) {
    const range = finding.endLine && finding.endLine !== finding.line ? `${finding.line}-${finding.endLine}` : `${finding.line}`;
    lines.push(
      `## ${finding.title}`,
      "",
      `- **Severity:** ${finding.severity.toUpperCase()}`,
      `- **CWE:** ${finding.cwe}`,
      `- **Location:** \`${finding.file}:${range}\``,
      `- **Validation:** ${finding.validation}`,
      `- **Status:** ${finding.status}`,
    );
    if (finding.note) lines.push(`- **Note:** ${finding.note}`);
    lines.push("", "### Summary", "", finding.summary);
    if (finding.validationReason) lines.push("", "### Validation", "", finding.validationReason);
    if (finding.evidence) lines.push("", "### Evidence", "", fenced(finding.evidence, codeLanguage(finding.file)));
    if (finding.dataFlow) lines.push("", "### Data Flow", "", finding.dataFlow);
    if (finding.impact) lines.push("", "### Impact", "", finding.impact);
    if (finding.poc?.status === "written" && finding.poc.script) {
      lines.push("", "### Proof of Concept (not run)", "", "Written by a model from the scanned code. Read it before running it.");
      if (finding.poc.warnings?.length) lines.push("", "Check first:", ...finding.poc.warnings.map(warning => `- ${warning}`));
      if (finding.poc.prerequisites) lines.push("", finding.poc.prerequisites);
      lines.push("", fenced(finding.poc.script, finding.poc.language ?? ""));
      if (finding.poc.expected) lines.push("", `Expected: ${finding.poc.expected}`);
    }
    if (finding.remediation) lines.push("", "### Recommended Fix", "", finding.remediation);
    lines.push("");
  }
  return `${lines.join("\n").replace(/\n+$/, "")}\n`;
}

export interface SarifLog {
  $schema: string;
  version: "2.1.0";
  runs: Array<{
    tool: {
      driver: {
        name: string;
        version: string;
        informationUri: string;
        rules: Array<{ id: string; name: string; shortDescription: { text: string }; fullDescription: { text: string } }>;
      };
    };
    results: Array<{
      ruleId: string;
      level: "error" | "warning" | "note";
      message: { text: string };
      locations: Array<{
        physicalLocation: {
          artifactLocation: { uri: string };
          region: { startLine: number; endLine: number };
        };
      }>;
      partialFingerprints: { openhackId: string };
    }>;
  }>;
}

const sarifLevel = { critical: "error", high: "error", medium: "warning", low: "note" } as const;

/** A forward-slash path relative to the scanned project, as SARIF artifact URIs must be. */
function sarifUri(file: string): string {
  let uri = file.replace(/\\/g, "/").replace(/^[a-zA-Z]:\//, "").replace(/^\/+/, "").replace(/^(\.\/)+/, "");
  while (uri.startsWith("../")) uri = uri.slice(3);
  return uri || "unknown";
}

/** A SARIF 2.1.0 log GitHub Code Scanning and other SARIF consumers can ingest. */
export function renderScanSarif(report: Report, findings: FindingRecord[], options: ScanReportOptions = {}): SarifLog {
  const exported = exportedFindings(findings, options);
  const rules = [...new Set(exported.map(finding => finding.cwe))].sort().map(cwe => ({
    id: cwe,
    name: cwe,
    shortDescription: { text: cwe },
    fullDescription: { text: cwe },
  }));
  return {
    $schema: "https://json.schemastore.org/sarif-2.1.0.json",
    version: "2.1.0",
    runs: [{
      tool: {
        driver: {
          name: "OpenHack",
          version,
          informationUri: "https://github.com/aijadugar/OpenHack",
          rules,
        },
      },
      results: exported.map(finding => {
        const startLine = Math.max(1, Math.floor(finding.line) || 1);
        const endLine = Math.max(startLine, Math.floor(finding.endLine) || startLine);
        return {
          ruleId: finding.cwe,
          level: sarifLevel[finding.severity],
          message: { text: finding.title },
          locations: [{
            physicalLocation: {
              artifactLocation: { uri: sarifUri(finding.file) },
              region: { startLine, endLine },
            },
          }],
          partialFingerprints: { openhackId: finding.id },
        };
      }),
    }],
  };
}

/** The scan and its exported findings as JSON, for automation. */
export function renderScanJson(report: Report, findings: FindingRecord[], options: ScanReportOptions = {}): string {
  return `${JSON.stringify({ scan: report, findings: exportedFindings(findings, options) }, null, 2)}\n`;
}

/** Render a scan report in one format, as text ready to write to stdout, a file or an HTTP response. */
export function renderScanReport(report: Report, findings: FindingRecord[], format: ScanReportFormat, options: ScanReportOptions = {}): string {
  if (format === "markdown") return renderScanMarkdown(report, findings, options);
  if (format === "json") return renderScanJson(report, findings, options);
  return `${JSON.stringify(renderScanSarif(report, findings, options), null, 2)}\n`;
}
