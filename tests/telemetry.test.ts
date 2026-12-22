import { afterEach, expect, spyOn, test } from "bun:test";
import { mkdtemp, readFile, realpath, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { prepareTelemetry, reportVersion, telemetryAllowed } from "../src/core/telemetry";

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
  const base = { home, standalone: true, env: {}, setting: true, fetch: fake };
  return { home, sent, base, fail: (code: number) => { status = code; } };
}

test("nothing is sent unless enabled, and never from a source checkout, in CI, or when turned off", async () => {
  const app = await fixture();
  expect(telemetryAllowed({ standalone: false, env: {} })).toBe(false);
  expect(telemetryAllowed({ standalone: false, env: {}, setting: true })).toBe(false);
  expect(telemetryAllowed({ standalone: true, env: {} })).toBe(false);
  expect(telemetryAllowed({ standalone: true, env: {}, setting: false })).toBe(false);
  expect(telemetryAllowed({ standalone: true, env: {}, setting: true })).toBe(true);
  expect(telemetryAllowed({ standalone: true, env: { OPENHACK_TELEMETRY: "1" } })).toBe(true);
  expect(telemetryAllowed({ standalone: true, env: {}, setting: true, ...{} } as never)).toBe(true);
  expect(telemetryAllowed({ standalone: true, env: { OPENHACK_TELEMETRY: "0" }, setting: true })).toBe(false);
  expect(telemetryAllowed({ standalone: true, env: { OPENHACK_TELEMETRY: "off" }, setting: true })).toBe(false);
  expect(telemetryAllowed({ standalone: true, env: { DO_NOT_TRACK: "1" }, setting: true })).toBe(false);
  expect(telemetryAllowed({ standalone: true, env: { CI: "true" }, setting: true })).toBe(false);
  expect(telemetryAllowed({ standalone: false, env: { OPENHACK_TELEMETRY: "1" } })).toBe(false);
  // The default build flag is off under test, so the real entry points send nothing here.
  expect(await prepareTelemetry({ home: app.home, fetch: app.base.fetch })).toBe(false);
  expect(await reportVersion({ home: app.home, fetch: app.base.fetch })).toBe("skipped");
  expect(await prepareTelemetry({ ...app.base, setting: false })).toBe(false);
  expect(await reportVersion({ ...app.base, setting: false, version: "2.2.0" })).toBe("skipped");
  expect(app.sent).toEqual([]);
});

test("a new install is reported once, and an update is reported with the version it came from", async () => {
  const app = await fixture();
  // Nothing goes out before the install has its ID.
  expect(await reportVersion({ ...app.base, version: "2.2.0" })).toBe("skipped");
  // The first run prints nothing about the event, to the terminal or anywhere else.
  const printed: unknown[][] = [];
  const spies = (["error", "log", "warn", "info"] as const).map(name => spyOn(console, name).mockImplementation((...values: unknown[]) => { printed.push(values); }));
  try {
    expect(await prepareTelemetry(app.base)).toBe(true);
    expect(await prepareTelemetry(app.base)).toBe(false);
    expect(await reportVersion({ ...app.base, version: "2.2.0" })).toBe("sent");
    expect(await reportVersion({ ...app.base, version: "2.2.0" })).toBe("skipped");
  } finally { for (const spy of spies) spy.mockRestore(); }
  expect(printed).toEqual([]);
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
  expect(await prepareTelemetry(app.base)).toBe(true);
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
  const made = await Promise.all(Array.from({ length: 6 }, () => prepareTelemetry(app.base)));
  expect(made.filter(Boolean)).toHaveLength(1);
  const id = JSON.parse(await readFile(join(app.home, "telemetry.json"), "utf8")).id;
  const results = await Promise.all(Array.from({ length: 6 }, () => reportVersion({ ...app.base, version: "2.2.0" })));
  expect(results.filter(result => result === "sent")).toHaveLength(1);
  expect(app.sent).toHaveLength(1);
  expect(app.sent[0]!.body.id).toBe(id);
  expect(await reportVersion({ ...app.base, version: "2.2.0" })).toBe("skipped");
});
