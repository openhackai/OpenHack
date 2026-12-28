import { z } from "zod";
import type { Report } from "../harnesses/code-scanning/types";

/** The download formats of the scan history export. */
export const scanExportFormats = ["json", "csv"] as const;
export type ScanExportFormat = typeof scanExportFormats[number];

const scanStates = ["running", "complete", "cancelled", "failed", "partial"] as const;

/**
 * The Scans page's filters, read from the export URL's query. The same values
 * the page keeps in its own URL, so an export holds the scans the list shows.
 */
export const scanExportQuerySchema = z.object({
  format: z.enum(scanExportFormats).default("json"),
  status: z.enum(["all", ...scanStates]).default("all"),
  project: z.string().max(4096).default("all"),
  q: z.string().max(4096).default(""),
}).strict();
export type ScanExportQuery = z.infer<typeof scanExportQuerySchema>;
export type ScanExportFilter = Omit<ScanExportQuery, "format">;

/** Whether a scan passes the Scans page's search, project and status filters. */
export function scanMatchesFilter(scan: Pick<Report, "id" | "project" | "root" | "state">, filter: Partial<ScanExportFilter>): boolean {
  const status = filter.status ?? "all", project = filter.project ?? "all", query = filter.q ?? "";
  return (status === "all" || scan.state === status) &&
    (project === "all" || scan.root === project) &&
    `${scan.project} ${scan.root} ${scan.id}`.toLowerCase().includes(query.toLowerCase());
}

/** The dashboard API path that downloads the filtered history in a format. */
export function scanExportPath(format: ScanExportFormat, filter: Partial<ScanExportFilter> = {}): string {
  const params = new URLSearchParams({ format });
  if (filter.status && filter.status !== "all") params.set("status", filter.status);
  if (filter.project && filter.project !== "all") params.set("project", filter.project);
  if (filter.q) params.set("q", filter.q);
  return `/api/scans/export?${params}`;
}

/** The dashboard API path that downloads one scan in a format. */
export function singleScanExportPath(scanId: string, format: ScanExportFormat): string {
  return `/api/scans/${encodeURIComponent(scanId)}/export?format=${format}`;
}
