import { existsSync } from "node:fs";
import { extname, resolve } from "node:path";
import { z } from "zod";
import type { LocalWorkspace } from "../core/workspace";
import type { LocalPentests } from "../harnesses/pentest/pentests";
import type { CredentialProvider } from "../core/credentials";
import { AccountError, type OpenHackAccount } from "../core/account";
import { KeyRejectedError } from "../providers/models";
import type { ProviderId, ProviderRef } from "../shared/providers";
import { engagementInputSchema, engagementPatchSchema, pentestTriagePatchSchema, type EngagementInput, type EngagementPatch } from "../shared/pentest";
import { settingsPatchSchema, projectSettingsPatchSchema, startScanSchema, triagePatchSchema } from "../shared/contracts";
import { chatAskSchema } from "../shared/chat";
import { scanExportQuerySchema } from "../shared/scan-export";
import { scanExportBody, scanExportFileName, selectScans } from "../harnesses/code-scanning/export";
import { dashboardFile } from "./static";
import { standalone } from "./embedded";
import { localRequestError, mutationRequestError, securityHeaders } from "./security";
import { DirectoryListingError, directoryListSchema, listDirectories } from "./directories";
import { FolderPickerError, pickNativeFolder, type FolderPicker } from "./folder-picker";
import { openFindingSource, sourceEditors } from "./editors";
import { timingSafeEqual } from "node:crypto";
import { version } from "../../package.json";
import type { Updater } from "../core/updates";

export type DashboardWorkspace = Pick<LocalWorkspace,
  "getSettings" | "updateSettings" | "listScans" | "getScan" | "listFindings" | "listScanFindings" | "scanHistory" |
  "getFinding" | "updateFinding" | "startScan" | "resumeScan" | "cancelScan" | "recheckScan" |
  "configureCredential" | "removeCredential" | "refreshProviders" | "listModels" |
  "listChats" | "getChat" | "createChat" | "sendChatMessage" | "decideChatAction" | "stopChat" | "deleteChat"
> & Partial<Pick<LocalWorkspace, "getProjectSettings" | "updateProjectSettings" | "repositoryHosts">> & { pentests?: DashboardPentests; verifyCredential?: LocalWorkspace["verifyCredential"]; account?: DashboardAccount };

export type DashboardAccount = Pick<OpenHackAccount, "view" | "startSignIn" | "signOut">;

export type DashboardPentests = Pick<LocalPentests,
  "list" | "get" | "create" | "update" | "remove" | "runs" | "getRun" | "startRun" | "cancelRun" |
  "findings" | "updateFinding" | "setup" | "startDocker" | "prepare" | "runActivity" | "reportMarkdown" | "runFindings" | "resumeRun" | "reachable"
>;

const reachableSchema = z.object({ address: z.string().trim().min(1).max(2048) }).strict();

/** Pentest forms show the first validation message, which names the field to fix. */
function pentestInput<T>(schema: z.ZodType<T>, value: unknown): T {
  const parsed = schema.safeParse(value);
  if (parsed.success) return parsed.data;
  const issue = parsed.error.issues[0];
  const field = issue?.path.join(".");
  throw new HttpError(400, issue ? `${field ? `${field}: ` : ""}${issue.message}` : "Invalid pentest data.");
}

export interface DashboardOptions {
  workspace: DashboardWorkspace;
  port?: number;
  webDir?: string;
  /** Explicit development origins only. Production has no cross-origin access. */
  devOrigins?: readonly string[];
  /** Opens the native folder chooser; tests inject a fake. Defaults to the operating system dialog. */
  pickDirectory?: FolderPicker;
  lifecycle?: { home: string; instanceId: string; token: string; activeScans: () => number; shutdown: () => Promise<void> };
  /** Checks for and installs new versions; absent where the dashboard is embedded in a test. */
  updater?: Pick<Updater, "view" | "install" | "busy">;
}

class HttpError extends Error {
  constructor(readonly status: number, message: string) { super(message); }
}

const resumeSchema = z.object({ steps: z.number().int().min(1).max(30).optional() }).strict();
const credentialSchema = z.object({ key: z.string().trim().min(1).max(8192).regex(/^[^\s\u0000-\u001f\u007f]+$/) }).strict();
const emptyBodySchema = z.object({}).strict();

async function body(request: Request): Promise<unknown> {
  const error = mutationRequestError(request);
  if (error) throw new HttpError(403, error);
  try { return await request.json(); }
  catch { throw new HttpError(400, "The request body must be valid JSON."); }
}

function routeId(value: string): string {
  if (!/^[a-zA-Z0-9-]+$/.test(value)) throw new HttpError(400, "Invalid scan or finding ID.");
  return value;
}

function errorStatus(error: Error): number {
  if (error instanceof HttpError) return error.status;
  if (error instanceof DirectoryListingError) return error.status;
  if (error instanceof FolderPickerError) return error.status;
  if (error instanceof AccountError) return error.status;
  if (error instanceof z.ZodError) return 400;
  if (/not found|no saved scan/i.test(error.message)) return 404;
  if (/already answering|not answering/i.test(error.message)) return 409;
  if (/action already ran|action was cancelled|action is no longer available|wait for the answer to finish/i.test(error.message)) return 409;
  if (/Docker is not running|Docker is not installed|Install Docker|engine is missing|Stop the running pentest/i.test(error.message)) return 409;
  if (/shutting down/i.test(error.message)) return 503;
  if (/already running|already complete|another process|scan lock|currently running|not running|not waiting|no resumable checkpoint|storage is busy/i.test(error.message)) return 409;
  if (/invalid|must |requires?|cannot |can't |not a directory|no folder at|ENOENT|not resumable|API.key|no source/i.test(error.message)) return 400;
  return 500;
}

function defaultWebDir(): string {
  const bundled = resolve(import.meta.dir, "web");
  return existsSync(bundled) ? bundled : resolve(import.meta.dir, "../../dist/web");
}

export function startDashboard(options: DashboardOptions): Bun.Server<void> {
  const workspace = options.workspace;
  const webDir = options.webDir ?? defaultWebDir();
  const devOrigins = options.devOrigins ?? [];
  for (const origin of devOrigins) {
    const url = new URL(origin);
    if (url.protocol !== "http:" || !["localhost", "127.0.0.1"].includes(url.hostname) || url.origin !== origin) {
      throw new Error("Development origins must be exact local HTTP origins.");
    }
  }
  const pickDirectory = options.pickDirectory ?? pickNativeFolder;
  let picking = false;
  const port = options.port ?? 6969;
  let shutdownRequested = false;
  if (!Number.isInteger(port) || port < 0 || port > 65535) throw new Error("Invalid dashboard port.");

  return Bun.serve<void>({
    hostname: "127.0.0.1",
    port,
    maxRequestBodySize: 64 * 1024,
    async fetch(request, server) {
      const headers = new Headers({ ...securityHeaders, "Cache-Control": "no-store" });
      const json = (value: unknown, status = 200) => Response.json(value, { status, headers });
      const requestError = localRequestError(request, server.port!, devOrigins);
      if (requestError) return json({ error: requestError }, 403);
      const origin = request.headers.get("origin");
      if (origin && devOrigins.includes(origin)) {
        headers.set("Access-Control-Allow-Origin", origin);
        headers.set("Vary", "Origin");
        if (request.method === "OPTIONS") {
          headers.set("Access-Control-Allow-Methods", "GET, POST, PATCH, DELETE");
          headers.set("Access-Control-Allow-Headers", "Content-Type, X-OpenHack-Client");
          return new Response(null, { status: 204, headers });
        }
      }
      try {
        const url = new URL(request.url);
        const path = url.pathname;
        const method = request.method;
        if (path === "/api/health" && method === "GET") {
          const home = options.lifecycle?.home ?? (await workspace.getSettings()).home;
          return json({ app: "openhack", version, home, ...(options.lifecycle ? {instanceId: options.lifecycle.instanceId, activeScans: options.lifecycle.activeScans()} : {}) });
        }
        // An update ends with a restart, which would stop anything started in the meantime.
        if (options.updater?.busy && method !== "GET" && path !== "/api/shutdown" && !path.startsWith("/api/update")) throw new HttpError(409, "OpenHack is updating. Try again when it has restarted.");
        if (path === "/api/shutdown") {
          if (method !== "POST") throw new HttpError(405, "Method not allowed.");
          const input = z.object({ instanceId: z.string() }).strict().parse(await body(request));
          const lifecycle = options.lifecycle;
          const supplied = Buffer.from(request.headers.get("x-openhack-token") ?? "");
          const expected = Buffer.from(lifecycle?.token ?? "");
          if (!lifecycle || input.instanceId !== lifecycle.instanceId || supplied.length !== expected.length || !timingSafeEqual(supplied, expected)) {
            throw new HttpError(403, "This dashboard can only be stopped by its local owner.");
          }
          if (!shutdownRequested) {
            shutdownRequested = true;
            // Return the acknowledgement before gracefully closing the listening server.
            setTimeout(() => { void lifecycle.shutdown().catch(() => console.error("OpenHack could not finish shutting down cleanly.")); }, 50);
          }
          return json({ stopping: true }, 202);
        }
        if (path === "/api/scans") {
          if (method === "GET") {
            const scans = await workspace.listScans();
            const hosts = await workspace.repositoryHosts?.(scans.map(scan => scan.root));
            return json({ scans, ...(hosts ? { hosts } : {}) });
          }
          if (method === "POST") return json({ scan: await workspace.startScan(startScanSchema.parse(await body(request))) }, 202);
          throw new HttpError(405, "Method not allowed.");
        }
        // Downloads of the scan history, filtered as the Scans page is, or of one scan.
        const exportRoute = path === "/api/scans/export" ? [path] : path.match(/^\/api\/scans\/([^/]+)\/export$/);
        if (exportRoute) {
          if (method !== "GET") throw new HttpError(405, "Method not allowed.");
          const scanId = exportRoute[1] === undefined ? undefined : routeId(decodeURIComponent(exportRoute[1]));
          const parsed = scanExportQuerySchema.safeParse(Object.fromEntries(url.searchParams));
          const keys = [...url.searchParams.keys()];
          if (!parsed.success || new Set(keys).size !== keys.length || (scanId && keys.some(key => key !== "format"))) {
            throw new HttpError(400, "Export with format json or csv, and the Scans page's status, project and q filters.");
          }
          const { format, ...filter } = parsed.data;
          const history = await workspace.scanHistory();
          if (scanId && !history.some(entry => entry.scan.id === scanId)) throw new HttpError(404, `Scan ${scanId} not found.`);
          // Selected from the whole history, so each scan keeps the number the dashboard shows.
          const scans = selectScans(history, filter).filter(scan => !scanId || scan.id === scanId);
          const exportedAt = new Date();
          headers.set("Content-Type", format === "csv" ? "text/csv; charset=utf-8" : "application/json; charset=utf-8");
          headers.set("Content-Disposition", `attachment; filename="${scanExportFileName(format, exportedAt, scanId)}"`);
          return new Response(scanExportBody(format, scans, filter, exportedAt), { headers });
        }
        const scanFindingsRoute = path.match(/^\/api\/scans\/([^/]+)\/findings$/);
        if (scanFindingsRoute) {
          if (method !== "GET") throw new HttpError(405, "Method not allowed.");
          return json({ findings: await workspace.listScanFindings(routeId(decodeURIComponent(scanFindingsRoute[1]!))) });
        }
        const scanRoute = path.match(/^\/api\/scans\/([^/]+)(?:\/(resume|cancel|recheck))?$/);
        if (scanRoute) {
          const id = routeId(decodeURIComponent(scanRoute[1]!));
          const action = scanRoute[2];
          if (!action && method === "GET") return json({ scan: await workspace.getScan(id) });
          if (action && method === "POST") {
            const input = await body(request);
            if (action === "resume") return json({ scan: await workspace.resumeScan(id, resumeSchema.parse(input)) }, 202);
            z.object({}).strict().parse(input);
            if (action === "recheck") return json({ scan: await workspace.recheckScan(id) }, 202);
            return json({ scan: await workspace.cancelScan(id) });
          }
          throw new HttpError(405, "Method not allowed.");
        }
        if (path === "/api/projects/settings") {
          if (!workspace.getProjectSettings || !workspace.updateProjectSettings) throw new HttpError(404, "API route not found.");
          if (method === "GET") {
            const root = url.searchParams.get("root");
            if (!root) throw new HttpError(400, "Choose a project.");
            return json({ project: await workspace.getProjectSettings(root) });
          }
          if (method === "PATCH") {
            const { root, ...settings } = projectSettingsPatchSchema.parse(await body(request));
            return json({ project: await workspace.updateProjectSettings(root, settings) });
          }
          throw new HttpError(405, "Method not allowed.");
        }
        if (path === "/api/findings") {
          if (method === "GET") return json({ findings: await workspace.listFindings() });
          throw new HttpError(405, "Method not allowed.");
        }
        if (path === "/api/editors") {
          if (method !== "GET") throw new HttpError(405, "Method not allowed.");
          return json(await sourceEditors());
        }
        const openRoute = path.match(/^\/api\/findings\/([^/]+)\/open-source$/);
        if (openRoute) {
          if (method !== "POST") throw new HttpError(405, "Method not allowed.");
          // body() enforces the local mutation guard (X-OpenHack-Client) before the editor launches.
          const input = z.object({ editor: z.string().max(80).optional() }).strict().parse(await body(request));
          const parts = decodeURIComponent(openRoute[1]!).split(":");
          if (parts.length !== 2) throw new HttpError(400, "Invalid finding key.");
          const finding = await workspace.getFinding(routeId(parts[0]!), routeId(parts[1]!));
          try { await openFindingSource(finding, input.editor); }
          catch (error) { throw new HttpError(400, error instanceof Error && !("code" in error) ? error.message : "The source file or editor could not be opened."); }
          return json({ opened: true });
        }
        const findingRoute = path.match(/^\/api\/findings\/([^/]+)$/);
        if (findingRoute) {
          const parts = decodeURIComponent(findingRoute[1]!).split(":");
          if (parts.length !== 2) throw new HttpError(400, "Invalid finding key.");
          const scanId = routeId(parts[0]!);
          const findingId = routeId(parts[1]!);
          if (method === "GET") return json({ finding: await workspace.getFinding(scanId, findingId) });
          if (method !== "PATCH") throw new HttpError(405, "Method not allowed.");
          return json({ finding: await workspace.updateFinding(scanId, findingId, triagePatchSchema.parse(await body(request))) });
        }
        if (path === "/api/chats") {
          if (method === "GET") return json({ chats: await workspace.listChats() });
          if (method === "POST") return json({ chat: await workspace.createChat(chatAskSchema.parse(await body(request))) }, 202);
          throw new HttpError(405, "Method not allowed.");
        }
        // An action card's Run / Cancel: POST /api/chats/<id>/actions/<actionId> {decision}.
        const actionRoute = path.match(/^\/api\/chats\/([^/]+)\/actions\/([a-zA-Z0-9-]+)$/);
        if (actionRoute) {
          if (method !== "POST") throw new HttpError(405, "Method not allowed.");
          const id = routeId(decodeURIComponent(actionRoute[1]!));
          return json({ chat: await workspace.decideChatAction(id, actionRoute[2]!, await body(request)) });
        }
        const chatRoute = path.match(/^\/api\/chats\/([^/]+)(?:\/(messages|stop))?$/);
        if (chatRoute) {
          const id = routeId(decodeURIComponent(chatRoute[1]!));
          const action = chatRoute[2];
          if (!action && method === "GET") return json({ chat: await workspace.getChat(id) });
          if (!action && method === "DELETE") {
            if (!emptyBodySchema.safeParse(await body(request)).success) throw new HttpError(400, "Deleting a chat expects an empty JSON object.");
            await workspace.deleteChat(id);
            return json({ deleted: true });
          }
          if (action === "messages" && method === "POST") return json({ chat: await workspace.sendChatMessage(id, chatAskSchema.parse(await body(request))) }, 202);
          if (action === "stop" && method === "POST") {
            if (!emptyBodySchema.safeParse(await body(request)).success) throw new HttpError(400, "Stopping a chat expects an empty JSON object.");
            return json({ chat: await workspace.stopChat(id) });
          }
          throw new HttpError(405, "Method not allowed.");
        }
        if (path === "/api/pentests" || path.startsWith("/api/pentests/")) {
          const pentests = workspace.pentests;
          if (!pentests) throw new HttpError(404, "Pentesting is not available in this install.");
          if (path === "/api/pentests") {
            if (method === "GET") return json({ pentests: await pentests.list() });
            if (method === "POST") {
              // Checked here for a readable error; created from what was sent, so limits left out take the Settings defaults.
              const raw = await body(request);
              pentestInput(engagementInputSchema, raw);
              return json({ pentest: await pentests.create(raw as EngagementInput) }, 201);
            }
            throw new HttpError(405, "Method not allowed.");
          }
          if (path === "/api/pentests/setup") {
            if (method === "GET") return json({ setup: await pentests.setup() });
            throw new HttpError(405, "Method not allowed.");
          }
          if (path === "/api/pentests/reachable") {
            // A POST, so another site cannot use it to probe the network.
            if (method !== "POST") throw new HttpError(405, "Method not allowed.");
            const { address } = pentestInput(reachableSchema, await body(request));
            return json({ reachable: await pentests.reachable(address) });
          }
          if (path === "/api/pentests/docker/start" || path === "/api/pentests/sandbox/prepare") {
            if (method !== "POST") throw new HttpError(405, "Method not allowed.");
            if (!emptyBodySchema.safeParse(await body(request)).success) throw new HttpError(400, "This action expects an empty JSON object.");
            // Starting Docker can take a minute or two; the native app opens meanwhile.
            server.timeout(request, 0);
            if (path === "/api/pentests/docker/start") return json({ setup: await pentests.startDocker() });
            void pentests.prepare().catch(() => {});
            return json({ setup: await pentests.setup() }, 202);
          }
          if (path === "/api/pentests/findings") {
            if (method === "GET") return json({ findings: await pentests.findings() });
            throw new HttpError(405, "Method not allowed.");
          }
          const findingMatch = path.match(/^\/api\/pentests\/findings\/([^/]+)$/);
          if (findingMatch) {
            const key = decodeURIComponent(findingMatch[1]!);
            if (!/^[a-f0-9-]{36}:[a-f0-9-]{36}:[A-Za-z0-9_-]{1,40}$/.test(key)) throw new HttpError(400, "Invalid finding key.");
            if (method !== "PATCH") throw new HttpError(405, "Method not allowed.");
            return json({ finding: await pentests.updateFinding(key, pentestInput(pentestTriagePatchSchema, await body(request))) });
          }
          const runFileMatch = path.match(/^\/api\/pentests\/([a-f0-9-]{36})\/runs\/([a-f0-9-]{36})\/(activity|report|findings)$/);
          if (runFileMatch) {
            const [, id = "", runId = "", what] = runFileMatch;
            if (method !== "GET") throw new HttpError(405, "Method not allowed.");
            if (what === "activity") return json({ activity: await pentests.runActivity(id, runId) });
            if (what === "findings") return json({ findings: await pentests.runFindings(id, runId) });
            return new Response(await pentests.reportMarkdown(id, runId), {
              headers: {
                "Content-Type": "text/markdown; charset=utf-8",
                "Content-Disposition": `attachment; filename="pentest-report-${runId.slice(0, 8)}.md"`,
                "Cache-Control": "no-store",
              },
            });
          }
          const runMatch = path.match(/^\/api\/pentests\/([a-f0-9-]{36})\/runs(?:\/([a-f0-9-]{36})(?:\/(cancel|resume))?)?$/);
          if (runMatch) {
            const id = runMatch[1]!, runId = runMatch[2], action = runMatch[3];
            if (!runId && method === "GET") return json({ runs: await pentests.runs(id) });
            if (!runId && method === "POST") {
              if (!emptyBodySchema.safeParse(await body(request)).success) throw new HttpError(400, "Starting a pentest expects an empty JSON object.");
              return json({ run: await pentests.startRun(id) }, 202);
            }
            if (runId && !action && method === "GET") return json({ run: await pentests.getRun(id, runId) });
            if (runId && action === "resume" && method === "POST") {
              if (!emptyBodySchema.safeParse(await body(request)).success) throw new HttpError(400, "Resuming a pentest expects an empty JSON object.");
              return json({ run: await pentests.resumeRun(id, runId) }, 202);
            }
            if (runId && action === "cancel" && method === "POST") {
              if (!emptyBodySchema.safeParse(await body(request)).success) throw new HttpError(400, "Stopping a pentest expects an empty JSON object.");
              return json({ run: await pentests.cancelRun(id, runId) });
            }
            throw new HttpError(405, "Method not allowed.");
          }
          const engagementMatch = path.match(/^\/api\/pentests\/([a-f0-9-]{36})$/);
          if (engagementMatch) {
            const id = engagementMatch[1]!;
            if (method === "GET") return json(await pentests.get(id));
            if (method === "PATCH") {
              // Validate for field errors, but pass the raw body: an edit changes only the keys it sends.
              const raw = await body(request);
              pentestInput(engagementPatchSchema, raw);
              return json({ pentest: await pentests.update(id, raw as EngagementPatch) });
            }
            if (method === "DELETE") {
              if (!emptyBodySchema.safeParse(await body(request)).success) throw new HttpError(400, "Deleting a pentest expects an empty JSON object.");
              await pentests.remove(id);
              return json({ deleted: true });
            }
            throw new HttpError(405, "Method not allowed.");
          }
          throw new HttpError(404, "API route not found.");
        }
        if (path === "/api/account" || path.startsWith("/api/account/")) {
          const account = workspace.account;
          if (!account) throw new HttpError(404, "OpenHack sign-in is not available in this install.");
          if (path === "/api/account" && method === "GET") return json({ account: await account.view() });
          if ((path === "/api/account/sign-in" || path === "/api/account/sign-out") && method === "POST") {
            if (!emptyBodySchema.safeParse(await body(request)).success) throw new HttpError(400, "This action expects an empty JSON object.");
            return json({ account: path.endsWith("/sign-in") ? await account.startSignIn() : await account.signOut() });
          }
          if (!["/api/account", "/api/account/sign-in", "/api/account/sign-out"].includes(path)) throw new HttpError(404, "API route not found.");
          throw new HttpError(405, "Method not allowed.");
        }
        if (path === "/api/update" || path.startsWith("/api/update/")) {
          const updater = options.updater;
          if (!updater) throw new HttpError(404, "Not found.");
          if (path === "/api/update" && method === "GET") return json({ update: await updater.view() });
          if ((path === "/api/update/check" || path === "/api/update/install") && method === "POST") {
            if (!emptyBodySchema.safeParse(await body(request)).success) throw new HttpError(400, "This request expects an empty JSON object.");
            if (path === "/api/update/check") return json({ update: await updater.view({ check: true }) });
            if (updater.busy) return json({ update: await updater.view() }, 202);
            // Updating restarts the dashboard, which would stop work in progress.
            if ((options.lifecycle?.activeScans() ?? 0) > 0) throw new HttpError(409, "A scan or pentest is running. Update when it finishes.");
            // The download runs on after this reply; the dashboard reads its progress from GET /api/update.
            void updater.install().catch(() => {});
            return json({ update: await updater.view() }, 202);
          }
          throw new HttpError(405, "Method not allowed.");
        }
        if (path === "/api/settings") {
          if (method === "GET") return json({ settings: await workspace.getSettings() });
          if (method === "PATCH") return json({ settings: await workspace.updateSettings(settingsPatchSchema.parse(await body(request))) });
          throw new HttpError(405, "Method not allowed.");
        }
        if (path === "/api/providers/refresh") {
          if (method !== "POST") throw new HttpError(405, "Method not allowed.");
          if (!emptyBodySchema.safeParse(await body(request)).success) throw new HttpError(400, "Provider refresh expects an empty JSON object.");
          return json({ providers: await workspace.refreshProviders() });
        }
        const modelsRoute = path.match(/^\/api\/providers\/(openai|anthropic|morph|silkcompute|codex|claude-code|custom:[a-f0-9-]{36})\/models$/);
        if (modelsRoute) {
          if (method !== "GET") throw new HttpError(405, "Method not allowed.");
          const provider = modelsRoute[1] as ProviderRef;
          try { return json({ models: await workspace.listModels(provider, url.searchParams.get("refresh") === "1") }); }
          catch (failure) { throw new HttpError(502, failure instanceof Error ? failure.message : "The provider could not list its models."); }
        }
        const credentialRoute = path.match(/^\/api\/providers\/(openai|anthropic|morph|silkcompute|custom:[a-f0-9-]{36})\/credentials$/);
        if (credentialRoute) {
          if (method !== "POST" && method !== "DELETE") throw new HttpError(405, "Method not allowed.");
          const provider = credentialRoute[1] as CredentialProvider;
          const input = await body(request);
          if (method === "DELETE") {
            if (!emptyBodySchema.safeParse(input).success) throw new HttpError(400, "Removing saved credentials expects an empty JSON object.");
            try { return json({ settings: await workspace.removeCredential(provider) }); }
            catch { throw new HttpError(500, "Could not finish removing the saved API key. Check the OpenHack data directory and retry."); }
          }
          const parsed = credentialSchema.safeParse(input);
          if (!parsed.success) throw new HttpError(400, "Provide a nonempty API key of at most 8192 characters, without whitespace or control characters.");
          // A key the provider refuses is not saved. The message is OpenHack's own, never the provider's response.
          try { await workspace.verifyCredential?.(provider, parsed.data.key); }
          catch (failure) { throw new HttpError(400, failure instanceof KeyRejectedError ? failure.message : "Could not check the API key. Try again."); }
          try { return json({ settings: await workspace.configureCredential(provider, parsed.data.key) }); }
          catch { throw new HttpError(500, "Could not finish saving the API key. Check the OpenHack data directory and retry."); }
        }
        if (path === "/api/directories/list") {
          if (method !== "POST") throw new HttpError(405, "Method not allowed.");
          return json(await listDirectories(directoryListSchema.parse(await body(request))));
        }
        if (path === "/api/directories/pick") {
          if (method !== "POST") throw new HttpError(405, "Method not allowed.");
          if (!emptyBodySchema.safeParse(await body(request)).success) throw new HttpError(400, "Choosing a folder expects an empty JSON object.");
          if (picking) throw new FolderPickerError(409, "A folder chooser is already open. Finish or cancel it first.");
          picking = true;
          // The user may keep the native dialog open well past the default idle timeout.
          server.timeout(request, 0);
          try {
            const chosen = await pickDirectory(request.signal);
            return json({ path: typeof chosen === "string" && chosen ? chosen : null });
          } finally { picking = false; }
        }
        if (path === "/api" || path.startsWith("/api/")) throw new HttpError(404, "API route not found.");
        if (method !== "GET" && method !== "HEAD") throw new HttpError(405, "Method not allowed.");
        const file = await dashboardFile(webDir, path, standalone && options.webDir === undefined);
        if (!file) {
          if (path === "/" && !existsSync(resolve(webDir, "index.html"))) {
            return new Response("The dashboard has not been built. Run `bun run build`, then start OpenHack again.", { status: 503, headers });
          }
          throw new HttpError(404, "File not found.");
        }
        const asset = Bun.file(file);
        headers.set("Content-Type", asset.type || "application/octet-stream");
        if (extname(file) !== ".html" && path.startsWith("/assets/")) headers.set("Cache-Control", "public, max-age=31536000, immutable");
        return new Response(method === "HEAD" ? null : asset, { headers });
      } catch (value) {
        const error = value instanceof Error ? value : new Error("The local request failed.");
        const status = errorStatus(error);
        const message = error instanceof z.ZodError
          ? "Invalid request data. Check the supplied fields and values."
          : error instanceof URIError ? "The URL is malformed."
          : status >= 500 && !(error instanceof HttpError) && !(error instanceof FolderPickerError) && !(error instanceof AccountError) ? "The local request could not be completed. Check the OpenHack data directory and try again."
          : error.message;
        return json({ error: message }, error instanceof URIError ? 400 : status);
      }
    },
  });
}
