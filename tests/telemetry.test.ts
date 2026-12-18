import { afterEach, expect, test } from "bun:test";
import { mkdtemp, readFile, realpath, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { announceTelemetry, reportVersion, telemetryAllowed } from "../src/core/telemetry";

const roots: string[] = [];
afterEach(async () => { await Promise.all(roots.splice(0).map(root => rm(root, { recursive: true, force: true }))); });
async function fixture() {
  const home = await realpath(await mkdtemp(join(tmpdir(), "openhack-telemetry-")));
  roots.push(home);
  const sent: { url: string; body: Record<string, any> }[] = [];
  let status = 200;
  const fake = (async (input: RequestInfo | URL, init?: RequestInit) => {
    sent.push({ url: String(input), body: JSON.parse(String(init?.body)) });
    return new Response("{}", { status });
  }) as typeof fetch;
  const printed: string[] = [];
  const base = { home, standalone: true, env: {}, fetch: fake, print: (text: string) => { printed.push(text); } };
  return { home, sent, printed, base, fail: (code: number) => { status = code; } };
}

test("nothing is sent from a source checkout, in CI, or when it is turned off", async () => {
  const app = await fixture();
  expect(telemetryAllowed({ standalone: false, env: {} })).toBe(false);
  expect(telemetryAllowed({ standalone: true, env: {} })).toBe(true);
  expect(telemetryAllowed({ standalone: true, env: {}, setting: false })).toBe(false);
  expect(telemetryAllowed({ standalone: true, env: { OPENHACK_TELEMETRY: "0" } })).toBe(false);
  expect(telemetryAllowed({ standalone: true, env: { OPENHACK_TELEMETRY: "off" } })).toBe(false);
  expect(telemetryAllowed({ standalone: true, env: { DO_NOT_TRACK: "1" } })).toBe(false);
  expect(telemetryAllowed({ standalone: true, env: { CI: "true" } })).toBe(false);
  // The default build flag is off under test, so the real entry points send nothing here.
  expect(await announceTelemetry({ home: app.home, fetch: app.base.fetch, print: app.base.print })).toBe(false);
  expect(await reportVersion({ home: app.home, fetch: app.base.fetch })).toBe("skipped");
  expect(await announceTelemetry({ ...app.base, setting: false })).toBe(false);
  expect(await reportVersion({ ...app.base, setting: false, version: "2.2.0" })).toBe("skipped");
  expect(app.sent).toEqual([]);
  expect(app.printed).toEqual([]);
});

test("a new install is announced once, reported once, and an update is reported with the version it came from", async () => {
  const app = await fixture();
  // Nothing goes out before the notice has been shown.
  expect(await reportVersion({ ...app.base, version: "2.2.0" })).toBe("skipped");
  expect(await announceTelemetry(app.base)).toBe(true);
  expect(await announceTelemetry(app.base)).toBe(false);
  expect(app.printed).toHaveLength(1);
  expect(app.printed[0]).toContain("openhack config set telemetry off");
  expect(await reportVersion({ ...app.base, version: "2.2.0" })).toBe("sent");
  expect(await reportVersion({ ...app.base, version: "2.2.0" })).toBe("skipped");
  expect(await reportVersion({ ...app.base, version: "2.3.0" })).toBe("sent");
  expect(app.sent).toHaveLength(2);
  const [installed, updated] = app.sent;
  expect(installed!.url).toBe("https://telemetry.openhack.com/v1/event");
  // Exactly these facts and nothing else: no paths, names, providers or usage.
  expect(installed!.body).toEqual({ event: "installed", id: installed!.body.id, version: "2.2.0", os: process.platform, arch: process.arch });
  expect(installed!.body.id).toMatch(/^[0-9a-f-]{36}$/);
  expect(updated!.body).toEqual({ event: "updated", id: installed!.body.id, version: "2.3.0", previous_version: "2.2.0", os: process.platform, arch: process.arch });
  expect(JSON.stringify(app.sent)).not.toContain(app.home);
});

test("a data folder from an earlier version reports an update, and a failed send is tried again", async () => {
  const app = await fixture();
  await writeFile(join(app.home, "settings.json"), "{}\n");
  expect(await announceTelemetry(app.base)).toBe(true);
  app.fail(503);
  expect(await reportVersion({ ...app.base, version: "2.2.0" })).toBe("failed");
  expect(JSON.parse(await readFile(join(app.home, "telemetry.json"), "utf8")).reported).toBeUndefined();
  app.fail(200);
  expect(await reportVersion({ ...app.base, version: "2.2.0" })).toBe("sent");
  expect(app.sent.map(item => item.body.event)).toEqual(["updated", "updated"]);
  expect(app.sent[1]!.body.previous_version).toBeUndefined();
  // A send that throws never reaches the caller.
  const broken = (async () => { throw new Error("offline"); }) as unknown as typeof fetch;
  expect(await reportVersion({ ...app.base, fetch: broken, version: "2.3.0" })).toBe("failed");
});

test("copies that start at the same moment share one ID and send each event once", async () => {
  const app = await fixture();
  // A dashboard and a terminal scan can both start on a fresh install together.
  const announced = await Promise.all(Array.from({ length: 6 }, () => announceTelemetry(app.base)));
  expect(announced.filter(Boolean)).toHaveLength(1);
  expect(app.printed).toHaveLength(1);
  const id = JSON.parse(await readFile(join(app.home, "telemetry.json"), "utf8")).id;
  const results = await Promise.all(Array.from({ length: 6 }, () => reportVersion({ ...app.base, version: "2.2.0" })));
  expect(results.filter(result => result === "sent")).toHaveLength(1);
  expect(app.sent).toHaveLength(1);
  expect(app.sent[0]!.body.id).toBe(id);
  expect(await reportVersion({ ...app.base, version: "2.2.0" })).toBe("skipped");
});
