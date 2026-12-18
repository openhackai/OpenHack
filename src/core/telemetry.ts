import { writeFile } from "node:fs/promises";
import { join } from "node:path";
import { z } from "zod";
import { atomicJson, privateDirectory, processLock, readRegular, regularDirectory } from "./files";
import { standalone as builtStandalone } from "../server/embedded";

const EVENT_URL = "https://telemetry.openhack.com/v1/event";
const statePath = (home: string) => join(home, "telemetry.json");
const attempted = { attempted: true };

const legacyState = z.object({
  id: z.string().uuid(),
  noticeAt: z.string(),
  first: z.enum(["installed", "updated"]),
  reported: z.string().max(40).optional(),
}).strict();

async function hasLegacyId(path: string): Promise<boolean> {
  return legacyState.safeParse(JSON.parse(await readRegular(path, 4096))).success;
}

/** Retire the old ID even for people who opt out. Never count an upgrade as a new install. */
export async function retireInstallId(home: string): Promise<void> {
  try {
    await regularDirectory(home);
    const path = statePath(home);
    if (!await hasLegacyId(path)) return;
    // Older releases also take this lock. Leave unknown files alone.
    const release = await processLock(join(home, "telemetry.lock"));
    try {
      if (await hasLegacyId(path)) await atomicJson(path, attempted);
    } finally { await release(); }
  } catch { /* Missing, unreadable or busy state must never block startup. */ }
}

interface TelemetryOptions {
  home: string;
  /** The explicit choice in this settings change, never an inherited default. */
  setting?: boolean;
  standalone?: boolean;
  env?: NodeJS.ProcessEnv;
  fetch?: typeof fetch;
}

function telemetryAllowed(options: TelemetryOptions): boolean {
  const env = options.env ?? process.env;
  if (!(options.standalone ?? builtStandalone) || options.setting !== true) return false;
  if (/^(0|false|off|no)$/i.test(env.OPENHACK_TELEMETRY ?? "")) return false;
  if (env.DO_NOT_TRACK && env.DO_NOT_TRACK !== "0") return false;
  if (env.CI) return false;
  return true;
}

/** Only an explicit opt-in can trigger a request. Startup and updates never send one. */
export async function reportInstall(options: TelemetryOptions): Promise<"sent" | "skipped" | "failed"> {
  if (!telemetryAllowed(options)) return "skipped";
  const env = options.env ?? process.env;
  try {
    await privateDirectory(options.home);
    // Claim the one attempt before sending. Without an ID, retrying a lost response could double count.
    await writeFile(statePath(options.home), JSON.stringify(attempted) + "\n", { flag: "wx", mode: 0o600 });
  } catch { return "skipped"; }
  try {
    const body = JSON.stringify({ event: "installed" });
    if (env.OPENHACK_TELEMETRY_DEBUG === "1") console.error(`telemetry: ${body}`);
    const response = await (options.fetch ?? fetch)(EVENT_URL, {
      method: "POST", headers: { "Content-Type": "application/json", "User-Agent": "OpenHack" },
      credentials: "omit", redirect: "error", body, signal: AbortSignal.timeout(5000),
    });
    await response.body?.cancel();
    if (env.OPENHACK_TELEMETRY_DEBUG === "1") console.error(`telemetry: status ${response.status}`);
    return response.ok ? "sent" : "failed";
  } catch { return "failed"; }
}
