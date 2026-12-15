import { realpath } from "node:fs/promises";
import { resolve } from "node:path";
import { z } from "zod";
import { createToolSet, scanToolArgumentSchemas, scanTools, type ToolSet } from "../harnesses/code-scanning/tools";
import type { Report } from "../harnesses/code-scanning/types";
import type { LocalPentests } from "../harnesses/pentest/pentests";
import { listDirectories } from "../server/directories";
import type { FindingRecord, Settings, SettingsView, StartScanInput, TriagePatch, settingsPatchSchema } from "../shared/contracts";
import { engagementInputSchema, scopeError, type EngagementInput, type EngagementPatch, type PentestFindingRecord } from "../shared/pentest";
import { isCustomRef, providerIds, providerLabel, type ProviderModel, type ProviderRef, type ProviderStatus } from "../shared/providers";

/**
 * Home chat tools: everything a person can do in the dashboard, as typed tool
 * calls any provider can make. Reads and routine actions run immediately;
 * the risky ones (creating, editing or deleting a pentest, starting a pentest
 * run) become a Run / Cancel card the person confirms. API keys never pass
 * through chat.
 */

/** What the chat may do on the person's behalf; the workspace provides it. */
export interface ChatActions {
  listScans(): Promise<Report[]>;
  getScan(id: string): Promise<Report>;
  startScan(input: StartScanInput): Promise<Report>;
  resumeScan(id: string): Promise<Report>;
  cancelScan(id: string): Promise<Report>;
  listFindings(): Promise<FindingRecord[]>;
  getFinding(scanId: string, findingId: string): Promise<FindingRecord>;
  updateFinding(scanId: string, findingId: string, patch: TriagePatch): Promise<FindingRecord>;
  getSettings(): Promise<SettingsView>;
  updateSettings(patch: z.infer<typeof settingsPatchSchema>): Promise<SettingsView>;
  refreshProviders(): Promise<ProviderStatus[]>;
  listModels(provider: ProviderRef): Promise<ProviderModel[]>;
  pentests: Pick<LocalPentests, "list" | "get" | "getRun" | "create" | "update" | "remove" | "startRun" | "resumeRun" | "cancelRun" | "setup" | "startDocker" | "installDocker" | "prepare" | "findings" | "updateFinding">;
}

const id = z.string().trim().min(1).max(200);
const text = (max: number) => z.string().max(max);
const severity = z.enum(["all", "critical", "high", "medium", "low"]);
const status = z.enum(["all", "open", "resolved", "dismissed"]);

const specs = [
  // Reading
  { name: "get_overview", description: "Counts of projects, scans, open findings by severity, pentests, and which providers are ready. Start here for broad questions.", args: z.object({}) },
  { name: "list_projects", description: "Every scanned project with its folder, latest scan and open findings.", args: z.object({}) },
  { name: "list_scans", description: "Code scans, newest first. Empty project lists every project.", args: z.object({ project: text(4096).describe("Project name or folder; empty for all"), limit: z.number().int().min(1).max(50) }) },
  { name: "get_scan", description: "One scan: state, phase, progress, error, provider, model and its findings.", args: z.object({ scan_id: id }) },
  { name: "list_findings", description: "Findings from code scans and pentests, most severe first. Rejected findings are excluded.", args: z.object({
    source: z.enum(["all", "code", "pentest"]), project: text(4096).describe("Project or pentest name; empty for all"),
    severity, status, query: text(200).describe("Text to match in title, location or CWE; empty for none"), limit: z.number().int().min(1).max(100),
  }) },
  { name: "get_finding", description: "Everything about one finding (code or pentest) by its key from list_findings.", args: z.object({ key: id.max(400) }) },
  { name: "list_pentests", description: "Pentests (targets) with their latest run and open findings.", args: z.object({}) },
  { name: "get_pentest", description: "One pentest: target, scope, rules, budget and its runs.", args: z.object({ pentest_id: id }) },
  { name: "get_pentest_run", description: "One pentest run: state, phase, error, cost and its findings.", args: z.object({ pentest_id: id, run_id: id }) },
  { name: "get_pentest_setup", description: "Whether pentests can run here: Docker, the sandbox images and a pentest-capable model.", args: z.object({}) },
  { name: "get_settings", description: "Default provider and model, workers, steps, reasoning, port, custom instructions and each provider's status.", args: z.object({}) },
  { name: "list_models", description: "Models a provider offers.", args: z.object({ provider: text(80).describe("openai, anthropic, morph, codex, claude-code or custom:<id>") }) },
  { name: "list_folders", description: "Subfolders of a local folder, to find a project to scan. Empty path lists the home folder.", args: z.object({ path: text(4096) }) },
  // Acting immediately
  { name: "start_scan", description: "Start a code scan of a local folder. Empty provider and model use the defaults.", args: z.object({ path: text(4096).min(1), provider: text(80), model: text(200) }) },
  { name: "cancel_scan", description: "Stop a running scan. It can be resumed later.", args: z.object({ scan_id: id }) },
  { name: "resume_scan", description: "Resume a stopped or interrupted scan from its checkpoint.", args: z.object({ scan_id: id }) },
  { name: "update_finding", description: "Triage a finding: set its status and/or replace its note.", args: z.object({
    key: id.max(400), status: z.enum(["unchanged", "open", "resolved", "dismissed"]), note: text(10000), set_note: z.boolean().describe("true to replace the note with `note`"),
  }) },
  { name: "update_settings", description: "Change settings. Empty strings and 0 leave a field unchanged. The port takes effect after a restart. workers is the most agents a scan runs at once; max_scan_usd the most one scan run may spend; the pentest_ values are the limits new pentests start with (time is the whole run).", args: z.object({
    provider: text(80), model: text(200), workers: z.number().int().min(0).max(100), max_scan_usd: z.number().min(0).max(1000),
    pentest_max_minutes: z.number().min(0).max(480), pentest_max_usd: z.number().min(0).max(1000), pentest_max_requests_per_second: z.number().min(0).max(100),
    reasoning: z.enum(["unchanged", "default", "none", "minimal", "low", "medium", "high", "xhigh"]),
    port: z.number().int().min(0).max(65535), instructions: text(12000), set_instructions: z.boolean().describe("true to replace the custom instructions"),
  }) },
  { name: "refresh_providers", description: "Re-check which providers are signed in or have keys.", args: z.object({}) },
  { name: "start_docker", description: "Start Docker Desktop so pentests can run.", args: z.object({}) },
  { name: "prepare_pentest_sandbox", description: "Download or build the pentest sandbox images in the background.", args: z.object({}) },
  { name: "cancel_pentest_run", description: "Stop a running pentest run.", args: z.object({ pentest_id: id, run_id: id }) },
  // Confirmed by the person on a card
  { name: "create_pentest", description: "Set up a pentest of a running web app the user is authorized to test; optionally start a run. Shown to the user as a Run / Cancel card. 0 means the default from Settings. budget_minutes is the whole run (mapping, testing and checking).", args: z.object({
    name: text(120).min(1), target_url: text(2048).min(1), scope: text(4000).describe("Comma-separated hosts the test may reach; empty for the target's host"),
    description: text(2000), authorized_by: text(200).min(1).describe("Who authorized this test, as the user said"), reference: text(200),
    destructive: z.boolean(), max_requests_per_second: z.number().min(0).max(100), budget_minutes: z.number().min(0).max(480), budget_usd: z.number().min(0).max(1000),
    start_run: z.boolean(),
  }) },
  { name: "update_pentest", description: "Edit a pentest. Empty strings, 0 and \"unchanged\" leave a field as is. budget_minutes is the whole run. Shown as a Run / Cancel card.", args: z.object({
    pentest_id: id, name: text(120), target_url: text(2048), scope: text(4000), description: text(2000), authorized_by: text(200),
    destructive: z.enum(["unchanged", "yes", "no"]), max_requests_per_second: z.number().min(0).max(100), budget_minutes: z.number().min(0).max(480),
    budget_usd: z.number().min(0).max(1000),
  }) },
  { name: "delete_pentest", description: "Delete a pentest and its runs. Shown as a Run / Cancel card.", args: z.object({ pentest_id: id }) },
  { name: "start_pentest_run", description: "Start a pentest run against a saved pentest. Shown as a Run / Cancel card.", args: z.object({ pentest_id: id }) },
  { name: "resume_pentest_run", description: "Continue a pentest run that was stopped or paused at a limit, as the same run (keeps its findings, re-checks unfinished ones, fresh time and spend). Shown as a Run / Cancel card.", args: z.object({ pentest_id: id, run_id: id }) },
  { name: "install_docker", description: "Download and install Docker Desktop on this Mac so pentests can run (asks for the Mac password). Only when Docker is missing. Shown as a Run / Cancel card.", args: z.object({}) },
] as const;

export type ChatToolName = typeof specs[number]["name"];
/** Tools that wait for the person's Run / Cancel decision. */
export const confirmedTools = new Set<string>(["create_pentest", "update_pentest", "delete_pentest", "start_pentest_run", "resume_pentest_run", "install_docker"]);
const sourceToolNames = new Set(Object.keys(scanToolArgumentSchemas));
export const isSourceTool = (name: string) => sourceToolNames.has(name);

/** The dashboard tools, plus the scan's read-only source tools when a project is selected. */
export function chatToolSet(withSource: boolean): ToolSet {
  const source = withSource
    ? scanTools.map(tool => ({ name: tool.name, description: `Selected project source: ${tool.description}`, args: scanToolArgumentSchemas[tool.name as keyof typeof scanToolArgumentSchemas] as unknown as z.ZodObject<z.ZodRawShape> }))
    : [];
  return createToolSet([...specs.map(spec => ({ name: spec.name, description: spec.description, args: spec.args as unknown as z.ZodObject<z.ZodRawShape> })), ...source]);
}

/* ── Links and compact views ────────────────────────────────────────────── */

const findingLink = (key: string) => `#/findings/${encodeURIComponent(key)}`;
const scanLink = (scanId: string) => `#/scans/${encodeURIComponent(scanId)}`;
const pentestLink = (...segments: string[]) => `#/pentests${segments.map(segment => `/${encodeURIComponent(segment)}`).join("")}`;
const RANK: Record<string, number> = { critical: 0, high: 1, medium: 2, low: 3 };

function scanNumbers(scans: Report[]): Map<string, number> {
  return new Map([...scans].sort((a, b) => a.startedAt.localeCompare(b.startedAt) || a.id.localeCompare(b.id)).map((scan, index) => [scan.id, index + 1]));
}
function scanView(scan: Report, numbers: Map<string, number>) {
  const visible = scan.findings.filter(finding => finding.validation !== "rejected");
  return {
    id: scan.id, number: numbers.get(scan.id), project: scan.project, root: scan.root, state: scan.state, phase: scan.phase,
    startedAt: scan.startedAt, finishedAt: scan.finishedAt, provider: scan.provider ? providerLabel(scan.provider) : undefined, model: scan.model,
    findings: visible.length, error: scan.error, coverageWarning: coverageWarning(scan), link: scanLink(scan.id),
  };
}
/** Why a scan's results may not be the whole picture (company/app scanCoverageWarning). */
function coverageWarning(scan: Report): string | undefined {
  if (scan.state === "running") return "This scan is still running; findings are not final.";
  if (scan.state === "failed" || scan.state === "cancelled") return `This scan ${scan.state === "failed" ? "failed" : "was stopped"} before it finished. Results have partial coverage; resume it to finish.`;
  if (scan.state === "partial") return "Some analysis did not complete. These results have partial coverage.";
  if (scan.inventory.limited) return "The project was larger than the scan's file limit, so some files were not reviewed.";
  if (scan.execution?.tasks.some(task => task.state === "limited" || task.state === "failed")) return "Some review tasks hit their limits or failed, so coverage is partial.";
  return undefined;
}
type AnyFinding = FindingRecord | PentestFindingRecord;
const isPentest = (finding: AnyFinding): finding is PentestFindingRecord => "source" in finding && finding.source === "pentest";
function findingSummary(finding: AnyFinding) {
  return isPentest(finding)
    ? { key: finding.key, title: finding.title, severity: finding.severity, status: finding.status, validation: finding.validation, source: "pentest", pentest: finding.engagementName, location: finding.endpoint, cwe: finding.cwe, link: findingLink(finding.key) }
    : { key: finding.key, title: finding.title, severity: finding.severity, status: finding.status, validation: finding.validation, source: "code", project: finding.project, location: `${finding.file}:${finding.line}`, cwe: finding.cwe, link: findingLink(finding.key) };
}
function counts(findings: AnyFinding[]) {
  const open = findings.filter(finding => finding.status === "open");
  return { open: open.length, critical: open.filter(f => f.severity === "critical").length, high: open.filter(f => f.severity === "high").length, medium: open.filter(f => f.severity === "medium").length, low: open.filter(f => f.severity === "low").length };
}
const asProvider = (value: string): ProviderRef => {
  if ((providerIds as readonly string[]).includes(value) || isCustomRef(value)) return value as ProviderRef;
  throw new Error(`Unknown provider "${value}". Use one of: ${providerIds.join(", ")}, or custom:<id> from get_settings.`);
};
const splitScope = (scope: string) => scope.split(/[\s,]+/).map(item => item.trim()).filter(Boolean);

/**
 * A chat limited to one project (company/app "Repository scope"): every
 * lookup and action only sees that project. Pentests are not tied to a
 * project, so a scoped chat leaves them out.
 */
export interface ChatScope { root: string; project: string }
const outsideScope = (scope: ChatScope) => new Error(`This chat is limited to ${scope.project}. Choose All projects in the composer to look beyond it.`);
const pentestsOutside = (scope: ChatScope) => new Error(`This chat is limited to ${scope.project}, so pentests are not included. Choose All projects in the composer to work with pentests.`);
const inScope = (scope: ChatScope | undefined, root: string) => !scope || root === scope.root;

/** A short, always-current picture of the workspace (or the scoped project) for the chat prompt. */
export async function chatOverview(actions: ChatActions, scope?: ChatScope) {
  const [allScans, allCode, pentestFindings, pentests, settings] = await Promise.all([
    actions.listScans(), actions.listFindings(),
    scope ? Promise.resolve([]) : actions.pentests.findings().catch(() => []),
    scope ? Promise.resolve([]) : actions.pentests.list().catch(() => []),
    actions.getSettings(),
  ]);
  const scans = allScans.filter(scan => inScope(scope, scan.root));
  const code = allCode.filter(finding => inScope(scope, finding.root));
  const numbers = scanNumbers(allScans);
  const latest = new Map<string, Report>();
  for (const scan of scans) if (!latest.has(scan.root)) latest.set(scan.root, scan);
  const findings = [...code, ...pentestFindings].filter(finding => finding.validation !== "rejected");
  return {
    ...(scope ? { scope: `Limited to the ${scope.project} project (${scope.root}). Pentests are not included.` } : {}),
    projects: [...latest.values()].map(scan => ({ project: scan.project, root: scan.root, latestScan: scanView(scan, numbers), openFindings: counts(code.filter(f => f.root === scan.root && f.validation !== "rejected")).open })),
    scans: { total: scans.length, running: scans.filter(scan => scan.state === "running").length },
    findings: counts(findings),
    pentests: pentests.map(pentest => ({ id: pentest.id, name: pentest.name, target: pentest.targetUrl, lastRun: pentest.lastRun ? { id: pentest.lastRun.id, state: pentest.lastRun.state, findings: pentest.lastRun.findings } : undefined, link: pentestLink(pentest.id) })),
    providers: { default: settings.provider, defaultLabel: providerLabel(settings.provider, settings.customEndpoints), model: settings.model, ready: settings.providers.filter(item => item.ready).map(item => ({ id: item.id, label: providerLabel(item.id, settings.customEndpoints) })) },
  };
}

/* ── Running tools ──────────────────────────────────────────────────────── */

export interface ChatToolResult { result: unknown; step: string }

/** Runs a tool that does not need confirmation. Throws with a readable message on failure. */
export async function runChatTool(actions: ChatActions, name: string, args: Record<string, unknown>, scope?: ChatScope): Promise<ChatToolResult> {
  const a = args as Record<string, never>;
  const pentestTools = new Set(["list_pentests", "get_pentest", "get_pentest_run", "cancel_pentest_run", "start_docker", "prepare_pentest_sandbox"]);
  if (scope && pentestTools.has(name)) throw pentestsOutside(scope);
  // Settings apply to every project, so a chat limited to one project does not change them.
  if (scope && name === "update_settings") throw new Error(`This chat is limited to ${scope.project}, so it does not change settings that apply to every project. Choose All projects in the composer to change settings.`);
  switch (name as ChatToolName) {
    case "get_overview": return { result: await chatOverview(actions, scope), step: "Checked the overview" };
    case "list_projects": return { result: (await chatOverview(actions, scope)).projects, step: "Listed projects" };
    case "list_scans": {
      const scans = await actions.listScans(), numbers = scanNumbers(scans), project = String(a.project).trim().toLowerCase();
      if (scope && project && project !== scope.project.toLowerCase() && project !== scope.root.toLowerCase()) throw outsideScope(scope);
      const matched = scans.filter(scan => inScope(scope, scan.root) && (!project || scan.project.toLowerCase() === project || scan.root.toLowerCase() === project));
      return { result: { total: matched.length, scans: matched.slice(0, Number(a.limit)).map(scan => scanView(scan, numbers)) }, step: "Listed scans" };
    }
    case "get_scan": {
      const scans = await actions.listScans(), scan = await actions.getScan(String(a.scan_id));
      if (!inScope(scope, scan.root)) throw outsideScope(scope!);
      return {
        result: { ...scanView(scan, scanNumbers(scans)), findings: scan.findings.filter(f => f.validation !== "rejected").map(f => ({ key: `${scan.id}:${f.id}`, title: f.title, severity: f.severity, location: `${f.file}:${f.line}`, validation: f.validation, link: findingLink(`${scan.id}:${f.id}`) })) },
        step: `Opened scan of ${scan.project}`,
      };
    }
    case "list_findings": {
      const source = scope ? (String(a.source) === "pentest" ? (() => { throw pentestsOutside(scope); })() : "code") : String(a.source);
      const [allCode, pentest] = await Promise.all([source === "pentest" ? [] : actions.listFindings(), source === "code" ? [] : actions.pentests.findings().catch(() => [])]);
      const code = allCode.filter(finding => inScope(scope, finding.root));
      const project = String(a.project).trim().toLowerCase(), query = String(a.query).trim().toLowerCase();
      const matched = ([...code, ...pentest] as AnyFinding[]).filter(finding => finding.validation !== "rejected"
        && (a.severity === "all" || finding.severity === a.severity)
        && (a.status === "all" || finding.status === a.status)
        && (!project || (isPentest(finding) ? finding.engagementName.toLowerCase() === project : finding.project.toLowerCase() === project || finding.root.toLowerCase() === project))
        && (!query || `${finding.title} ${isPentest(finding) ? finding.endpoint : `${finding.file}:${finding.line}`} ${finding.cwe}`.toLowerCase().includes(query)))
        .sort((x, y) => (RANK[x.severity] ?? 4) - (RANK[y.severity] ?? 4));
      return { result: { total: matched.length, findings: matched.slice(0, Number(a.limit)).map(findingSummary) }, step: "Listed findings" };
    }
    case "get_finding": {
      const key = String(a.key), parts = key.split(":");
      if (parts.length === 3) {
        if (scope) throw pentestsOutside(scope);
        const finding = (await actions.pentests.findings()).find(item => item.key === key);
        if (!finding) throw new Error(`Pentest finding ${key} not found.`);
        return { result: { ...finding, link: findingLink(key) }, step: `Read ${finding.title}` };
      }
      if (parts.length !== 2) throw new Error("A finding key looks like <scanId>:<findingId> or <pentestId>:<runId>:<findingId>.");
      const finding = await actions.getFinding(parts[0]!, parts[1]!);
      if (!inScope(scope, finding.root)) throw outsideScope(scope!);
      return { result: { ...finding, link: findingLink(key) }, step: `Read ${finding.title}` };
    }
    case "list_pentests": {
      const pentests = await actions.pentests.list();
      return { result: pentests.map(p => ({ id: p.id, name: p.name, target: p.targetUrl, scope: p.scope, runs: p.runs, lastRun: p.lastRun, open: p.open, spendUsd: p.spendUsd, link: pentestLink(p.id) })), step: "Listed pentests" };
    }
    case "get_pentest": {
      const { pentest, runs } = await actions.pentests.get(String(a.pentest_id));
      return { result: { ...pentest, link: pentestLink(pentest.id), runs: runs.map(run => ({ ...run, link: pentestLink(pentest.id, "runs", run.id) })) }, step: `Opened pentest ${pentest.name}` };
    }
    case "get_pentest_run": {
      const run = await actions.pentests.getRun(String(a.pentest_id), String(a.run_id));
      const { events: _events, report, ...rest } = run;
      return {
        result: { ...rest, link: pentestLink(run.engagementId, "runs", run.id), stopReason: report?.stop_reason, findings: (report?.findings ?? []).map(f => ({ key: `${run.engagementId}:${run.id}:${f.id}`, title: f.title, severity: f.severity, endpoint: f.endpoint, validation: f.validation, link: findingLink(`${run.engagementId}:${run.id}:${f.id}`) })) },
        step: "Opened a pentest run",
      };
    }
    case "get_pentest_setup": return { result: await actions.pentests.setup(), step: "Checked pentest setup" };
    case "get_settings": {
      const settings = await actions.getSettings();
      return {
        result: {
          provider: settings.provider, model: settings.model, models: settings.models, workers: settings.workers, steps: settings.steps, reasoning: settings.reasoning ?? "default", port: settings.port, instructions: settings.context,
          customEndpoints: (settings.customEndpoints ?? []).map(endpoint => ({ ref: `custom:${endpoint.id}`, name: endpoint.name, baseUrl: endpoint.baseUrl, api: endpoint.api })),
          providers: settings.providers.map(item => ({ id: item.id, label: providerLabel(item.id, settings.customEndpoints), ready: item.ready, detail: item.detail })),
          link: "#/settings",
        },
        step: "Checked settings",
      };
    }
    case "list_models": {
      const provider = asProvider(String(a.provider));
      return { result: await actions.listModels(provider), step: `Listed models for ${providerLabel(provider)}` };
    }
    case "list_folders": {
      // Browsing for other folders is outside a project-limited chat.
      if (scope) throw outsideScope(scope);
      const listing = await listDirectories({ path: String(a.path) || undefined });
      return { result: { ...listing, directories: listing.directories.slice(0, 300) }, step: `Looked in ${listing.path}` };
    }
    case "start_scan": {
      if (scope && await realpath(resolve(String(a.path))).catch(() => String(a.path)) !== scope.root) throw outsideScope(scope);
      // No provider named: the default when it is connected, else the first connected one (the saved default stays).
      let provider = a.provider ? asProvider(String(a.provider)) : undefined;
      if (!provider) {
        const { providers, provider: preferred } = await actions.getSettings();
        if (!providers.find(item => item.id === preferred)?.ready) {
          const fallback = providers.find(item => item.ready)?.id;
          if (fallback) provider = asProvider(fallback);
        }
      }
      const input: StartScanInput = { path: String(a.path), ...(provider ? { provider } : {}), ...(a.model ? { model: String(a.model) } : {}) };
      const scan = await actions.startScan(input);
      return { result: { started: true, ...scanView(scan, scanNumbers(await actions.listScans())) }, step: `Started a scan of ${scan.project}` };
    }
    case "cancel_scan": {
      if (scope && !inScope(scope, (await actions.getScan(String(a.scan_id))).root)) throw outsideScope(scope);
      const scan = await actions.cancelScan(String(a.scan_id));
      return { result: { cancelled: true, state: scan.state, link: scanLink(scan.id) }, step: `Stopped the scan of ${scan.project}` };
    }
    case "resume_scan": {
      if (scope && !inScope(scope, (await actions.getScan(String(a.scan_id))).root)) throw outsideScope(scope);
      const scan = await actions.resumeScan(String(a.scan_id));
      return { result: { resumed: true, state: scan.state, link: scanLink(scan.id) }, step: `Resumed the scan of ${scan.project}` };
    }
    case "update_finding": {
      const patch: TriagePatch = { ...(a.status !== "unchanged" ? { status: a.status as TriagePatch["status"] } : {}), ...(a.set_note ? { note: String(a.note) } : {}) };
      if (patch.status === undefined && patch.note === undefined) throw new Error("Nothing to change: set a status or set_note.");
      const key = String(a.key), parts = key.split(":");
      if (scope && parts.length === 3) throw pentestsOutside(scope);
      if (scope && !inScope(scope, (await actions.getFinding(parts[0] ?? "", parts[1] ?? "")).root)) throw outsideScope(scope);
      const finding = parts.length === 3 ? await actions.pentests.updateFinding(key, patch) : await actions.updateFinding(parts[0] ?? "", parts[1] ?? "", patch);
      return { result: { updated: true, key, status: finding.status, note: finding.note, link: findingLink(key) }, step: `Marked ${finding.title} ${finding.status}` };
    }
    case "update_settings": {
      const patch: z.infer<typeof settingsPatchSchema> = {
        ...(a.provider ? { provider: asProvider(String(a.provider)) } : {}), ...(a.model ? { model: String(a.model) } : {}),
        ...(Number(a.workers) ? { workers: Number(a.workers) } : {}), ...(Number(a.max_scan_usd) ? { maxScanUsd: Number(a.max_scan_usd) } : {}),
        ...(a.reasoning === "unchanged" ? {} : { reasoning: a.reasoning === "default" ? null : a.reasoning as never }),
        ...(Number(a.port) ? { port: Number(a.port) } : {}), ...(a.set_instructions ? { context: String(a.instructions) } : {}),
      };
      const pentestDefaults = {
        ...(Number(a.pentest_max_minutes) ? { minutes: Math.max(10, Number(a.pentest_max_minutes)) } : {}),
        ...(Number(a.pentest_max_usd) ? { usd: Number(a.pentest_max_usd) } : {}),
        ...(Number(a.pentest_max_requests_per_second) ? { maxRequestsPerSecond: Number(a.pentest_max_requests_per_second) } : {}),
      };
      if (Object.keys(pentestDefaults).length) patch.pentestDefaults = { ...(await actions.getSettings()).pentestDefaults, ...pentestDefaults };
      if (!Object.keys(patch).length) throw new Error("Nothing to change.");
      if (patch.provider && patch.model) patch.models = { ...(await actions.getSettings()).models, [patch.provider]: patch.model };
      const settings = await actions.updateSettings(patch);
      return { result: { updated: Object.keys(patch), provider: settings.provider, model: settings.model, workers: settings.workers, maxScanUsd: settings.maxScanUsd, pentestDefaults: settings.pentestDefaults, port: settings.port, link: "#/settings/limits" }, step: "Updated settings" };
    }
    case "refresh_providers": {
      const statuses = await actions.refreshProviders();
      return { result: statuses.map(item => ({ id: item.id, ready: item.ready, detail: item.detail })), step: "Re-checked providers" };
    }
    case "start_docker": return { result: await actions.pentests.startDocker(), step: "Started Docker" };
    case "prepare_pentest_sandbox": {
      void actions.pentests.prepare().catch(() => {});
      return { result: { started: true, note: "Preparing in the background; check get_pentest_setup for progress." }, step: "Started preparing the pentest sandbox" };
    }
    case "cancel_pentest_run": {
      const run = await actions.pentests.cancelRun(String(a.pentest_id), String(a.run_id));
      return { result: { cancelled: true, state: run.state, link: pentestLink(run.engagementId, "runs", run.id) }, step: "Stopped a pentest run" };
    }
    default: throw new Error(`Unknown tool ${name}.`);
  }
}

/* ── Confirmed actions ──────────────────────────────────────────────────── */

/** A validated risky action, shown on a Run / Cancel card until the person decides. */
export interface PreparedAction { tool: string; title: string; detail: string[]; payload: Record<string, unknown> }

/** Limits the model left at 0 come from the Settings defaults for new pentests, then the engine's. */
function engagementFromArgs(a: Record<string, unknown>, d: Settings["pentestDefaults"] = {}): EngagementInput {
  const scope = splitScope(String(a.scope));
  const input: EngagementInput = {
    name: String(a.name), description: String(a.description), targetUrl: String(a.target_url), scope,
    authorization: { authorizedBy: String(a.authorized_by), reference: String(a.reference), confirmed: true },
    rules: { destructive: Boolean(a.destructive), scanners: true, acceptInvalidTls: false, maxRequestsPerSecond: Number(a.max_requests_per_second) || d.maxRequestsPerSecond || 20, notes: "" },
    budget: { minutes: Number(a.budget_minutes) || d.minutes || 120, usd: Number(a.budget_usd) || d.usd || 200 },
    ...(d.poc ? { poc: d.poc } : {}),
  };
  const parsed = engagementInputSchema.safeParse(input);
  if (!parsed.success) throw new Error(parsed.error.issues.slice(0, 3).map(issue => issue.message).join(" "));
  const outside = scopeError(input.targetUrl, scope);
  if (outside) throw new Error(outside);
  return input;
}

/** Validates a risky tool call into a card. Throws with a readable message when it can't run. */
export async function prepareAction(actions: ChatActions, name: string, args: Record<string, unknown>, scope?: ChatScope): Promise<PreparedAction> {
  const a = args;
  if (scope) throw pentestsOutside(scope);
  if (name === "install_docker") {
    const { docker } = await actions.pentests.setup();
    if (docker.state !== "missing") throw new Error(docker.state === "ready" ? "Docker is already installed and running." : "Docker is already installed. Use start_docker to start it.");
    if (!docker.canInstall) throw new Error(docker.detail);
    return {
      tool: name, title: "Install Docker Desktop",
      detail: [
        "Downloads Docker Desktop (about 600 MB) from docker.com and checks it is signed by Docker.",
        "macOS asks for your Mac password to install it. Docker asks you to accept its agreement when it first starts.",
        "Docker Desktop is free for personal use, education and small businesses; larger companies need a paid Docker subscription.",
      ],
      payload: {},
    };
  }
  if (name === "create_pentest") {
    const input = engagementFromArgs(a, (await actions.getSettings().catch(() => undefined))?.pentestDefaults);
    return {
      tool: name, title: a.start_run ? `Create and start a pentest of ${input.targetUrl}` : `Create a pentest of ${input.targetUrl}`,
      detail: [
        `Name: ${input.name}`, `Scope: ${input.scope?.length ? input.scope.join(", ") : "the target's host"}`, `Authorized by: ${input.authorization.authorizedBy}${input.authorization.reference ? ` (${input.authorization.reference})` : ""}`,
        `Budget: ${input.budget?.minutes} min, $${input.budget?.usd} · ${input.rules?.maxRequestsPerSecond} requests/s · ${input.rules?.destructive ? "destructive tests allowed" : "non-destructive"}`,
        "By running this you confirm you are permitted to test this target.",
      ],
      payload: { input, startRun: Boolean(a.start_run) },
    };
  }
  if (name === "update_pentest") {
    const { pentest } = await actions.pentests.get(String(a.pentest_id));
    const patch: EngagementPatch = {
      ...(a.name ? { name: String(a.name) } : {}), ...(a.target_url ? { targetUrl: String(a.target_url) } : {}), ...(a.scope ? { scope: splitScope(String(a.scope)) } : {}),
      ...(a.description ? { description: String(a.description) } : {}),
      ...(a.authorized_by ? { authorization: { ...pentest.authorization, authorizedBy: String(a.authorized_by), confirmed: true as const } } : {}),
      ...(a.destructive !== "unchanged" || Number(a.max_requests_per_second) ? { rules: { ...pentest.rules, ...(a.destructive !== "unchanged" ? { destructive: a.destructive === "yes" } : {}), ...(Number(a.max_requests_per_second) ? { maxRequestsPerSecond: Number(a.max_requests_per_second) } : {}) } } : {}),
      ...(Number(a.budget_minutes) || Number(a.budget_usd) ? { budget: { minutes: Number(a.budget_minutes) || pentest.budget.minutes, usd: Number(a.budget_usd) || pentest.budget.usd } } : {}),
    };
    if (!Object.keys(patch).length) throw new Error("Nothing to change.");
    const outside = scopeError(patch.targetUrl ?? pentest.targetUrl, patch.scope ?? pentest.scope);
    if (outside) throw new Error(outside);
    const changes = Object.entries(patch).map(([key, value]) => `${key}: ${typeof value === "object" ? JSON.stringify(value) : String(value)}`);
    return { tool: name, title: `Edit pentest ${pentest.name}`, detail: changes, payload: { id: pentest.id, patch, revision: pentest.updatedAt } };
  }
  if (name === "delete_pentest") {
    const { pentest, runs } = await actions.pentests.get(String(a.pentest_id));
    return { tool: name, title: `Delete pentest ${pentest.name}`, detail: [`Target: ${pentest.targetUrl}`, `Deletes ${runs.length} run${runs.length === 1 ? "" : "s"} and their findings. This can't be undone.`], payload: { id: pentest.id, revision: pentest.updatedAt, runs: runs.length } };
  }
  if (name === "start_pentest_run") {
    const { pentest } = await actions.pentests.get(String(a.pentest_id));
    const setup = await actions.pentests.setup();
    return {
      tool: name, title: `Start a pentest run against ${pentest.targetUrl}`,
      detail: [`Pentest: ${pentest.name}`, `Scope: ${pentest.scope.length ? pentest.scope.join(", ") : "the target's host"}`, `Budget: ${pentest.budget.minutes} min, $${pentest.budget.usd}`, ...(setup.ready ? [] : [`Setup isn't ready yet: ${[setup.docker, setup.sandbox, setup.model].map(part => part.detail).filter(Boolean).join(" ")}`])],
      // The card approves this exact version of the pentest (target, scope, rules, limits).
      payload: { id: pentest.id, revision: pentest.updatedAt },
    };
  }
  if (name === "resume_pentest_run") {
    const { pentest } = await actions.pentests.get(String(a.pentest_id));
    const run = await actions.pentests.getRun(pentest.id, String(a.run_id));
    if (run.state !== "cancelled" && !run.paused) throw new Error("Only a run that was stopped, or paused at a limit, can be resumed. Start a new run instead.");
    return {
      tool: name, title: `Resume the pentest run against ${pentest.targetUrl}`,
      detail: [`Pentest: ${pentest.name}`, run.paused ? `Paused at its ${run.paused} limit.` : "Stopped by hand.", `Continues the same run with a fresh ${pentest.budget.minutes} min and $${pentest.budget.usd}.`],
      payload: { id: pentest.id, runId: run.id, revision: pentest.updatedAt },
    };
  }
  throw new Error(`${name} does not need confirmation.`);
}

const changedSinceCard = (name: string) => new Error(`${name} was changed after this card was shown. Ask again for a new card with its current target and scope.`);

/** Runs a confirmed action. Returns the outcome text and where to see it. */
export async function performAction(actions: ChatActions, action: { tool: string; payload: Record<string, unknown> }): Promise<{ result: string; link?: string }> {
  const p = action.payload;
  if (action.tool === "create_pentest") {
    const pentest = await actions.pentests.create(p.input as EngagementInput);
    if (!p.startRun) return { result: `Created pentest ${pentest.name}.`, link: pentestLink(pentest.id) };
    try {
      const run = await actions.pentests.startRun(pentest.id);
      return { result: `Created pentest ${pentest.name} and started a run.`, link: pentestLink(pentest.id, "runs", run.id) };
    } catch (error) {
      return { result: `Created pentest ${pentest.name}, but the run didn't start: ${error instanceof Error ? error.message : "unknown error"}`, link: pentestLink(pentest.id) };
    }
  }
  if (action.tool === "update_pentest") {
    const { pentest: current } = await actions.pentests.get(String(p.id));
    if (p.revision !== undefined && current.updatedAt !== p.revision) throw changedSinceCard(current.name);
    const pentest = await actions.pentests.update(String(p.id), p.patch as EngagementPatch);
    return { result: `Saved changes to ${pentest.name}.`, link: pentestLink(pentest.id, "settings") };
  }
  if (action.tool === "delete_pentest") {
    const { pentest: current, runs } = await actions.pentests.get(String(p.id));
    // A delete approves what the card listed: a pentest edited or run since then is asked about again.
    if ((p.revision !== undefined && current.updatedAt !== p.revision) || (p.runs !== undefined && runs.length !== p.runs)) throw changedSinceCard(current.name);
    await actions.pentests.remove(String(p.id));
    return { result: "Deleted the pentest.", link: pentestLink() };
  }
  if (action.tool === "start_pentest_run") {
    const { pentest } = await actions.pentests.get(String(p.id));
    if (p.revision !== undefined && pentest.updatedAt !== p.revision) throw changedSinceCard(pentest.name);
    const run = await actions.pentests.startRun(String(p.id));
    return { result: "Started the pentest run.", link: pentestLink(String(p.id), "runs", run.id) };
  }
  if (action.tool === "resume_pentest_run") {
    const { pentest } = await actions.pentests.get(String(p.id));
    if (p.revision !== undefined && pentest.updatedAt !== p.revision) throw changedSinceCard(pentest.name);
    const run = await actions.pentests.resumeRun(String(p.id), String(p.runId));
    return { result: "Resumed the pentest run.", link: pentestLink(String(p.id), "runs", run.id) };
  }
  if (action.tool === "install_docker") {
    await actions.pentests.installDocker();
    return { result: "Started installing Docker Desktop. The Pentests page shows each step; macOS will ask for your password.", link: pentestLink() };
  }
  throw new Error(`Unknown action ${action.tool}.`);
}
