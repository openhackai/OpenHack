import { afterEach, describe, expect, test } from "bun:test";
import { mkdtemp, mkdir, rm } from "node:fs/promises";
import { realpath } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { startDashboard, type DashboardWorkspace } from "../src/server";
import { LocalWorkspace } from "../src/core/workspace";
import { Store } from "../src/harnesses/code-scanning/store";
import type { Finding, Report } from "../src/harnesses/code-scanning/types";
import type { FindingRecord } from "../src/shared/contracts";
import {
  csvCell, csvColumns, scanExportFileName, scanHistoryCsv, scanHistoryJson, selectScans, type ScanHistoryEntry, type ScanHistoryExport,
} from "../src/harnesses/code-scanning/export";
import { scanExportPath, scanExportQuerySchema, scanMatchesFilter, singleScanExportPath, type ScanExportFilter } from "../src/shared/scan-export";

const servers: Bun.Server<void>[] = [];
const directories: string[] = [];
const workspaces: LocalWorkspace[] = [];
afterEach(async () => {
  for (const server of servers.splice(0)) server.stop(true);
  await Promise.all(workspaces.splice(0).map(workspace => workspace.shutdown()));
  await Promise.all(directories.splice(0).map(path => rm(path, { recursive: true, force: true })));
});

const all: ScanExportFilter = { status: "all", project: "all", q: "" };

function report(overrides: Partial<Report> = {}): Report {
  return {
    version: 1, id: "scan-a", project: "alpha", root: "/work/alpha", model: "fixture-model", provider: "openai",
    startedAt: "2026-02-01T10:00:00.000Z", finishedAt: "2026-02-01T10:05:00.000Z", state: "complete", phase: "Complete",
    inventory: { files: 3, bytes: 300, skipped: 1, limited: false, omissions: [{ path: "secret/omitted.bin", reason: "binary" }] },
    readFiles: ["src/private-path.ts"], findings: [], recon: { overview: "Recon notes", stack: [], entryPoints: [], trustBoundaries: [], risks: [] },
    usage: { input: 100, output: 50, requests: 4, costUsd: 0.25 },
    events: [{ at: "2026-02-01T10:00:00.000Z", message: "internal event log" }],
    ...overrides,
  };
}

function finding(overrides: Partial<Finding> = {}): Finding {
  return {
    id: "finding-1", title: "SQL injection in search", severity: "high", cwe: "CWE-89", file: "src/search.ts", line: 10, endLine: 12,
    summary: "User input reaches a query.", evidence: "db.query(`SELECT ${q}`)", dataFlow: "req.query.q -> db.query",
    impact: "Read other users' data.", remediation: "Use bound parameters.", validation: "validated", validationReason: "Confirmed from source.",
    ...overrides,
  };
}

function record(scan: Report, item: Finding, triage: Partial<Pick<FindingRecord, "status" | "note" | "updatedAt">> = {}): FindingRecord {
  return { ...item, status: "open", note: "", updatedAt: "", ...triage, key: `${scan.id}:${item.id}`, scanId: scan.id, project: scan.project, root: scan.root };
}

function entry(scan: Report, triage: Record<string, Partial<Pick<FindingRecord, "status" | "note" | "updatedAt">>> = {}): ScanHistoryEntry {
  return { scan, findings: scan.findings.map(item => record(scan, item, triage[item.id])) };
}

/** RFC 4180 reader for checking the CSV round trip. */
function parseCsv(text: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [], cell = "", quoted = false;
  for (let index = 0; index < text.length; index++) {
    const char = text[index]!;
    if (quoted) {
      if (char === "\"" && text[index + 1] === "\"") { cell += "\""; index++; }
      else if (char === "\"") quoted = false;
      else cell += char;
    } else if (char === "\"") quoted = true;
    else if (char === ",") { row.push(cell); cell = ""; }
    else if (char === "\r" && text[index + 1] === "\n") { row.push(cell); rows.push(row); row = []; cell = ""; index++; }
    else cell += char;
  }
  if (cell || row.length) { row.push(cell); rows.push(row); }
  return rows;
}

const history = (): ScanHistoryEntry[] => {
  const alpha = report({ findings: [finding(), finding({ id: "finding-2", title: "Rejected candidate", severity: "critical", validation: "rejected" })] });
  const older = report({ id: "scan-old", startedAt: "2026-01-01T00:00:00.000Z", state: "failed", error: "Provider rejected the key." });
  const beta = report({ id: "scan-b", project: "beta", root: "/work/beta", startedAt: "2026-03-01T00:00:00.000Z", state: "partial", provider: undefined, usage: { input: 1, output: 1, requests: 1 } });
  return [entry(alpha, { "finding-1": { status: "resolved", note: "Fixed in #12", updatedAt: "2026-02-02T00:00:00.000Z" } }), entry(older), entry(beta)];
};

describe("scan export filter", () => {
  test("matches the Scans page's status, project and case-insensitive search", () => {
    const scan = report();
    expect(scanMatchesFilter(scan, {})).toBe(true);
    expect(scanMatchesFilter(scan, { status: "complete" })).toBe(true);
    expect(scanMatchesFilter(scan, { status: "failed" })).toBe(false);
    expect(scanMatchesFilter(scan, { project: "/work/alpha" })).toBe(true);
    expect(scanMatchesFilter(scan, { project: "/work/beta" })).toBe(false);
    expect(scanMatchesFilter(scan, { q: "ALPHA" })).toBe(true);
    expect(scanMatchesFilter(scan, { q: "scan-a" })).toBe(true);
    expect(scanMatchesFilter(scan, { q: "nothing" })).toBe(false);
  });

  test("builds export paths that carry only the filters that are set", () => {
    expect(scanExportPath("json")).toBe("/api/scans/export?format=json");
    expect(scanExportPath("csv", all)).toBe("/api/scans/export?format=csv");
    const path = scanExportPath("csv", { status: "complete", project: "/work/a b&c", q: "x=y" });
    const params = new URL(path, "http://localhost").searchParams;
    expect(Object.fromEntries(params)).toEqual({ format: "csv", status: "complete", project: "/work/a b&c", q: "x=y" });
    expect(singleScanExportPath("scan-a", "json")).toBe("/api/scans/scan-a/export?format=json");
  });

  test("rejects unknown formats, statuses and parameters", () => {
    expect(scanExportQuerySchema.parse({})).toEqual({ format: "json", ...all });
    expect(scanExportQuerySchema.safeParse({ format: "xml" }).success).toBe(false);
    expect(scanExportQuerySchema.safeParse({ status: "deleted" }).success).toBe(false);
    expect(scanExportQuerySchema.safeParse({ path: "/etc/passwd" }).success).toBe(false);
    expect(scanExportQuerySchema.safeParse({ q: "x".repeat(4097) }).success).toBe(false);
  });
});

describe("scan export selection", () => {
  test("orders newest first and numbers scans over the whole history, oldest #1", () => {
    const scans = selectScans(history(), all);
    expect(scans.map(scan => [scan.id, scan.number])).toEqual([["scan-b", 3], ["scan-a", 2], ["scan-old", 1]]);
    // A filtered export keeps the numbers the dashboard shows.
    expect(selectScans(history(), { ...all, project: "/work/alpha" }).map(scan => [scan.id, scan.number])).toEqual([["scan-a", 2], ["scan-old", 1]]);
    expect(selectScans(history(), { ...all, status: "failed" }).map(scan => scan.id)).toEqual(["scan-old"]);
    expect(selectScans(history(), { ...all, q: "no match" })).toEqual([]);
  });

  test("counts findings as the dashboard does, leaving out rejected ones", () => {
    const alpha = selectScans(history(), all).find(scan => scan.id === "scan-a")!;
    expect(alpha.findingCounts).toEqual({ critical: 0, high: 1, medium: 0, low: 0 });
    expect(alpha.findings.map(item => item.validation)).toEqual(["validated", "rejected"]);
  });

  test("leaves out the execution trace, event log, file lists and recon notes", () => {
    const text = scanHistoryJson(selectScans(history(), all), all);
    for (const internal of ["internal event log", "src/private-path.ts", "secret/omitted.bin", "Recon notes", "\"execution\"", "\"events\""]) {
      expect(text).not.toContain(internal);
    }
  });
});

describe("JSON export", () => {
  test("holds scan metadata, findings with triage and the filters used", () => {
    const exportedAt = new Date("2026-04-01T12:00:00.000Z");
    const filter: ScanExportFilter = { ...all, project: "/work/alpha" };
    const document = JSON.parse(scanHistoryJson(selectScans(history(), filter), filter, exportedAt)) as ScanHistoryExport;
    expect(document).toMatchObject({ format: "openhack-scan-history", version: 1, exportedAt: "2026-04-01T12:00:00.000Z", filters: filter });
    expect(document.scans).toHaveLength(2);
    const [alpha, older] = document.scans;
    expect(alpha).toMatchObject({
      id: "scan-a", project: "alpha", root: "/work/alpha", provider: "openai", model: "fixture-model", state: "complete",
      finishedAt: "2026-02-01T10:05:00.000Z", files: 3, bytes: 300, skippedFiles: 1, limited: false,
      usage: { inputTokens: 100, outputTokens: 50, requests: 4, costUsd: 0.25 },
    });
    expect(alpha!.findings[0]).toMatchObject({
      id: "finding-1", title: "SQL injection in search", severity: "high", cwe: "CWE-89", file: "src/search.ts", line: 10, endLine: 12,
      status: "resolved", note: "Fixed in #12", triagedAt: "2026-02-02T00:00:00.000Z", evidence: "db.query(`SELECT ${q}`)",
      proofOfConcept: null, duplicateReports: 0,
    });
    expect(alpha!.findings[1]).toMatchObject({ status: "open", triagedAt: null });
    expect(older).toMatchObject({ state: "failed", error: "Provider rejected the key.", paused: null, findings: [] });
  });

  test("says why a paused scan, saved as partial, is paused", () => {
    const scan = report({ state: "partial", phase: "Paused · spend limit reached", paused: { reason: "spend", limitUsd: 5 } });
    const [exported] = selectScans([entry(scan)], all);
    expect(exported).toMatchObject({ state: "partial", phase: "Paused · spend limit reached", paused: "spend" });
    const [, row] = parseCsv(scanHistoryCsv([exported!]).slice(1));
    expect(row![csvColumns.indexOf("state")]).toBe("partial");
    expect(row![csvColumns.indexOf("phase")]).toBe("Paused · spend limit reached");
  });

  test("uses null for values a scan never recorded", () => {
    const beta = JSON.parse(scanHistoryJson(selectScans(history(), { ...all, q: "beta" }), all)).scans[0];
    expect(beta).toMatchObject({ provider: null, error: null, usage: { costUsd: null } });
  });

  test("keeps a proof of concept as text and counts duplicate reports", () => {
    const poc = { status: "written" as const, language: "bash" as const, script: "curl http://localhost/search?q=1", expected: "Rows from other users." };
    const scan = report({ findings: [finding({ poc, duplicateReports: [{ ...finding({ id: "dup-1" }) }] })] });
    const exported = JSON.parse(scanHistoryJson(selectScans([entry(scan)], all), all)).scans[0].findings[0];
    expect(exported.proofOfConcept).toEqual(poc);
    expect(exported.duplicateReports).toBe(1);
  });

  test("an empty history is a valid document", () => {
    expect(JSON.parse(scanHistoryJson([], all)).scans).toEqual([]);
  });
});

describe("CSV export", () => {
  test("escapes quotes, commas and line breaks", () => {
    expect(csvCell("plain")).toBe("plain");
    expect(csvCell("a,b")).toBe("\"a,b\"");
    expect(csvCell("say \"hi\"")).toBe("\"say \"\"hi\"\"\"");
    expect(csvCell("line\nbreak")).toBe("\"line\nbreak\"");
    expect(csvCell("cr\rlf")).toBe("\"cr\rlf\"");
    expect(csvCell(" padded ")).toBe("\" padded \"");
    expect(csvCell(null)).toBe("");
    expect(csvCell(undefined)).toBe("");
    expect(csvCell(42)).toBe("42");
    expect(csvCell(0.25)).toBe("0.25");
  });

  test("neutralizes cells a spreadsheet would run as formulas", () => {
    expect(csvCell("=HYPERLINK(\"http://evil.example\",\"x\")")).toBe("\"'=HYPERLINK(\"\"http://evil.example\"\",\"\"x\"\")\"");
    expect(csvCell("+1+1")).toBe("'+1+1");
    expect(csvCell("-2+3")).toBe("'-2+3");
    expect(csvCell("@SUM(A1)")).toBe("'@SUM(A1)");
    expect(csvCell("\t=1")).toBe("'\t=1");
    expect(csvCell("\r=1")).toBe("\"'\r=1\"");
    // Numbers OpenHack writes itself are left as numbers.
    expect(csvCell(-1)).toBe("-1");
  });

  test("neutralizes formulas behind leading whitespace or control characters, and full-width forms", () => {
    // Once prefixed, a cell no longer starts with whitespace; it is quoted only for a line break, quote or comma.
    expect(csvCell(" =1+1")).toBe("' =1+1");
    expect(csvCell("   @SUM(A1)")).toBe("'   @SUM(A1)");
    expect(csvCell("\n=1")).toBe("\"'\n=1\"");
    expect(csvCell(" =HYPERLINK(\"x\")")).toBe("\"' =HYPERLINK(\"\"x\"\")\"");
    expect(csvCell("\u00a0+1")).toBe("'\u00a0+1");
    expect(csvCell("\u3000-1")).toBe("'\u3000-1");
    expect(csvCell("\u0000=1")).toBe("'\u0000=1");
    expect(csvCell("\uff1d1+1")).toBe("'\uff1d1+1");
    expect(csvCell("\uff0bcmd")).toBe("'\uff0bcmd");
    expect(csvCell("\uff0dcmd")).toBe("'\uff0dcmd");
    expect(csvCell("\uff20cmd")).toBe("'\uff20cmd");
    // Any leading control character is prefixed, formula or not.
    expect(csvCell("\u0001text")).toBe("'\u0001text");
    expect(csvCell("\u007ftext")).toBe("'\u007ftext");
    // Ordinary text keeps its value: leading spaces without a formula, and formula characters later on.
    expect(csvCell("  indented")).toBe("\"  indented\"");
    expect(csvCell("a=b, c+d")).toBe("\"a=b, c+d\"");
    expect(csvCell("email@example.com")).toBe("email@example.com");
    expect(csvCell("CWE-89")).toBe("CWE-89");
  });

  test("writes one row per finding and one row for a scan without findings", () => {
    const text = scanHistoryCsv(selectScans(history(), all));
    expect(text.startsWith("\uFEFF")).toBe(true);
    expect(text.endsWith("\r\n")).toBe(true);
    const [header, ...rows] = parseCsv(text.slice(1));
    expect(header).toEqual([...csvColumns]);
    expect(rows).toHaveLength(4);
    for (const row of rows) expect(row).toHaveLength(csvColumns.length);
    const column = (row: string[], name: typeof csvColumns[number]) => row[csvColumns.indexOf(name)];
    expect(rows.map(row => [column(row, "scan_id"), column(row, "finding_id")])).toEqual([
      ["scan-b", ""], ["scan-a", "finding-1"], ["scan-a", "finding-2"], ["scan-old", ""],
    ]);
    const first = rows[1]!;
    expect(column(first, "scan_number")).toBe("2");
    expect(column(first, "status")).toBe("resolved");
    expect(column(first, "note")).toBe("Fixed in #12");
    expect(column(first, "cost_usd")).toBe("0.25");
    expect(column(first, "line")).toBe("10");
    expect(column(rows[0]!, "provider")).toBe("");
  });

  test("round-trips hostile finding text without breaking rows", () => {
    const scan = report({ findings: [finding({ title: "=cmd|' /C calc'!A0", summary: "multi\r\nline, \"quoted\" text", remediation: "@import" })] });
    const [, row] = parseCsv(scanHistoryCsv(selectScans([entry(scan, { "finding-1": { note: "-danger" } })], all)).slice(1));
    expect(row).toHaveLength(csvColumns.length);
    expect(row![csvColumns.indexOf("title")]).toBe("'=cmd|' /C calc'!A0");
    expect(row![csvColumns.indexOf("summary")]).toBe("multi\r\nline, \"quoted\" text");
    expect(row![csvColumns.indexOf("remediation")]).toBe("'@import");
    expect(row![csvColumns.indexOf("note")]).toBe("'-danger");
  });

  test("an empty history is just the header", () => {
    expect(parseCsv(scanHistoryCsv([]).slice(1))).toEqual([[...csvColumns]]);
  });
});

test("file names carry the UTC date and, for one scan, its whole ID", () => {
  const at = new Date("2026-04-01T23:59:00.000Z");
  expect(scanExportFileName("json", at)).toBe("openhack-scan-history-2026-04-01.json");
  // Scan IDs start with a timestamp: scans a day apart share their first eight characters.
  expect(scanExportFileName("csv", at, "1767225600000-abcd1234")).toBe("openhack-scan-1767225600000-abcd1234-2026-04-01.csv");
  expect(scanExportFileName("csv", at, "1767312000000-ef567890")).not.toBe(scanExportFileName("csv", at, "1767225600000-abcd1234"));
});

function fakeWorkspace(entries: ScanHistoryEntry[]) {
  let reads = 0;
  const workspace = {
    scanHistory: async () => { reads++; return entries; },
    getSettings: async () => ({ home: "/fixture/.openhack" }),
  } as unknown as DashboardWorkspace;
  const server = startDashboard({ workspace, port: 0 });
  servers.push(server);
  return { url: `http://127.0.0.1:${server.port}`, reads: () => reads };
}

describe("scan export routes", () => {
  test("download the history as JSON by default, with attachment headers", async () => {
    const { url } = fakeWorkspace(history());
    const response = await fetch(`${url}/api/scans/export`);
    expect(response.status).toBe(200);
    expect(response.headers.get("content-type")).toBe("application/json; charset=utf-8");
    expect(response.headers.get("content-disposition")).toMatch(/^attachment; filename="openhack-scan-history-\d{4}-\d{2}-\d{2}\.json"$/);
    expect(response.headers.get("cache-control")).toBe("no-store");
    expect(response.headers.get("x-content-type-options")).toBe("nosniff");
    const document = await response.json() as ScanHistoryExport;
    expect(document.scans.map(scan => scan.id)).toEqual(["scan-b", "scan-a", "scan-old"]);
  });

  test("download CSV with the Scans page's filters applied", async () => {
    const { url } = fakeWorkspace(history());
    const response = await fetch(`${url}${scanExportPath("csv", { status: "complete", project: "/work/alpha", q: "ALP" })}`);
    expect(response.status).toBe(200);
    expect(response.headers.get("content-type")).toBe("text/csv; charset=utf-8");
    expect(response.headers.get("content-disposition")).toMatch(/filename="openhack-scan-history-[\d-]+\.csv"$/);
    const rows = parseCsv((await response.text()).replace(/^\uFEFF/, ""));
    expect(rows.slice(1).map(row => row[csvColumns.indexOf("finding_id")])).toEqual(["finding-1", "finding-2"]);
  });

  test("download one scan, keeping its dashboard number", async () => {
    const { url } = fakeWorkspace(history());
    const json = await fetch(`${url}${singleScanExportPath("scan-a", "json")}`);
    expect(json.status).toBe(200);
    expect(json.headers.get("content-disposition")).toMatch(/filename="openhack-scan-scan-a-[\d-]+\.json"$/);
    const document = await json.json() as ScanHistoryExport;
    expect(document.scans.map(scan => [scan.id, scan.number])).toEqual([["scan-a", 2]]);
    const csv = await fetch(`${url}${singleScanExportPath("scan-old", "csv")}`);
    expect(csv.headers.get("content-type")).toBe("text/csv; charset=utf-8");
    expect(parseCsv((await csv.text()).slice(1))).toHaveLength(2);
  });

  test("reject bad input before reading any scan", async () => {
    const { url, reads } = fakeWorkspace(history());
    for (const path of [
      "/api/scans/export?format=xml",
      "/api/scans/export?status=deleted",
      "/api/scans/export?root=/etc",
      `/api/scans/export?q=${"x".repeat(4097)}`,
      "/api/scans/scan-a/export?format=csv&status=complete",
      "/api/scans/scan%2Fa/export",
      "/api/scans/..%2F..%2Fetc/export",
      "/api/scans/export?format=json&format=csv",
      "/api/scans/export?status=complete&status=failed",
      "/api/scans/scan-a/export?format=json&format=csv",
      "/api/scans/%E0%A4%A/export",
    ]) {
      const response = await fetch(`${url}${path}`);
      expect(response.status).toBe(400);
      expect((await response.json() as { error: string }).error).toBeString();
    }
    expect(reads()).toBe(0);
  });

  test("answer 404 for an unknown scan and 405 for other methods", async () => {
    const { url } = fakeWorkspace(history());
    // An encoded slash never reaches a scan ID: it is not an export route.
    expect((await fetch(`${url}/api/scans/scan-a/export%2F..`)).status).toBe(404);
    const missing = await fetch(`${url}/api/scans/no-such-scan/export`);
    expect(missing.status).toBe(404);
    expect(await missing.json()).toEqual({ error: "Scan no-such-scan not found." });
    const headers = { "Content-Type": "application/json", "X-OpenHack-Client": "dashboard" };
    expect((await fetch(`${url}/api/scans/export`, { method: "POST", headers, body: "{}" })).status).toBe(405);
    expect((await fetch(`${url}/api/scans/scan-a/export`, { method: "DELETE", headers, body: "{}" })).status).toBe(405);
  });

  test("refuse requests from another website or host", async () => {
    const { url, reads } = fakeWorkspace(history());
    expect((await fetch(`${url}/api/scans/export`, { headers: { Origin: "https://evil.example" } })).status).toBe(403);
    expect((await fetch(`${url}/api/scans/export?format=csv`, { headers: { "Sec-Fetch-Site": "cross-site" } })).status).toBe(403);
    expect((await fetch(`${url}/api/scans/export`, { headers: { Host: "evil.example" } })).status).toBe(403);
    expect(reads()).toBe(0);
  });

  test("an empty history downloads an empty export", async () => {
    const { url } = fakeWorkspace([]);
    expect(((await (await fetch(`${url}/api/scans/export`)).json()) as ScanHistoryExport).scans).toEqual([]);
  });
});

test("the workspace exports saved scans from every project with their triage", async () => {
  const home = await mkdtemp(join(tmpdir(), "openhack-export-home-"));
  directories.push(home);
  const alphaRoot = join(home, "alpha"), betaRoot = join(home, "beta");
  await mkdir(alphaRoot); await mkdir(betaRoot);
  const [alpha, beta] = await Promise.all([realpath(alphaRoot), realpath(betaRoot)]);
  const alphaStore = new Store(alpha, home), betaStore = new Store(beta, home);
  await alphaStore.save(report({ id: "scan-a1", project: "alpha", root: alpha, startedAt: "2026-01-01T00:00:00.000Z", findings: [finding()] }));
  await alphaStore.save(report({ id: "scan-a2", project: "alpha", root: alpha, startedAt: "2026-03-01T00:00:00.000Z", findings: [finding(), finding({ id: "finding-9", severity: "low" })] }));
  await betaStore.save(report({ id: "scan-b1", project: "beta", root: beta, startedAt: "2026-02-01T00:00:00.000Z" }));
  await alphaStore.update(["finding-1"], { status: "dismissed", note: "Accepted risk" });

  const workspace = new LocalWorkspace({ home });
  workspaces.push(workspace);
  const entries = await workspace.scanHistory();
  expect(entries.map(item => item.scan.id)).toEqual(["scan-a2", "scan-b1", "scan-a1"]);
  // Triage belongs to the project, so both alpha scans show it.
  for (const id of ["scan-a1", "scan-a2"]) {
    const item = entries.find(value => value.scan.id === id)!;
    expect(item.findings[0]).toMatchObject({ id: "finding-1", status: "dismissed", note: "Accepted risk", key: `${id}:finding-1`, root: alpha });
  }

  const server = startDashboard({ workspace, port: 0 });
  servers.push(server);
  const response = await fetch(`http://127.0.0.1:${server.port}${scanExportPath("csv", { project: alpha })}`);
  expect(response.status).toBe(200);
  const rows = parseCsv((await response.text()).slice(1)).slice(1);
  expect(rows.map(row => [row[csvColumns.indexOf("scan_id")], row[csvColumns.indexOf("finding_id")], row[csvColumns.indexOf("status")]])).toEqual([
    ["scan-a2", "finding-1", "dismissed"], ["scan-a2", "finding-9", "open"], ["scan-a1", "finding-1", "dismissed"],
  ]);
});
