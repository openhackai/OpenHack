import { afterEach, expect, spyOn, test } from "bun:test";
import { mkdtemp, readFile, readdir, realpath, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { processLock } from "../src/core/files";
import * as telemetry from "../src/core/telemetry";
import { LocalWorkspace } from "../src/core/workspace";

const roots: string[] = [];
afterEach(async () => { await Promise.all(roots.splice(0).map(root => rm(root, { recursive: true, force: true }))); });
async function fixture(status = 200) {
  const home = await realpath(await mkdtemp(join(tmpdir(), "openhack-telemetry-")));
  roots.push(home);
  const sent: { url: string; init?: RequestInit }[] = [];
  const fake = (async (input: RequestInfo | URL, init?: RequestInit) => {
    sent.push({ url: String(input), init });
    if (!status) throw new Error("offline");
    return new Response("{}", { status });
  }) as typeof fetch;
  const base = { home, standalone: true, setting: true, env: {}, fetch: fake };
  return { home, sent, base, path: join(home, "telemetry.json") };
}

test("no request or local state without explicit opt-in, even with an enabling environment variable", async () => {
  const app = await fixture();
  await telemetry.retireInstallId(app.home);
  expect(await telemetry.reportInstall({ ...app.base, setting: undefined })).toBe("skipped");
  expect(await telemetry.reportInstall({ ...app.base, setting: undefined, env: { OPENHACK_TELEMETRY: "1" } })).toBe("skipped");
  expect(await telemetry.reportInstall({ ...app.base, setting: false })).toBe("skipped");
  expect(app.sent).toEqual([]);
  expect(await readdir(app.home)).toEqual([]);
});

test("source builds, CI and privacy overrides take precedence over opt-in", async () => {
  const app = await fixture();
  expect(await telemetry.reportInstall({ ...app.base, standalone: undefined })).toBe("skipped");
  for (const env of [{ OPENHACK_TELEMETRY: "0" }, { OPENHACK_TELEMETRY: "off" }, { DO_NOT_TRACK: "1" }, { CI: "true" }]) {
    expect(await telemetry.reportInstall({ ...app.base, env })).toBe("skipped");
  }
  expect(app.sent).toEqual([]);
  expect(await readdir(app.home)).toEqual([]);
});

test("only saving an explicit opt-in requests a count, never loading or saving other preferences", async () => {
  const { home } = await fixture();
  const report = spyOn(telemetry, "reportInstall").mockResolvedValue("skipped");
  try {
    const workspace = new LocalWorkspace({ home });
    expect((await workspace.getSettings()).telemetry).toBe(false);
    await workspace.updateSettings({ telemetry: false });
    expect(report).not.toHaveBeenCalled();
    await workspace.updateSettings({ telemetry: true });
    expect(report).toHaveBeenCalledWith({ home, setting: true });
    const reopened = new LocalWorkspace({ home });
    expect((await reopened.getSettings()).telemetry).toBe(true);
    await reopened.updateSettings({ updateCheck: false });
    await reopened.updateSettings({ telemetry: true });
    await reopened.updateSettings({ telemetry: false });
    expect(report).toHaveBeenCalledTimes(1);
  } finally { report.mockRestore(); }
});

test("one explicit opt-in sends only the install event and stores only a boolean", async () => {
  const app = await fixture();
  const printed: unknown[][] = [];
  const spies = (["error", "log", "warn", "info"] as const).map(name => spyOn(console, name).mockImplementation((...values: unknown[]) => { printed.push(values); }));
  try {
    expect(await telemetry.reportInstall(app.base)).toBe("sent");
    expect(await telemetry.reportInstall({ ...app.base, setting: false })).toBe("skipped");
    expect(await telemetry.reportInstall(app.base)).toBe("skipped");
  } finally { for (const spy of spies) spy.mockRestore(); }
  expect(printed).toEqual([]);
  expect(app.sent).toHaveLength(1);
  const [request] = app.sent;
  expect(request!.url).toBe("https://telemetry.openhack.com/v1/event");
  expect(request!.init).toMatchObject({
    method: "POST", credentials: "omit", redirect: "error", body: '{"event":"installed"}',
  });
  expect(request!.init!.headers).toEqual({ "Content-Type": "application/json", "User-Agent": "OpenHack" });
  expect(JSON.parse(await readFile(app.path, "utf8"))).toEqual({ attempted: true });
});

test("concurrent opt-ins share one attempt", async () => {
  const app = await fixture();
  const results = await Promise.all(Array.from({ length: 6 }, () => telemetry.reportInstall(app.base)));
  expect(results.filter(result => result === "sent")).toHaveLength(1);
  expect(app.sent).toHaveLength(1);
});

test("rejection, outages and uncertain delivery never trigger retries or a fallback with an ID", async () => {
  for (const status of [400, 503, 0]) {
    const app = await fixture(status);
    expect(await telemetry.reportInstall(app.base)).toBe("failed");
    expect(await telemetry.reportInstall(app.base)).toBe("skipped");
    expect(app.sent.map(request => request.init?.body)).toEqual(['{"event":"installed"}']);
  }
});

test("upgrades retire known IDs locally even when disabled and never recount that installation", async () => {
  for (const fields of [{ first: "installed", reported: "2.1.1" }, { first: "updated" }]) {
    const app = await fixture();
    const legacy = { ...fields, id: crypto.randomUUID(), noticeAt: new Date().toISOString() };
    await writeFile(app.path, JSON.stringify(legacy));
    const release = await processLock(join(app.home, "telemetry.lock"));
    try {
      await telemetry.retireInstallId(app.home);
      expect(JSON.parse(await readFile(app.path, "utf8"))).toEqual(legacy);
    } finally { await release(); }
    await telemetry.retireInstallId(app.home);
    await telemetry.retireInstallId(app.home);
    expect(JSON.parse(await readFile(app.path, "utf8"))).toEqual({ attempted: true });
    expect(await telemetry.reportInstall(app.base)).toBe("skipped");
    expect(app.sent).toEqual([]);
  }
});

test("unknown or unreadable state is left intact and prevents reporting", async () => {
  const app = await fixture();
  for (const contents of ["{", '{"unknown":true}', "x".repeat(4097)]) {
    await writeFile(app.path, contents);
    await telemetry.retireInstallId(app.home);
    expect(await telemetry.reportInstall(app.base)).toBe("skipped");
    expect(await readFile(app.path, "utf8")).toBe(contents);
  }
  expect(app.sent).toEqual([]);
});
