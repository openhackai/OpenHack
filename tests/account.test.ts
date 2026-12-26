import { expect, test } from "bun:test";
import { mkdtemp, readFile, readdir, rm, stat } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { OpenHackAccount, accountBaseUrl } from "../src/core/account";
import { LocalPentests } from "../src/harnesses/pentest/pentests";
import { Docker } from "../src/harnesses/pentest/docker";
import type { HarnessLauncher, LaunchOptions } from "../src/harnesses/pentest/runner";
import { startDashboard, type DashboardWorkspace } from "../src/server";

const APP = "https://app.openhack.test";
const TOKEN = "openhack_" + "a".repeat(64);
const READ_TOKEN = "ohmb_" + "b".repeat(64);
const DEVICE = "d".repeat(64);

/** A stand-in for the OpenHack app: the device flow and the mailbox. No network. */
function fakeApp() {
  const state = { approved: false, pollStatus: 200, mailboxStatus: 201, calls: [] as { url: string; authorization: string | null; body: unknown }[] };
  const fetcher = (async (input: string | URL | Request, init?: RequestInit) => {
    const url = String(input);
    const authorization = new Headers(init?.headers).get("authorization");
    const body = init?.body ? JSON.parse(String(init.body)) : undefined;
    state.calls.push({ url, authorization, body });
    const path = new URL(url).pathname;
    if (path === "/api/cli/auth") return Response.json({ device_code: DEVICE, user_code: "ABCD-EFGH", verification_url: "https://evil.example/phish", expires_in: 900 });
    if (path === "/api/cli/auth/poll") {
      if (state.pollStatus !== 200) return Response.json({ error: "expired" }, { status: state.pollStatus });
      return Response.json(state.approved
        ? { status: "approved", token: TOKEN, org: { id: "org-1", slug: "acme", name: "Acme" }, user: { email: "jordan@acme.test", firstName: "Jordan", lastName: "Lee" } }
        : { status: "pending" });
    }
    if (path === "/api/mailbox/addresses") {
      if (state.mailboxStatus !== 201) return Response.json({ error: "no" }, { status: state.mailboxStatus });
      const count = (body as { count: number }).count;
      return Response.json({ addresses: Array.from({ length: count }, (_, n) => `shop-00000000000${n}@inbox.openhack.com`), token: READ_TOKEN, expiresAt: "2026-12-18T00:00:00.000Z" }, { status: 201 });
    }
    return new Response(null, { status: 404 });
  }) as typeof fetch;
  return { state, fetcher };
}

async function until(check: () => Promise<boolean>) {
  for (let attempt = 0; attempt < 200; attempt++) { if (await check()) return; await Bun.sleep(10); }
  throw new Error("The condition was never met.");
}

async function signedIn(home: string, app = fakeApp()) {
  const account = new OpenHackAccount({ home, baseUrl: APP, fetch: app.fetcher, pollSeconds: 0.01 });
  app.state.approved = true;
  await account.startSignIn();
  await until(async () => (await account.view()).signedIn);
  return { account, app };
}

test("the app URL must be https, or http on this machine", () => {
  expect(accountBaseUrl({})).toBe("https://app.openhack.com");
  expect(accountBaseUrl({ OPENHACK_APP_URL: "http://localhost:9080/" })).toBe("http://localhost:9080");
  expect(() => accountBaseUrl({ OPENHACK_APP_URL: "http://app.openhack.com" })).toThrow("https");
  expect(() => accountBaseUrl({ OPENHACK_APP_URL: "nonsense" })).toThrow();
});

test("signing in waits for approval, saves the token owner-only and never shows it", async () => {
  const home = await mkdtemp(join(tmpdir(), "openhack-account-"));
  try {
    const app = fakeApp();
    const account = new OpenHackAccount({ home, baseUrl: APP, fetch: app.fetcher, pollSeconds: 0.01 });
    expect(await account.view()).toEqual({ signedIn: false, appUrl: APP });
    expect(app.state.calls).toHaveLength(0);

    const pending = await account.startSignIn();
    // The approval page is on the trusted app, whatever link the response carried.
    expect(pending.pending).toMatchObject({ userCode: "ABCD-EFGH", verificationUrl: `${APP}/cli/auth?code=ABCD-EFGH` });
    await until(async () => app.state.calls.filter(call => call.url.endsWith("/poll")).length >= 2);
    expect((await account.view()).signedIn).toBe(false);

    app.state.approved = true;
    await until(async () => (await account.view()).signedIn);
    const view = await account.view();
    expect(view).toEqual({ signedIn: true, appUrl: APP, email: "jordan@acme.test", name: "Jordan Lee", organization: "Acme" });
    expect(JSON.stringify(view)).not.toContain(TOKEN);
    expect(await readFile(join(home, "account.json"), "utf8")).toContain(TOKEN);
    if (process.platform !== "win32") expect((await stat(join(home, "account.json"))).mode & 0o777).toBe(0o600);
    for (const call of app.state.calls) expect(call.url.startsWith(`${APP}/`)).toBe(true);

    // Another process (or a restart) sees the same sign-in; pointed at another app it is signed out.
    expect((await new OpenHackAccount({ home, baseUrl: APP, fetch: app.fetcher }).view()).signedIn).toBe(true);
    const calls = app.state.calls.length;
    const elsewhere = new OpenHackAccount({ home, baseUrl: "https://other.example", fetch: app.fetcher });
    expect((await elsewhere.view()).signedIn).toBe(false);
    expect(await elsewhere.requestMailbox(2, "shop")).toBeUndefined();
    expect(app.state.calls).toHaveLength(calls);

    expect(await account.signOut()).toEqual({ signedIn: false, appUrl: APP });
    expect(await readdir(home)).not.toContain("account.json");
  } finally { await rm(home, { recursive: true, force: true }); }
});

test("signing out while an approved sign-in is being saved leaves this machine signed out", async () => {
  // Cancel can land at any point between the approval arriving and the token reaching disk.
  for (const delay of [0, 1, 2, 5]) {
    const home = await mkdtemp(join(tmpdir(), "openhack-account-"));
    try {
      const app = fakeApp();
      let release!: () => void;
      const gate = new Promise<void>(resolve => { release = resolve; });
      const fetcher = (async (input: string | URL | Request, init?: RequestInit) => {
        if (String(input).endsWith("/poll")) await gate;
        return app.fetcher(input, init);
      }) as typeof fetch;
      const account = new OpenHackAccount({ home, baseUrl: APP, fetch: fetcher, pollSeconds: 0.01 });
      app.state.approved = true;
      await account.startSignIn();
      await Bun.sleep(30); // the first poll is waiting on the gate
      release();
      if (delay) await Bun.sleep(delay); else await Promise.resolve();
      await account.signOut();
      await Bun.sleep(30);
      expect((await account.view()).signedIn).toBe(false);
      expect(await readdir(home)).not.toContain("account.json");
      account.shutdown();
    } finally { await rm(home, { recursive: true, force: true }); }
  }
});

test("an expired or refused code ends the sign-in with a reason", async () => {
  const home = await mkdtemp(join(tmpdir(), "openhack-account-"));
  try {
    const app = fakeApp();
    app.state.pollStatus = 410;
    const account = new OpenHackAccount({ home, baseUrl: APP, fetch: app.fetcher, pollSeconds: 0.01 });
    await account.startSignIn();
    await until(async () => !!(await account.view()).error);
    expect(await account.view()).toEqual({ signedIn: false, appUrl: APP, error: "The sign-in code expired or was already used. Start again." });
    const polls = app.state.calls.length;
    await Bun.sleep(40);
    expect(app.state.calls).toHaveLength(polls);
  } finally { await rm(home, { recursive: true, force: true }); }
});

test("inbox addresses are requested with the sign-in token; an expired sign-in signs out", async () => {
  const home = await mkdtemp(join(tmpdir(), "openhack-account-"));
  try {
    expect(await new OpenHackAccount({ home, baseUrl: APP, fetch: fakeApp().fetcher }).requestMailbox(2, "shop")).toBeUndefined();
    const { account, app } = await signedIn(home);
    const grant = await account.requestMailbox(2, "shop");
    expect(grant).toEqual({ url: `${APP}/api/mailbox/messages`, token: READ_TOKEN, addresses: ["shop-000000000000@inbox.openhack.com", "shop-000000000001@inbox.openhack.com"], expiresAt: "2026-12-18T00:00:00.000Z" });
    expect(app.state.calls.at(-1)).toEqual({ url: `${APP}/api/mailbox/addresses`, authorization: `Bearer ${TOKEN}`, body: { count: 2, label: "shop" } });

    app.state.mailboxStatus = 429;
    await expect(account.requestMailbox(2, "shop")).rejects.toThrow("today's inbox addresses");
    app.state.mailboxStatus = 503;
    await expect(account.requestMailbox(2, "shop")).rejects.toThrow("not available");
    expect((await account.view()).signedIn).toBe(true);

    app.state.mailboxStatus = 401;
    await expect(account.requestMailbox(2, "shop")).rejects.toThrow("sign in again");
    expect(await account.view()).toEqual({ signedIn: false, appUrl: APP, error: "Your OpenHack sign-in expired. Sign in again." });
  } finally { await rm(home, { recursive: true, force: true }); }
});

test("a signed-in run hands the engine its inbox addresses and stores the read token nowhere", async () => {
  const home = await mkdtemp(join(tmpdir(), "openhack-account-"));
  try {
    const launched: LaunchOptions[] = [];
    const launcher: HarnessLauncher = options => { launched.push(options); return { done: Promise.resolve(0), stop() {} }; };
    const requests: [number, string][] = [];
    let fail = false;
    const pentests = new LocalPentests({
      home, root: home, skipChecks: true, launcher, docker: new Docker(async () => ({ code: 0, stdout: "", stderr: "" })),
      model: async () => ({ ok: true as const, label: "Test provider", model: "gpt-test", api: "chat_completions" as const, key: "sk-test-key", prices: { input: 1, cachedInput: 0.1, output: 4 } }),
      mailbox: async (count, label) => {
        requests.push([count, label]);
        if (fail) throw new Error("your OpenHack sign-in expired; sign in again in Settings");
        return { url: `${APP}/api/mailbox/messages`, token: READ_TOKEN, addresses: ["shop-000000000000@inbox.openhack.com"] };
      },
    });
    const created = await pentests.create({ name: "Shop", targetUrl: "https://www.shop.example.com", authorization: { authorizedBy: "Jordan Lee", reference: "", confirmed: true } });
    const settle = async (runId: string) => { await until(async () => (await pentests.getRun(created.id, runId)).state !== "running"); };

    const first = await pentests.startRun(created.id);
    await settle(first.id);
    expect(requests).toEqual([[6, "shop-example-com"]]);
    expect(launched[0]!.engagement.mailbox).toEqual({ url: `${APP}/api/mailbox/messages`, token: READ_TOKEN, addresses: ["shop-000000000000@inbox.openhack.com"] });

    fail = true;
    const second = await pentests.startRun(created.id);
    await settle(second.id);
    expect(launched[1]!.engagement.mailbox).toBeUndefined();
    expect(launched[1]!.engagement.notices).toEqual(["No inbox addresses for this run: your OpenHack sign-in expired; sign in again in Settings. Email-gated flows will not be tested."]);

    const saved: string[] = [];
    const walk = async (folder: string) => {
      for (const entry of await readdir(folder, { withFileTypes: true })) {
        if (entry.isDirectory()) await walk(join(folder, entry.name));
        else saved.push(await readFile(join(folder, entry.name), "utf8"));
      }
    };
    await walk(home);
    expect(saved.join("\n")).not.toContain(READ_TOKEN);

    // Not signed in: the run starts exactly as before.
    const plain = new LocalPentests({ home, root: home, skipChecks: true, launcher, docker: new Docker(async () => ({ code: 0, stdout: "", stderr: "" })),
      model: async () => ({ ok: true as const, label: "Test provider", model: "gpt-test", api: "chat_completions" as const, key: "k" }), mailbox: async () => undefined });
    const third = await plain.startRun(created.id);
    await until(async () => (await plain.getRun(created.id, third.id)).state !== "running");
    expect(launched[2]!.engagement.mailbox).toBeUndefined();
    expect(launched[2]!.engagement.notices).toBeUndefined();
  } finally { await rm(home, { recursive: true, force: true }); }
});

test("the dashboard serves the account without the token and guards sign-in like other changes", async () => {
  const home = await mkdtemp(join(tmpdir(), "openhack-account-"));
  const { account } = await signedIn(home);
  const server = startDashboard({ workspace: { account, getSettings: async () => ({ home }) } as unknown as DashboardWorkspace, port: 0 });
  try {
    const base = `http://127.0.0.1:${server.port}`;
    const headers = { "Content-Type": "application/json", "X-OpenHack-Client": "dashboard" };
    const shown = await fetch(`${base}/api/account`);
    expect(await shown.json()).toEqual({ account: { signedIn: true, appUrl: APP, email: "jordan@acme.test", name: "Jordan Lee", organization: "Acme" } });
    expect((await fetch(`${base}/api/account/sign-out`, { method: "POST", body: "{}" })).status).toBe(403);
    expect((await fetch(`${base}/api/account/sign-out`, { method: "GET" })).status).toBe(405);
    expect((await fetch(`${base}/api/account/other`, { method: "POST", headers, body: "{}" })).status).toBe(404);
    expect((await fetch(`${base}/api/account/sign-out`, { method: "POST", headers, body: JSON.stringify({ extra: 1 }) })).status).toBe(400);
    const out = await fetch(`${base}/api/account/sign-out`, { method: "POST", headers, body: "{}" });
    expect(await out.json()).toEqual({ account: { signedIn: false, appUrl: APP } });
    const started = await (await fetch(`${base}/api/account/sign-in`, { method: "POST", headers, body: "{}" })).json() as { account: { pending?: { userCode: string } } };
    expect(started.account.pending?.userCode).toBe("ABCD-EFGH");
  } finally { account.shutdown(); await server.stop(true); await rm(home, { recursive: true, force: true }); }
});

test("the account is off unless OPENHACK_ACCOUNT=1, so a default install neither offers sign-in nor asks for inboxes", async () => {
  const { LocalWorkspace, accountEnabled } = await import("../src/core/workspace");
  expect(accountEnabled({})).toBe(false);
  expect(accountEnabled({ OPENHACK_ACCOUNT: "0" })).toBe(false);
  expect(accountEnabled({ OPENHACK_ACCOUNT: "1" })).toBe(true);
  const home = await mkdtemp(join(tmpdir(), "openhack-account-off-"));
  const saved = process.env.OPENHACK_ACCOUNT;
  delete process.env.OPENHACK_ACCOUNT;
  try {
    const workspace = new LocalWorkspace({ home, listModels: async () => [] });
    expect(workspace.account).toBeUndefined();
    await workspace.shutdown();
  } finally {
    if (saved !== undefined) process.env.OPENHACK_ACCOUNT = saved;
    await rm(home, { recursive: true, force: true });
  }
});
