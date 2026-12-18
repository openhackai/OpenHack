import { lstat } from "node:fs/promises";
import { join } from "node:path";
import { z } from "zod";
import { atomicJson, isMissing, privateDirectory, processLock, readRegular } from "./files";
import { standalone as builtStandalone } from "../server/embedded";
import { version as builtVersion } from "../../package.json";

/**
 * The only telemetry OpenHack has: one event when it is installed and one each time it is updated.
 * An event carries the version, the operating system, the processor type and a random ID made for
 * this install. Nothing about projects, targets, findings, providers or usage is ever sent.
 */
/** OpenHack's own collector. It stores the event and nothing about the request: no address, no location. */
const EVENT_URL = "https://telemetry.openhack.com/v1/event";

export const TELEMETRY_NOTICE = `OpenHack sends one anonymous event when it is installed and one when it is updated:
the version, operating system and processor type, with a random ID. Nothing about your
code, targets or findings is sent. Turn it off: openhack config set telemetry off`;

const stateSchema = z.object({
  id: z.string().uuid(),
  /** When the notice above was shown. Nothing is sent before then. */
  noticeAt: z.string(),
  /** Whether the first event is an install or an update from a version that had no telemetry. */
  first: z.enum(["installed", "updated"]),
  /** The version last reported. */
  reported: z.string().max(40).optional(),
}).strict();
type State = z.infer<typeof stateSchema>;

export interface TelemetryOptions {
  home: string;
  /** The person's setting; unset means on. */
  setting?: boolean;
  version?: string;
  standalone?: boolean;
  env?: NodeJS.ProcessEnv;
  fetch?: typeof fetch;
  print?: (text: string) => void;
}

/** Off for source checkouts and tests, in CI, and wherever the person or their environment says no. */
export function telemetryAllowed(options: Pick<TelemetryOptions, "setting" | "standalone" | "env">): boolean {
  const env = options.env ?? process.env;
  if (!(options.standalone ?? builtStandalone)) return false;
  if (options.setting === false) return false;
  if (/^(0|false|off|no)$/i.test(env.OPENHACK_TELEMETRY ?? "")) return false;
  if (env.DO_NOT_TRACK && env.DO_NOT_TRACK !== "0") return false;
  if (env.CI) return false;
  return true;
}

const statePath = (home: string) => join(home, "telemetry.json");
async function readState(home: string): Promise<State | undefined> {
  try {
    const parsed = stateSchema.safeParse(JSON.parse(await readRegular(statePath(home), 4096)));
    return parsed.success ? parsed.data : undefined;
  } catch { return undefined; }
}

/** One process at a time makes the ID or sends; another that starts at the same moment leaves it to the first. */
async function alone<T>(home: string, otherwise: T, work: () => Promise<T>): Promise<T> {
  const release = await privateDirectory(home).then(() => processLock(join(home, "telemetry.lock"))).catch(() => undefined);
  if (!release) return otherwise;
  try { return await work(); }
  finally { await release().catch(() => {}); }
}

/** Shows the notice the first time, and makes this install's random ID. Returns true when it printed. */
export async function announceTelemetry(options: TelemetryOptions): Promise<boolean> {
  if (!telemetryAllowed(options)) return false;
  try {
    if (await readState(options.home)) return false;
    return await alone(options.home, false, async () => {
      if (await readState(options.home)) return false;
      // A data folder that already has settings belonged to a version from before this notice.
      const existing = await lstat(join(options.home, "settings.json")).then(() => true, error => { if (isMissing(error)) return false; throw error; });
      (options.print ?? console.error)(TELEMETRY_NOTICE);
      await atomicJson(statePath(options.home), { id: crypto.randomUUID(), noticeAt: new Date().toISOString(), first: existing ? "updated" : "installed" } satisfies State);
      return true;
    });
  } catch { return false; }
}

/**
 * Sends the install or update event if this version has not been reported yet. Never throws and
 * never waits long: a failure is tried again the next time OpenHack starts.
 */
export async function reportVersion(options: TelemetryOptions): Promise<"sent" | "skipped" | "failed"> {
  if (!telemetryAllowed(options)) return "skipped";
  const env = options.env ?? process.env;
  const version = options.version ?? builtVersion;
  try {
    const waiting = await readState(options.home);
    if (!waiting || waiting.reported === version) return "skipped";
    return await alone(options.home, "skipped", async () => {
      // Read again inside the lock: a copy that started at the same moment may have sent it already.
      const state = await readState(options.home);
      if (!state || state.reported === version) return "skipped";
      const body = {
        event: state.reported ? "updated" : state.first,
        id: state.id,
        version,
        ...(state.reported ? { previous_version: state.reported } : {}),
        os: process.platform,
        arch: process.arch,
      };
      if (env.OPENHACK_TELEMETRY_DEBUG === "1") console.error(`telemetry: ${JSON.stringify(body)}`);
      const response = await (options.fetch ?? fetch)(EVENT_URL, {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body), signal: AbortSignal.timeout(5000),
      });
      await response.body?.cancel();
      if (env.OPENHACK_TELEMETRY_DEBUG === "1") console.error(`telemetry: status ${response.status}`);
      if (!response.ok) return "failed";
      await atomicJson(statePath(options.home), { ...state, reported: version } satisfies State);
      return "sent";
    });
  } catch { return "failed"; }
}
