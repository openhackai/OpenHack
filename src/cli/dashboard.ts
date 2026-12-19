import { spawn, type ChildProcess } from "node:child_process";
import { constants } from "node:fs";
import { open, unlink } from "node:fs/promises";
import { createConnection } from "node:net";
import { join, resolve } from "node:path";
import { randomBytes } from "node:crypto";
import { z } from "zod";
import type { LocalWorkspace } from "../core/workspace";
import { atomicJson, isMissing, privateDirectory, processAlive, processLock, readRegular, regularDirectory } from "../core/files";
import { startDashboard } from "../server";
import { standalone } from "../server/embedded";
import { openBrowser } from "./browser";
import { safe } from "./display";
import { Updater } from "../core/updates";
import { reportVersion } from "../core/telemetry";
import { dashboardConnectHost, dashboardHost, defaultDashboardHost, isLocalDashboardHost } from "../server/binding";
import { dashboardFetch, dashboardUrl, launchBinding, readDashboardBinding, saveDashboardBinding, type DashboardBinding } from "./dashboard-binding";

const runtimeSchema = z.object({
  version: z.literal(1), home: z.string(), port: z.number().int(), pid: z.number().int().positive(),
  instanceId: z.string().uuid(), token: z.string().regex(/^[a-f0-9]{64}$/),
}).strict();
type Runtime = z.infer<typeof runtimeSchema>;
const healthSchema = z.object({ app: z.literal("openhack"), home: z.string(), instanceId: z.string().optional(), activeScans: z.number().int().nonnegative().optional() });

export interface DashboardStatus {
  state: "stopped" | "running" | "unmanaged" | "occupied";
  url: string;
  activeScans: number;
  detail?: string;
}

function checkedPort(port: number): number { return z.number().int().min(1).max(65535).parse(port); }
function runtimePath(home: string, port: number): string { return join(home, `dashboard-${port}.json`); }
async function readRuntime(home: string, port: number): Promise<Runtime | undefined> {
  try {
    await regularDirectory(home);
    const parsed = runtimeSchema.safeParse(JSON.parse(await readRegular(runtimePath(home, port), 4096)));
    return parsed.success && parsed.data.home === home && parsed.data.port === port ? parsed.data : undefined;
  } catch { return undefined; }
}
async function withRuntimeLock<T>(home: string, port: number, action: () => Promise<T>): Promise<T> {
  const deadline = Date.now() + 4000;
  for (;;) {
    let release: () => Promise<void>;
    try { release = await processLock(join(home, `dashboard-${port}.state.lock`)); }
    catch (error) {
      if (!(error instanceof Error) || !/Another process owns|Storage recovery is busy/.test(error.message) || Date.now() >= deadline) throw error;
      await Bun.sleep(25); continue;
    }
    try { return await action(); } finally { await release(); }
  }
}
async function portOpen(port: number, host: string): Promise<boolean> {
  return new Promise(resolveResult => {
    const socket = createConnection({ host: dashboardConnectHost(host), port });
    const finish = (value: boolean) => { socket.destroy(); resolveResult(value); };
    socket.setTimeout(500, () => finish(true));
    socket.once("connect", () => finish(true));
    socket.once("error", () => finish(false));
  });
}
async function health(port: number, binding: DashboardBinding, runtime?: Runtime) {
  const response = await dashboardFetch("/api/health", port, binding, {
    signal: AbortSignal.timeout(2000),
    ...(binding.tls && runtime ? { headers: { "X-OpenHack-Token": runtime.token } } : {}),
  });
  if (!response.ok) { await response.body?.cancel(); return undefined; }
  const reader = response.body?.getReader();
  if (!reader) return undefined;
  const chunks: Uint8Array[] = [];
  let size = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > 16 * 1024) { await reader.cancel(); return undefined; }
      chunks.push(value);
    }
  } finally { reader.releaseLock(); }
  const parsed = healthSchema.safeParse(JSON.parse(Buffer.concat(chunks, size).toString("utf8")));
  return parsed.success ? parsed.data : undefined;
}

async function inspectDashboard(workspace: Pick<LocalWorkspace, "home">, port: number, requestedHost?: string) {
  checkedPort(port);
  const runtime = await readRuntime(workspace.home, port);
  const saved = await readDashboardBinding(workspace.home, port);
  const managed = runtime && processAlive(runtime.pid);
  const host = (managed ? undefined : requestedHost) ?? saved?.host ?? defaultDashboardHost;
  const binding = saved?.host === host ? saved : { host };
  const url = dashboardUrl(port, host);
  const result = (status: DashboardStatus) => ({ status, binding, runtime });
  if (!isLocalDashboardHost(host)) return result({ state: "stopped", url, activeScans: 0 });
  let current: Awaited<ReturnType<typeof health>>;
  try { current = await health(port, binding, runtime); }
  catch {
    return result(await portOpen(port, host)
      ? { state: "occupied", url, activeScans: 0, detail: "Another service is using this port or the dashboard is not responding." }
      : { state: "stopped", url, activeScans: 0 });
  }
  if (!current || current.home !== workspace.home) return result({ state: "occupied", url, activeScans: 0, detail: "This port belongs to another service or another OpenHack data directory." });
  const activeScans = current.activeScans ?? 0;
  if (managed && runtime.instanceId === current.instanceId) return result({ state: "running", url, activeScans });
  return result({ state: "unmanaged", url, activeScans, detail: "This dashboard was started without local lifecycle controls. Stop it in its original terminal." });
}

export async function getDashboardStatus(workspace: Pick<LocalWorkspace, "home">, port: number, host?: string): Promise<DashboardStatus> {
  return (await inspectDashboard(workspace, port, host)).status;
}

/** Opens only an identified OpenHack dashboard belonging to this data directory. */
export async function openDashboard(workspace: Pick<LocalWorkspace, "home">, port: number): Promise<DashboardStatus> {
  const status = await getDashboardStatus(workspace, port);
  if (status.state !== "running" && status.state !== "unmanaged") throw new Error(status.detail ?? "The dashboard is not running.");
  // A machine with no way to open a browser (a server, a minimal Linux) still has a running dashboard.
  await openBrowser(status.url).catch(() => console.error(`Open ${status.url} in your browser.`));
  return status;
}

export async function stopDashboard(workspace: Pick<LocalWorkspace, "home">, port: number, host?: string): Promise<DashboardStatus> {
  const { status, binding, runtime } = await inspectDashboard(workspace, port, host);
  if (status.state === "stopped") return status;
  if (host !== undefined && binding.host !== host) throw new Error("The running dashboard is bound to a different host.");
  if (status.state !== "running") throw new Error(status.detail ?? "This dashboard cannot be stopped from here.");
  if (!runtime) throw new Error("The dashboard owner record changed. Check its status and retry.");
  const response = await dashboardFetch("/api/shutdown", port, binding, {
    method: "POST", headers: { "Content-Type": "application/json", "X-OpenHack-Client": "dashboard", "X-OpenHack-Token": runtime.token },
    body: JSON.stringify({ instanceId: runtime.instanceId }), signal: AbortSignal.timeout(5000),
  });
  if (!response.ok) throw new Error("The dashboard owner changed or shutdown was rejected. Check its status and retry.");
  const deadline = Date.now() + 15_000;
  while (Date.now() < deadline) {
    const current = await health(port, binding, runtime).catch(() => undefined);
    if (current && current.instanceId !== runtime.instanceId) return getDashboardStatus(workspace, port);
    if (!current) {
      const status = await getDashboardStatus(workspace, port);
      if (status.state === "stopped") {
        const remaining = await readRuntime(workspace.home, port);
        if (remaining?.instanceId !== runtime.instanceId || !processAlive(remaining.pid)) return status;
      }
    }
    await Bun.sleep(100);
  }
  throw new Error("Shutdown was requested, but the dashboard is still finishing its scans. Check its status shortly.");
}

/** Foreground runner shared by explicit dashboard commands and detached launches. */
export async function runDashboard(workspace: LocalWorkspace, port: number, noOpen = false, requestedHost?: string): Promise<Bun.Server<void> | undefined> {
  checkedPort(port);
  const host = requestedHost === undefined ? (await readDashboardBinding(workspace.home, port))?.host ?? defaultDashboardHost : dashboardHost(requestedHost);
  if (!isLocalDashboardHost(host)) throw new Error("Dashboard host must be assigned to a local interface.");
  const url = dashboardUrl(port, host);
  const runtime: Runtime = { version: 1, home: workspace.home, port, pid: process.pid, instanceId: crypto.randomUUID(), token: randomBytes(32).toString("hex") };
  let server: Bun.Server<void> | undefined;
  let stopping: Promise<void> | undefined;
  const stop = () => {
    stopping ??= (async () => {
      process.removeListener("SIGINT", onSignal);
      process.removeListener("SIGTERM", onSignal);
      try { await workspace.shutdown(); }
      finally {
        await server?.stop(true);
        await withRuntimeLock(workspace.home, port, async () => {
          const current = await readRuntime(workspace.home, port);
          if (current?.instanceId === runtime.instanceId) await unlink(runtimePath(workspace.home, port)).catch(error => { if (!isMissing(error)) throw error; });
        });
      }
    })();
    return stopping;
  };
  const onSignal = () => { void stop().catch(() => console.error("OpenHack could not finish shutting down cleanly.")); };
  // After an update the executable on disk is the new version: stop, then start it on the same port.
  const restart = async () => {
    await stop();
    const child = await launchDetached(workspace.home, port, host);
    child.unref();
    // Nothing should keep this process alive once the server has stopped; leave if something does.
    setTimeout(() => process.exit(0), 500).unref();
  };
  const updater = new Updater({
    home: workspace.home, afterInstall: restart,
    automatic: async () => process.env.OPENHACK_NO_UPDATE_CHECK !== "1" && (await workspace.getConfiguration()).updateCheck !== false,
  });
  await privateDirectory(workspace.home);
  try {
    await withRuntimeLock(workspace.home, port, async () => {
      const existing = await readRuntime(workspace.home, port);
      if (existing && processAlive(existing.pid) && (await inspectDashboard(workspace, port)).status.state !== "stopped") {
        throw new Error("A dashboard already owns this port for this workspace.");
      }
      const saved = await readDashboardBinding(workspace.home, port);
      const binding = launchBinding(host, saved);
      const remote = binding.tls && { password: binding.tls.password, cert: Bun.file(binding.tls.cert), key: Bun.file(binding.tls.key) };
      server = startDashboard({ workspace, port, host, remote, updater, lifecycle: { home: workspace.home, instanceId: runtime.instanceId, token: runtime.token, activeScans: () => workspace.activeScanCount, shutdown: stop } });
      try {
        if (saved || host !== defaultDashboardHost) await saveDashboardBinding(workspace.home, port, binding);
        await atomicJson(runtimePath(workspace.home, port), runtime);
      }
      catch (error) {
        try { await workspace.shutdown(); } finally { await server.stop(true); }
        throw error;
      }
    });
  }
  catch (error) {
    const existing = await inspectDashboard(workspace, port, host);
    if (existing.status.state !== "running" && existing.status.state !== "unmanaged") throw error;
    if (existing.binding.host !== host) throw new Error("Stop the running dashboard before changing its host.");
    console.log(`OpenHack is already running at ${url}`);
    if (!noOpen) await openBrowser(url).catch(() => console.error(`Open ${url} in your browser.`));
    return undefined;
  }
  process.once("SIGINT", onSignal);
  process.once("SIGTERM", onSignal);
  // The install or update event, if this version has not been reported. It never delays or fails the dashboard.
  void workspace.getConfiguration().then(settings => reportVersion({ home: workspace.home, setting: settings.telemetry })).catch(() => {});
  console.log(`OpenHack dashboard: ${url}\nData: ${safe(workspace.home)}\nPress Ctrl+C to stop.`);
  if (!noOpen) await openBrowser(url).catch(() => console.error(`Open ${url} in your browser.`));
  return server;
}

/** Starts the same runner in an independent process that survives its launcher. */
export async function startDashboardBackground(workspace: Pick<LocalWorkspace, "home">, port: number, options: { open?: boolean; entrypoint?: string; startupTimeoutMs?: number; host?: string } = {}): Promise<DashboardStatus> {
  const startupTimeoutMs = z.number().int().min(100).max(60_000).parse(options.startupTimeoutMs ?? 15_000);
  const requestedHost = options.host === undefined ? undefined : dashboardHost(options.host);
  const { status: current, binding } = await inspectDashboard(workspace, port, requestedHost);
  const host = requestedHost ?? binding.host;
  if (current.state === "running" || current.state === "unmanaged") {
    if (binding.host !== host) throw new Error("Stop the running dashboard before changing its host.");
    if (options.open !== false) await openDashboard(workspace, port);
    return current;
  }
  if (current.state === "occupied") throw new Error(current.detail);
  if (!isLocalDashboardHost(host)) throw new Error("Dashboard host must be assigned to a local interface.");
  launchBinding(host, await readDashboardBinding(workspace.home, port));
  const logPath = join(workspace.home, `dashboard-${port}.log`);
  let exited: number | null | undefined;
  const child = await launchDetached(workspace.home, port, host, options.entrypoint, code => { exited = code; });
  child.unref();
  let started: DashboardStatus;
  try {
    const deadline = Date.now() + startupTimeoutMs;
    for (;;) {
      const { status, binding } = await inspectDashboard(workspace, port, host);
      if (status.state === "running") {
        if (binding.host !== host) throw new Error("Stop the running dashboard before changing its host.");
        if ((await readRuntime(workspace.home, port))?.pid !== child.pid) await terminateLaunch(child);
        started = status; break;
      }
      if (exited !== undefined) throw new Error(`The dashboard did not start. Check ${safe(logPath)} for details.`);
      if (Date.now() >= deadline) throw new Error(`The dashboard did not start within its deadline. Check ${safe(logPath)} for details.`);
      await Bun.sleep(100);
    }
  } catch (error) { await terminateLaunch(child); throw error; }
  if (options.open !== false) await openDashboard(workspace, port);
  return started;
}

/** Starts `openhack dashboard` for this data folder in its own process group, writing to the dashboard log. */
async function launchDetached(home: string, port: number, host: string, entrypoint?: string, onExit?: (code: number | null) => void): Promise<ChildProcess> {
  const script = entrypoint ?? process.argv[1];
  if (!standalone && !script) throw new Error("Could not locate the OpenHack executable. Run openhack dashboard from a terminal.");
  await privateDirectory(home);
  const log = await open(join(home, `dashboard-${port}.log`), constants.O_APPEND | constants.O_CREAT | constants.O_WRONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK, 0o600);
  let child: ChildProcess | undefined;
  try {
    const info = await log.stat();
    if (!info.isFile() || info.nlink !== 1) throw new Error("Dashboard logs must be stored in a regular file without hard links.");
    if (process.platform !== "win32") await log.chmod(0o600);
    const launcher = standalone && !entrypoint ? [] : [resolve(script!)];
    child = spawn(process.execPath, [...launcher, "dashboard", "--port", String(port), "--host", host, "--home", home, "--no-open"], {
      detached: true, stdio: ["ignore", log.fd, log.fd], env: process.env,
    });
    if (onExit) child.once("exit", onExit);
    const spawned = child;
    await new Promise<void>((resolveSpawn, reject) => { spawned.once("spawn", resolveSpawn); spawned.once("error", reject); });
    return child;
  } catch (error) { if (child) await terminateLaunch(child); throw error; }
  finally { await log.close(); }
}

/** Only terminate the process group created by this failed launch, never a stored PID. */
async function terminateLaunch(child: ChildProcess): Promise<void> {
  if (!child.pid || child.exitCode !== null || child.signalCode !== null) return;
  const stop = (signal: NodeJS.Signals) => {
    try {
      if (process.platform === "win32") child.kill(signal);
      else process.kill(-child.pid!, signal);
    } catch (error) { if (!(error && typeof error === "object" && "code" in error && error.code === "ESRCH")) throw error; }
  };
  const wait = (milliseconds: number) => new Promise<void>(resolveWait => {
    if (child.exitCode !== null || child.signalCode !== null) { resolveWait(); return; }
    const done = () => { clearTimeout(timer); child.removeListener("exit", done); resolveWait(); };
    const timer = setTimeout(done, milliseconds);
    child.once("exit", done);
  });
  stop("SIGTERM");
  await wait(1500);
  if (child.exitCode === null && child.signalCode === null) {
    stop("SIGKILL");
    await wait(1000);
  }
}
