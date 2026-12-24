import type { FindingRecord } from "../../shared/contracts";
import { scanMatchesFilter, type ScanExportFilter, type ScanExportFormat } from "../../shared/scan-export";
import { severities, type Report, type Severity } from "./types";

/** A saved scan and its findings with their triage. */
export interface ScanHistoryEntry { scan: Report; findings: FindingRecord[] }

/**
 * What an export holds of a scan: its metadata, outcome and findings with their
 * triage. The agents' execution trace, event log, file lists and recon notes
 * stay in the dashboard; they are working state, not results.
 */
export interface ExportedScan {
  number: number;
  id: string;
  project: string;
  root: string;
  provider: string | null;
  model: string;
  state: Report["state"];
  phase: string;
  /** Why the scan is paused (it is then saved as partial), or null. */
  paused: "spend" | "credits" | null;
  error: string | null;
  startedAt: string;
  finishedAt: string | null;
  files: number;
  bytes: number;
  skippedFiles: number;
  limited: boolean;
  usage: { inputTokens: number; outputTokens: number; requests: number; costUsd: number | null };
  /** Counts of findings not rejected by review, as the dashboard shows them. */
  findingCounts: Record<Severity, number>;
  findings: ExportedFinding[];
}

export interface ExportedFinding {
  id: string;
  title: string;
  severity: Severity;
  cwe: string;
  file: string;
  line: number;
  endLine: number;
  validation: FindingRecord["validation"];
  validationReason: string;
  status: FindingRecord["status"];
  note: string;
  triagedAt: string | null;
  summary: string;
  evidence: string;
  dataFlow: string;
  impact: string;
  remediation: string;
  /** Written from the source for the reader to run; OpenHack never runs it. */
  proofOfConcept: FindingRecord["poc"] | null;
  duplicateReports: number;
}

export interface ScanHistoryExport {
  format: "openhack-scan-history";
  version: 1;
  exportedAt: string;
  filters: ScanExportFilter;
  scans: ExportedScan[];
}

/**
 * Picks the scans to export, newest first, numbered as the dashboard numbers
 * them: chronologically over the whole history, oldest #1.
 */
export function selectScans(entries: readonly ScanHistoryEntry[], filter: ScanExportFilter): ExportedScan[] {
  const numbers = new Map(
    [...entries]
      .sort((a, b) => a.scan.startedAt.localeCompare(b.scan.startedAt) || a.scan.id.localeCompare(b.scan.id))
      .map((entry, index) => [entry.scan.id, index + 1]),
  );
  return entries
    .filter(entry => scanMatchesFilter(entry.scan, filter))
    .sort((a, b) => b.scan.startedAt.localeCompare(a.scan.startedAt) || a.scan.id.localeCompare(b.scan.id))
    .map(entry => exportedScan(entry, numbers.get(entry.scan.id)!));
}

function exportedScan({ scan, findings }: ScanHistoryEntry, number: number): ExportedScan {
  const counts = Object.fromEntries(severities.map(severity => [severity, 0])) as Record<Severity, number>;
  for (const finding of findings) if (finding.validation !== "rejected") counts[finding.severity]++;
  return {
    number,
    id: scan.id,
    project: scan.project,
    root: scan.root,
    provider: scan.provider ?? null,
    model: scan.model,
    state: scan.state,
    phase: scan.phase,
    paused: scan.paused?.reason ?? null,
    error: scan.error ?? null,
    startedAt: scan.startedAt,
    finishedAt: scan.finishedAt ?? null,
    files: scan.inventory.files,
    bytes: scan.inventory.bytes,
    skippedFiles: scan.inventory.skipped,
    limited: scan.inventory.limited,
    usage: { inputTokens: scan.usage.input, outputTokens: scan.usage.output, requests: scan.usage.requests, costUsd: scan.usage.costUsd ?? null },
    findingCounts: counts,
    findings: findings.map(finding => ({
      id: finding.id,
      title: finding.title,
      severity: finding.severity,
      cwe: finding.cwe,
      file: finding.file,
      line: finding.line,
      endLine: finding.endLine,
      validation: finding.validation,
      validationReason: finding.validationReason,
      status: finding.status,
      note: finding.note,
      triagedAt: finding.updatedAt || null,
      summary: finding.summary,
      evidence: finding.evidence,
      dataFlow: finding.dataFlow,
      impact: finding.impact,
      remediation: finding.remediation,
      proofOfConcept: finding.poc ?? null,
      duplicateReports: finding.duplicateReports?.length ?? 0,
    })),
  };
}

export function scanHistoryJson(scans: ExportedScan[], filter: ScanExportFilter, exportedAt: Date = new Date()): string {
  const document: ScanHistoryExport = { format: "openhack-scan-history", version: 1, exportedAt: exportedAt.toISOString(), filters: filter, scans };
  return `${JSON.stringify(document, null, 2)}\n`;
}

/** One row per finding; a scan without findings still has one row, with the finding columns empty. */
export const csvColumns = [
  "scan_number", "scan_id", "project", "root", "provider", "model", "state", "phase", "started_at", "finished_at",
  "files", "cost_usd", "finding_id", "title", "severity", "cwe", "file", "line", "end_line",
  "validation", "status", "note", "summary", "impact", "remediation", "validation_reason",
] as const;

/**
 * Text a spreadsheet could read as a formula is prefixed with a quote, so
 * opening an export never runs text a model or a scanned repository wrote:
 * a cell that starts with a control character, or with =, +, - or @ (or
 * their full-width forms) after any leading whitespace or control characters.
 */
const formulaStart = /^(?:[\u0000-\u001f\u007f]|[\s\u0000-\u001f\u007f]*[=+\-@\uff1d\uff0b\uff0d\uff20])/;
export function csvCell(value: string | number | boolean | null | undefined): string {
  if (value === null || value === undefined) return "";
  let text = String(value);
  if (typeof value === "string" && formulaStart.test(text)) text = `'${text}`;
  return /[",\r\n]/.test(text) || text !== text.trim() ? `"${text.replaceAll("\"", "\"\"")}"` : text;
}

export function scanHistoryCsv(scans: ExportedScan[]): string {
  const rows: (string | number | boolean | null)[][] = [];
  for (const scan of scans) {
    const scanCells = [
      scan.number, scan.id, scan.project, scan.root, scan.provider, scan.model, scan.state, scan.phase, scan.startedAt, scan.finishedAt,
      scan.files, scan.usage.costUsd,
    ];
    if (!scan.findings.length) rows.push([...scanCells, ...Array(csvColumns.length - scanCells.length).fill(null)]);
    for (const finding of scan.findings) {
      rows.push([
        ...scanCells, finding.id, finding.title, finding.severity, finding.cwe, finding.file, finding.line, finding.endLine,
        finding.validation, finding.status, finding.note, finding.summary, finding.impact, finding.remediation, finding.validationReason,
      ]);
    }
  }
  // The byte-order mark lets spreadsheet programs read the file as UTF-8.
  return `\uFEFF${[csvColumns, ...rows].map(row => row.map(csvCell).join(",")).join("\r\n")}\r\n`;
}

/**
 * A file name with the export's UTC date and, for one scan, its whole ID: IDs
 * begin with a timestamp, so a shortened one would repeat across scans. Route
 * IDs hold only letters, digits and hyphens, so the name needs no escaping.
 */
export function scanExportFileName(format: ScanExportFormat, exportedAt: Date, scanId?: string): string {
  const day = exportedAt.toISOString().slice(0, 10);
  return scanId ? `openhack-scan-${scanId}-${day}.${format}` : `openhack-scan-history-${day}.${format}`;
}

export function scanExportBody(format: ScanExportFormat, scans: ExportedScan[], filter: ScanExportFilter, exportedAt: Date): string {
  return format === "csv" ? scanHistoryCsv(scans) : scanHistoryJson(scans, filter, exportedAt);
}
