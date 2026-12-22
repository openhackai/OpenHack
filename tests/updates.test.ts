import { afterEach, expect, test } from "bun:test";
import { createHash, generateKeyPairSync, sign } from "node:crypto";
import { chmod, mkdir, mkdtemp, readFile, readdir, realpath, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { RELEASE_KEYS, Updater, newer, releaseTarget, signedByOpenHack, signedMessage } from "../src/core/updates";
import { startDashboard, type DashboardWorkspace } from "../src/server";

const roots: string[] = [];
const servers: Bun.Server<void>[] = [];
afterEach(async () => {
  for (const server of servers.splice(0)) server.stop(true);
  await Promise.all(roots.splice(0).map(root => rm(root, { recursive: true, force: true })));
});

// A key made for these tests stands in for OpenHack's release key.
const testKey = generateKeyPairSync("ed25519");
const keys = [testKey.publicKey.export({ type: "spki", format: "der" }).toString("base64")];

/** A release archive whose "executable" is a script that prints its version, and a fake GitHub that serves it. */
async function release(version: string, options: { prints?: string; checksum?: string; signature?: "none" | "stranger" | "endless" } = {}) {
  const root = await realpath(await mkdtemp(join(tmpdir(), "openhack-update-")));
  roots.push(root);
  const name = `openhack-${version}-test-x64`;
  await mkdir(join(root, "build", name), { recursive: true });
  await writeFile(join(root, "build", name, "openhack"), `#!/bin/sh\necho ${options.prints ?? version}\n`);
  for (const notice of ["LICENSE", "THIRD_PARTY_NOTICES.md", "BUN-LICENSE.md", "FONT-LICENSE.txt", "DEPENDENCY-LICENSES.txt"]) await writeFile(join(root, "build", name, notice), `${notice} for ${version}\n`);
  const packed = Bun.spawnSync(["tar", "-czf", join(root, "archive.tar.gz"), "-C", join(root, "build"), name]);
  expect(packed.exitCode).toBe(0);
  const archive = await readFile(join(root, "archive.tar.gz"));
  const sha = options.checksum ?? createHash("sha256").update(archive).digest("hex");
  const requests: string[] = [];
  let served = 0;
  const fake = (async (input: RequestInfo | URL) => {
    const url = String(input);
    requests.push(url);
    if (url === "https://api.github.com/repos/openhackai/OpenHack/releases/latest") return Response.json({ tag_name: `v${version}` });
    if (url.endsWith(`/v${version}/${name}.tar.gz`)) return new Response(archive, { headers: { "content-length": String(archive.byteLength) } });
    if (url.endsWith(`/v${version}/${name}.tar.gz.sha256`)) return new Response(`${sha}  ${name}.tar.gz\n`);
    if (url.endsWith(`/v${version}/${name}.tar.gz.sig`) && options.signature === "endless") {
      // A file that never ends, with no length announced: it must be dropped after a few bytes.
      return new Response(new ReadableStream<Uint8Array>({ pull(controller) { served += 65536; controller.enqueue(new Uint8Array(65536).fill(65)); } }));
    }
    if (url.endsWith(`/v${version}/${name}.tar.gz.sig`) && options.signature !== "none") {
      const signer = options.signature === "stranger" ? generateKeyPairSync("ed25519").privateKey : testKey.privateKey;
      return new Response(`${sign(null, signedMessage(`${name}.tar.gz`, sha), signer).toString("base64")}\n`);
    }
    return new Response("not found", { status: 404 });
  }) as typeof fetch;
  const bin = join(root, "bin");
  await mkdir(bin);
  const execPath = join(bin, "openhack");
  await writeFile(execPath, "#!/bin/sh\necho old\n");
  await chmod(execPath, 0o755);
  const home = join(root, "home");
  return { root, home, bin, execPath, fake, requests, served: () => served };
}

test("versions compare as numbers, and only stable releases count", () => {
  expect(newer("2.10.0", "2.9.9")).toBe(true);
  expect(newer("2.1.0", "2.1.0")).toBe(false);
  expect(newer("2.0.9", "2.1.0")).toBe(false);
  expect(newer("3.0.0-beta.1", "2.1.0")).toBe(false);
  expect(releaseTarget("darwin", "arm64")).toBe("darwin-arm64");
  expect(releaseTarget("win32", "x64")).toBeUndefined();
});

test("an update is downloaded, checked, and swapped in for the running executable", async () => {
  const app = await release("9.9.9");
  let restarted = 0;
  const updater = new Updater({ home: app.home, version: "2.1.0", standalone: true, execPath: app.execPath, target: "test-x64", fetch: app.fake, keys, afterInstall: async () => { restarted++; } });
  const before = await updater.view();
  expect(before).toMatchObject({ current: "2.1.0", latest: "9.9.9", available: true, canInstall: true, state: "idle" });
  const after = await updater.install();
  expect(after.state).toBe("restarting");
  expect(restarted).toBe(1);
  expect(await readFile(app.execPath, "utf8")).toContain("echo 9.9.9");
  expect(await readFile(join(app.bin, "openhack-licenses", "LICENSE"), "utf8")).toBe("LICENSE for 9.9.9\n");
  // Nothing staged is left beside the executable.
  expect((await readdir(app.bin)).sort()).toEqual(["openhack", "openhack-licenses"]);
});

test("a download that does not match its checksum changes nothing", async () => {
  const app = await release("9.9.9", { checksum: "0".repeat(64) });
  const updater = new Updater({ home: app.home, version: "2.1.0", standalone: true, execPath: app.execPath, target: "test-x64", fetch: app.fake, keys });
  await expect(updater.install()).rejects.toThrow("did not match its published checksum");
  expect(await readFile(app.execPath, "utf8")).toContain("echo old");
  expect(await readdir(app.bin)).toEqual(["openhack"]);
  expect((await updater.view()).state).toBe("failed");
});

test("a release OpenHack did not sign is not installed, even when its checksum matches", async () => {
  // Someone able to publish a release can publish a matching checksum beside it, but cannot sign it.
  for (const signature of ["none", "stranger"] as const) {
    const app = await release("9.9.9", { signature });
    const updater = new Updater({ home: app.home, version: "2.1.0", standalone: true, execPath: app.execPath, target: "test-x64", fetch: app.fake, keys });
    await expect(updater.install()).rejects.toThrow(signature === "none" ? "has no OpenHack signature" : "is not signed by OpenHack");
    expect(await readFile(app.execPath, "utf8")).toContain("echo old");
    expect(await readdir(app.bin)).toEqual(["openhack"]);
  }
  // A signature is for one archive: it does not carry over to another name or another file.
  const digest = "a".repeat(64);
  const signature = sign(null, signedMessage("openhack-9.9.9-test-x64.tar.gz", digest), testKey.privateKey).toString("base64");
  expect(signedByOpenHack("openhack-9.9.9-test-x64.tar.gz", digest, signature, keys)).toBe(true);
  expect(signedByOpenHack("openhack-9.9.8-test-x64.tar.gz", digest, signature, keys)).toBe(false);
  expect(signedByOpenHack("openhack-9.9.9-test-x64.tar.gz", "b".repeat(64), signature, keys)).toBe(false);
  expect(signedByOpenHack("openhack-9.9.9-test-x64.tar.gz", digest, signature)).toBe(false);
  expect(signedByOpenHack("openhack-9.9.9-test-x64.tar.gz", digest, "not a signature", keys)).toBe(false);
  expect(RELEASE_KEYS.length).toBeGreaterThan(0);
});

test("an oversized signature file is dropped instead of being read into memory", async () => {
  const app = await release("9.9.9", { signature: "endless" });
  const updater = new Updater({ home: app.home, version: "2.1.0", standalone: true, execPath: app.execPath, target: "test-x64", fetch: app.fake, keys });
  await expect(updater.install()).rejects.toThrow("A release file is larger than expected.");
  expect(app.served()).toBeLessThan(1024 * 1024);
  expect(await readFile(app.execPath, "utf8")).toContain("echo old");
});

test("a download that reports another version is not installed", async () => {
  const app = await release("9.9.9", { prints: "1.0.0" });
  const updater = new Updater({ home: app.home, version: "2.1.0", standalone: true, execPath: app.execPath, target: "test-x64", fetch: app.fake, keys });
  await expect(updater.install()).rejects.toThrow("did not start on this system");
  expect(await readFile(app.execPath, "utf8")).toContain("echo old");
});

test("the newest version is not installed again, and a source checkout is never replaced", async () => {
  const app = await release("2.1.0");
  const current = new Updater({ home: app.home, version: "2.1.0", standalone: true, execPath: app.execPath, target: "test-x64", fetch: app.fake, keys });
  expect((await current.view()).available).toBe(false);
  await expect(current.install()).rejects.toThrow("already up to date");
  const source = new Updater({ home: app.home, version: "2.0.0", standalone: false, execPath: app.execPath, target: "test-x64", fetch: app.fake, keys });
  expect(await source.view()).toMatchObject({ available: true, canInstall: false, reason: "This copy runs from source. Update it with git." });
  await expect(source.install()).rejects.toThrow("curl -fsSL https://install.openhack.com | sh");
  expect(await readFile(app.execPath, "utf8")).toContain("echo old");
});

test("with automatic checks off nothing is asked until the person asks, and one answer is reused", async () => {
  const app = await release("9.9.9");
  const off = new Updater({ home: app.home, version: "2.1.0", standalone: true, execPath: app.execPath, target: "test-x64", fetch: app.fake, keys, automatic: async () => false });
  expect(await off.view()).toMatchObject({ available: false, automatic: false });
  expect(app.requests).toEqual([]);
  expect((await off.view({ check: true })).latest).toBe("9.9.9");
  expect(app.requests).toHaveLength(1);
  // A second copy reads the saved answer instead of asking again.
  const next = new Updater({ home: app.home, version: "2.1.0", standalone: true, execPath: app.execPath, target: "test-x64", fetch: app.fake, keys });
  expect((await next.view()).latest).toBe("9.9.9");
  expect(app.requests).toHaveLength(1);
});

test("a failed check says so and keeps the last known version", async () => {
  const app = await release("9.9.9");
  let down = false;
  const flaky = (async (input: RequestInfo | URL) => { if (down) throw new Error("fetch failed"); return app.fake(input); }) as typeof fetch;
  const updater = new Updater({ home: app.home, version: "2.1.0", standalone: true, execPath: app.execPath, target: "test-x64", fetch: flaky, keys });
  expect((await updater.view()).latest).toBe("9.9.9");
  down = true;
  const view = await updater.view({ check: true });
  expect(view).toMatchObject({ latest: "9.9.9", available: true, error: "Could not check for updates. Check your connection and try again." });
});

test("the dashboard reports, checks and starts an update, and refuses while work is running", async () => {
  const calls: string[] = [];
  const view = { current: "2.1.0", latest: "9.9.9", available: true, canInstall: true, command: "curl", automatic: true, state: "idle" as const };
  const updater = { busy: false, view: async (options?: { check?: boolean }) => { calls.push(options?.check ? "check" : "view"); return view; }, install: async () => { calls.push("install"); return view; } };
  let active = 1;
  const server = startDashboard({ workspace: {} as DashboardWorkspace, port: 0, updater, lifecycle: { home: "/fixture", instanceId: "i", token: "t", activeScans: () => active, shutdown: async () => {} } });
  servers.push(server);
  const url = `http://127.0.0.1:${server.port}/api/update`;
  const headers = { "Content-Type": "application/json", "X-OpenHack-Client": "dashboard" };
  expect(await fetch(url).then(response => response.json())).toEqual({ update: view });
  expect((await fetch(`${url}/check`, { method: "POST", headers, body: "{}" })).status).toBe(200);
  const refused = await fetch(`${url}/install`, { method: "POST", headers, body: "{}" });
  expect(refused.status).toBe(409);
  expect(await refused.json()).toEqual({ error: "A scan or pentest is running. Update when it finishes." });
  expect(calls).not.toContain("install");
  active = 0;
  expect((await fetch(`${url}/install`, { method: "POST", headers, body: "{}" })).status).toBe(202);
  expect(calls).toContain("install");
  // Like every other change, it is refused without the dashboard's own header.
  expect((await fetch(`${url}/install`, { method: "POST", headers: { "Content-Type": "application/json" }, body: "{}" })).status).toBe(403);
  const bare = startDashboard({ workspace: {} as DashboardWorkspace, port: 0 });
  servers.push(bare);
  expect((await fetch(`http://127.0.0.1:${bare.port}/api/update`)).status).toBe(404);
});

test("nothing new starts in the dashboard while an update is installing", async () => {
  const view = { current: "2.1.0", latest: "9.9.9", available: true, canInstall: true, command: "curl", automatic: true, state: "downloading" as const };
  const updater = { busy: true, view: async () => view, install: async () => view };
  let started = 0;
  const workspace = { startScan: async () => { started++; return {}; } } as unknown as DashboardWorkspace;
  const server = startDashboard({ workspace, port: 0, updater });
  servers.push(server);
  const base = `http://127.0.0.1:${server.port}/api`;
  const headers = { "Content-Type": "application/json", "X-OpenHack-Client": "dashboard" };
  // The restart that ends an update would stop a scan started now, so it is refused until then.
  const refused = await fetch(`${base}/scans`, { method: "POST", headers, body: JSON.stringify({ path: "/fixture" }) });
  expect(refused.status).toBe(409);
  expect(await refused.json()).toEqual({ error: "OpenHack is updating. Try again when it has restarted." });
  expect(started).toBe(0);
  // Reading, and following the update itself, still work.
  expect((await fetch(`${base}/update`)).status).toBe(200);
  expect((await fetch(`${base}/health`)).status).not.toBe(409);
  updater.busy = false;
  expect((await fetch(`${base}/scans`, { method: "POST", headers, body: JSON.stringify({ path: "/fixture" }) })).status).not.toBe(409);
});


test("a mirror serves the archive, checksum and signature from the same base", async () => {
  const app = await release("9.9.9");
  const saved = process.env.OPENHACK_DOWNLOAD_URL;
  try {
    process.env.OPENHACK_DOWNLOAD_URL = "https://mirror.example/openhack/releases/";
    const updater = new Updater({ home: app.home, version: "2.1.0", standalone: true, execPath: app.execPath, target: "test-x64", fetch: app.fake, keys });
    await updater.install();
    const releaseRequests = app.requests.filter(url => url.includes("/v9.9.9/"));
    expect(releaseRequests).toEqual([
      "https://mirror.example/openhack/releases/v9.9.9/openhack-9.9.9-test-x64.tar.gz",
      "https://mirror.example/openhack/releases/v9.9.9/openhack-9.9.9-test-x64.tar.gz.sha256",
      "https://mirror.example/openhack/releases/v9.9.9/openhack-9.9.9-test-x64.tar.gz.sig",
    ]);
  } finally {
    if (saved === undefined) delete process.env.OPENHACK_DOWNLOAD_URL; else process.env.OPENHACK_DOWNLOAD_URL = saved;
  }
});

test("a mirror can replace the release feed, and an insecure one is refused", async () => {
  const saved = { latest: process.env.OPENHACK_LATEST_URL, download: process.env.OPENHACK_DOWNLOAD_URL };
  try {
    process.env.OPENHACK_LATEST_URL = "http://127.0.0.1:9000/releases/latest";
    process.env.OPENHACK_DOWNLOAD_URL = "https://mirror.example/openhack/releases/";
    const requested: string[] = [];
    const updater = new Updater({ home: join(tmpdir(), `oh-feed-${Date.now()}`), version: "2.1.0", standalone: true, target: "test-x64",
      fetch: (async (input: RequestInfo | URL) => { requested.push(String(input)); return Response.json({ tag_name: "v2.1.0" }); }) as typeof fetch });
    await updater.view();
    expect(requested[0]).toBe("http://127.0.0.1:9000/releases/latest");

    process.env.OPENHACK_LATEST_URL = "http://mirror.example/releases/latest";
    const refused = new Updater({ home: join(tmpdir(), `oh-feed-${Date.now()}-b`), version: "2.1.0", standalone: true, target: "test-x64",
      fetch: (async () => { throw new Error("must not be called"); }) as unknown as typeof fetch });
    const view = await refused.view();
    expect(view.available).toBe(false);
  } finally {
    if (saved.latest === undefined) delete process.env.OPENHACK_LATEST_URL; else process.env.OPENHACK_LATEST_URL = saved.latest;
    if (saved.download === undefined) delete process.env.OPENHACK_DOWNLOAD_URL; else process.env.OPENHACK_DOWNLOAD_URL = saved.download;
  }
});
