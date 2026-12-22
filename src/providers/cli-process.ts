import { spawn } from "node:child_process";
import { mkdirSync } from "node:fs";
import { delimiter, join } from "node:path";

export interface CliRequest {
  command: "codex" | "claude" | "opencode";
  args: string[];
  cwd: string;
  input?: string;
  env: NodeJS.ProcessEnv;
  signal: AbortSignal;
  timeoutMs?: number;
  onStdoutLine?: (line: string) => void;
}
export interface CliResult { stdout: string; stderr: string; exitCode: number }
export type CliRunner = (request: CliRequest) => Promise<CliResult>;

/** Pass only OS/runtime locations. API credentials, endpoint overrides, preload hooks, and nesting flags stay out. */
export function subscriptionEnvironment(source: NodeJS.ProcessEnv = process.env): NodeJS.ProcessEnv {
  const keys = ["PATH", "HOME", "USERPROFILE", "USER", "LOGNAME", "TMPDIR", "TMP", "TEMP", "LANG", "LC_ALL", "LC_CTYPE", "SystemRoot", "SYSTEMROOT", "WINDIR", "COMSPEC", "PATHEXT", "APPDATA", "LOCALAPPDATA", "XDG_CONFIG_HOME", "XDG_DATA_HOME", "CODEX_HOME", "CLAUDE_CONFIG_DIR"];
  const env: NodeJS.ProcessEnv = {};
  for (const key of keys) if (source[key] !== undefined) env[key] = source[key];
  env.PATH = withInstallDirectories(env.PATH, source);
  return {...env, NO_COLOR: "1", TERM: "dumb", DISABLE_TELEMETRY: "1", CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC: "1", CLAUDE_CODE_SAFE_MODE: "1"};
}

/**
 * The tools OpenCode's default "build" agent can run. OpenHack feeds source through the scanner's own callback, so the
 * CLI must use none of them. Each is turned off for every agent; anything OpenCode adds later stays off because the scan
 * also denies every permission. Kept in sync with `opencode models`/agent config; a new tool here only tightens things.
 */
const opencodeDisabledTools = ["bash", "edit", "write", "read", "grep", "glob", "list", "patch", "webfetch", "task", "todowrite", "todoread", "skill", "question", "invalid"] as const;

/**
 * The isolated environment a scan's opencode calls run under. OpenCode has no "ignore my config" flag, and pointing
 * OPENCODE_CONFIG_DIR at an empty folder only *merges* over the user's global config (its MCP servers and plugins would
 * still load), so isolation instead comes from an empty XDG_CONFIG_HOME plus `--pure` on every call: the global config,
 * its plugins, AGENTS.md and instructions never load. The config content then denies every permission and turns off each
 * native tool for the default agent, so the CLI offers no tools; project config and Claude Code's CLAUDE.md and skills
 * are skipped, and free models are off so source never goes to a free tier. Logins under XDG_DATA_HOME still work and
 * provider settings in the user's opencode.json do not apply. `directory` is the call's private temp dir; the config
 * folder is a fresh empty child of it, so nothing OpenHack writes there can be read as config. Verified live, v1.19.6.
 */
export function opencodeEnvironment(directory: string): NodeJS.ProcessEnv {
  const configDir = join(directory, "config");
  mkdirSync(configDir, {recursive: true, mode: 0o700});
  const tools = Object.fromEntries(opencodeDisabledTools.map(tool => [tool, false]));
  return {...subscriptionEnvironment(), XDG_CONFIG_HOME: configDir, OPENCODE_DISABLE_FREE_MODELS: "1",
    OPENCODE_CONFIG_CONTENT: JSON.stringify({permission: {"*": "deny"}, agent: {build: {tools}, plan: {tools}}}),
    OPENCODE_DISABLE_PROJECT_CONFIG: "1", OPENCODE_DISABLE_CLAUDE_CODE: "1", OPENCODE_DISABLE_CLAUDE_CODE_PROMPT: "1", OPENCODE_DISABLE_CLAUDE_CODE_SKILLS: "1"};
}

/**
 * The CLIs usually live in a package manager's folder. A dashboard started
 * outside a login shell (a launcher, a service, a stripped environment) often
 * lacks those on PATH, so they follow whatever PATH already lists.
 */
export function withInstallDirectories(path: string | undefined, source: NodeJS.ProcessEnv = process.env): string {
  const home = source.HOME ?? source.USERPROFILE;
  const candidates = process.platform === "win32"
    ? [source.APPDATA && join(source.APPDATA, "npm"), home && join(home, ".bun", "bin"), home && join(home, ".local", "bin")]
    : ["/opt/homebrew/bin", "/usr/local/bin", ...(home ? [".local/bin", ".bun/bin", ".npm-global/bin", ".volta/bin", "bin"].map(dir => join(home, dir)) : [])];
  const listed = (path ?? "").split(delimiter).filter(Boolean);
  const extra = candidates.filter((dir): dir is string => !!dir && !listed.includes(dir));
  return [...listed, ...extra].join(delimiter);
}

/** No shell; bounded output and deadline; cancellation terminates and reaps the entire child group. */
export const runCli: CliRunner = request => new Promise((resolve, reject) => {
  request.signal.throwIfAborted();
  const child = spawn(request.command, request.args, {
    cwd: request.cwd, env: request.env, shell: false, detached: process.platform !== "win32", stdio: ["pipe", "pipe", "pipe"], windowsHide: true,
  });
  let stdout = "", stderr = "", lineBuffer = "", bytes = 0, failure: Error | undefined;
  let escalation: ReturnType<typeof setTimeout> | undefined;
  const killGroup = (signal: NodeJS.Signals) => {
    try { if (process.platform !== "win32" && child.pid) process.kill(-child.pid, signal); else child.kill(signal); } catch { /* Child may already have exited. */ }
  };
  const stop = (error: Error) => {
    if (failure) return;
    failure = error; killGroup("SIGTERM");
    escalation = setTimeout(() => killGroup("SIGKILL"), 1000);
  };
  const aborted = () => stop(new Error("Subscription CLI request cancelled."));
  request.signal.addEventListener("abort", aborted, {once: true});
  if (request.signal.aborted) aborted();
  const deadline = setTimeout(() => stop(new Error("Subscription CLI request timed out.")), request.timeoutMs ?? 300_000);
  const cleanup = () => { clearTimeout(deadline); clearTimeout(escalation); request.signal.removeEventListener("abort", aborted); };
  const receive = (chunk: string, channel: "stdout" | "stderr") => {
    bytes += Buffer.byteLength(chunk);
    if (bytes > 8 * 1024 * 1024) { stop(new Error("Subscription CLI output exceeded its limit.")); return; }
    const text = chunk;
    if (channel === "stderr") { stderr += text; return; }
    stdout += text; lineBuffer += text;
    for (;;) {
      const end = lineBuffer.indexOf("\n"); if (end < 0) break;
      const line = lineBuffer.slice(0, end); lineBuffer = lineBuffer.slice(end + 1);
      try { request.onStdoutLine?.(line); }
      catch (error) { stop(error instanceof Error ? error : new Error("Subscription CLI emitted an invalid event.")); }
    }
  };
  child.stdout.setEncoding("utf8");
  child.stderr.setEncoding("utf8");
  child.stdout.on("data", chunk => receive(chunk, "stdout"));
  child.stderr.on("data", chunk => receive(chunk, "stderr"));
  child.on("error", () => { failure ??= new Error(`${request.command} could not start. Install the official CLI and make it available on PATH.`); });
  child.stdin.on("error", () => { /* EPIPE is reported through the child exit result. */ });
  child.on("close", code => {
    if (lineBuffer.trim()) {
      try { request.onStdoutLine?.(lineBuffer); } catch (error) { failure ??= error instanceof Error ? error : new Error("Invalid CLI output."); }
    }
    // The leader can exit while a detached descendant has closed its inherited pipes.
    // This also covers an intercepted final event without a trailing newline.
    if (failure) killGroup("SIGKILL");
    cleanup();
    if (failure) reject(failure); else resolve({stdout, stderr, exitCode: code ?? 1});
  });
  child.stdin.end(request.input ?? "");
});
