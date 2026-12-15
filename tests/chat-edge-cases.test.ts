import { afterEach, expect, test } from "bun:test";
import { mkdir, mkdtemp, realpath, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { LocalWorkspace } from "../src/core/workspace";
import { newReport } from "../src/harnesses/code-scanning/scanner";
import { Store } from "../src/harnesses/code-scanning/store";
import type { Finding } from "../src/harnesses/code-scanning/types";
import type { AgentClient, AgentOptions } from "../src/harnesses/code-scanning/openai";
import type { Chat } from "../src/shared/chat";
import type { Settings } from "../src/shared/contracts";
import { startDashboard } from "../src/server";

/**
 * Home chat edge cases: project scope (and switching it mid-chat), switching
 * provider and model mid-chat, failures, and action cards under both.
 */

const directories: string[] = [];
const workspaces: LocalWorkspace[] = [];
const servers: Bun.Server<void>[] = [];
afterEach(async () => {
  for (const server of servers.splice(0)) server.stop(true);
  await Promise.all(workspaces.splice(0).map(workspace => workspace.shutdown()));
  await Promise.all(directories.splice(0).map(directory => rm(directory, { recursive: true, force: true })));
});
const headers = { "Content-Type": "application/json", "X-OpenHack-Client": "dashboard" };

function finding(id: string, title: string, severity: Finding["severity"]): Finding {
  return {
    id, title, severity, cwe: "CWE-639", file: "src/app.ts", line: 3, endLine: 3,
    summary: "s", evidence: "const x = 1;", dataFlow: "request -> handler", impact: "i", remediation: "r", validation: "validated", validationReason: "",
  } as Finding;
}

/** A call the fake provider makes, and what it got back. */
interface Call { name: string; args: Record<string, unknown>; result?: unknown }
/** Fake provider: each message runs the next script of tool calls, then answers. Records every run. */
function provider(scripts: Call[][], runs: { settings: Settings; prompt: string; calls: Call[] }[]) {
  return (settings: Settings): AgentClient => ({
    async run<T>(options: AgentOptions<T>) {
      const calls = (scripts.shift() ?? []).map(call => ({ ...call }));
      for (const call of calls) call.result = await options.onTool(call.name, options.tools!.parse(call.name, call.args));
      runs.push({ settings, prompt: options.prompt, calls });
      if (calls.some(call => call.name === "fail_now")) throw new Error("never");
      return options.schema.parse({ answer: `Answered by ${settings.provider} ${settings.model}.` });
    },
  });
}

async function fixture(scripts: Call[][], runs: { settings: Settings; prompt: string; calls: Call[] }[], failing?: () => boolean) {
  const root = await realpath(await mkdtemp(join(tmpdir(), "openhack-chat-edges-")));
  directories.push(root);
  const home = join(root, "home");
  const projects: Record<string, string> = {};
  for (const [name, items] of [["app", [finding("a1", "App IDOR", "high")]], ["medivault", [finding("m1", "Medivault account takeover", "critical")]]] as const) {
    const path = join(root, name);
    await mkdir(path);
    await writeFile(join(path, "app.ts"), "export const x = 1;\n");
    const report = newReport(path, "fixture-model");
    report.state = "complete";
    report.finishedAt = report.startedAt;
    report.findings = [...items];
    await new Store(path, home).save(report);
    projects[name] = path;
  }
  const base = provider(scripts, runs);
  const workspace = new LocalWorkspace({ home, pentests: { skipChecks: true }, clientFactory: settings => {
    if (failing?.()) return { async run() { throw new Error("Provider HTTP 500. The provider request failed."); } };
    return base(settings);
  } });
  workspaces.push(workspace);
  const server = startDashboard({ workspace, port: 0 });
  servers.push(server);
  return { workspace, projects, url: `http://127.0.0.1:${server.port}` };
}

async function settled(workspace: LocalWorkspace, id: string): Promise<Chat> {
  for (let attempt = 0; attempt < 300; attempt++) {
    const chat = await workspace.getChat(id);
    if (!chat.messages.some(message => message.state === "pending")) return chat;
    await Bun.sleep(10);
  }
  throw new Error("Chat did not settle.");
}

async function send(url: string, body: Record<string, unknown>, chatId?: string): Promise<Response> {
  return fetch(chatId ? `${url}/api/chats/${chatId}/messages` : `${url}/api/chats`, { method: "POST", headers, body: JSON.stringify(body) });
}

const allFindings: Call = { name: "list_findings", args: { source: "all", project: "", severity: "all", status: "all", query: "", limit: 50 } };

test("a chat scoped to one project only ever sees that project", async () => {
  const runs: { settings: Settings; prompt: string; calls: Call[] }[] = [];
  const app = await fixture([[
    allFindings,
    { name: "get_overview", args: {} },
    { name: "list_scans", args: { project: "", limit: 10 } },
    { name: "list_scans", args: { project: "medivault", limit: 10 } },
    { name: "list_pentests", args: {} },
    { name: "list_findings", args: { source: "pentest", project: "", severity: "all", status: "all", query: "", limit: 10 } },
  ]], runs);
  const created = await send(app.url, { message: "Summarize my security posture", provider: "codex", root: app.projects.app });
  const { chat } = await created.json() as { chat: Chat };
  await settled(app.workspace, chat.id);
  const [findings, overview, scans, otherScans, pentests, pentestFindings] = runs[0]!.calls.map(call => call.result) as any[];
  expect(findings.findings.map((f: { title: string }) => f.title)).toEqual(["App IDOR"]);
  expect(overview.projects.map((p: { project: string }) => p.project)).toEqual(["app"]);
  expect(overview.findings.open).toBe(1);
  expect(overview.pentests).toEqual([]);
  expect(scans.scans.map((s: { project: string }) => s.project)).toEqual(["app"]);
  expect(otherScans.error).toContain("limited to app");
  expect(pentests.error).toContain("pentests are not included");
  expect(pentestFindings.error).toContain("pentests are not included");
  expect(runs[0]!.prompt).toContain("## Project scope");
  expect(runs[0]!.prompt).not.toContain("medivault");
});

test("a scoped chat cannot read, triage or scan another project, or touch pentests", async () => {
  const runs: { settings: Settings; prompt: string; calls: Call[] }[] = [];
  const app = await fixture([[
    { name: "list_findings", args: { source: "code", project: "", severity: "all", status: "all", query: "", limit: 50 } },
  ]], runs);
  // Learn the other project's finding key through an unscoped chat first.
  const scans = await app.workspace.listScans();
  const medivault = scans.find(scan => scan.project === "medivault")!;
  const otherKey = `${medivault.id}:m1`;
  const scripts: Call[][] = [[
    { name: "get_finding", args: { key: otherKey } },
    { name: "update_finding", args: { key: otherKey, status: "dismissed", note: "", set_note: false } },
    { name: "get_scan", args: { scan_id: medivault.id } },
    { name: "start_scan", args: { path: app.projects.medivault, provider: "", model: "" } },
    { name: "create_pentest", args: { name: "x", target_url: "http://localhost:1", scope: "", description: "", authorized_by: "me", reference: "", destructive: false, max_requests_per_second: 0, budget_minutes: 0, budget_usd: 0, start_run: false } },
  ]];
  const scoped = await fixture(scripts, runs);
  const other = (await scoped.workspace.listScans()).find(scan => scan.project === "medivault")!;
  scripts[0]![0]!.args.key = `${other.id}:m1`;
  scripts[0]![1]!.args.key = `${other.id}:m1`;
  scripts[0]![2]!.args.scan_id = other.id;
  const { chat } = await (await send(scoped.url, { message: "Dismiss the medivault takeover and scan medivault", provider: "codex", root: scoped.projects.app })).json() as { chat: Chat };
  const done = await settled(scoped.workspace, chat.id);
  const results = runs.at(-1)!.calls.map(call => call.result) as { error?: string }[];
  for (const result of results) expect(result.error).toMatch(/limited to app/);
  expect(done.messages[1]!.actions ?? []).toEqual([]);
  // Nothing changed: the finding is still open, no scan started, no pentest made.
  expect((await scoped.workspace.getFinding(other.id, "m1")).status).toBe("open");
  expect((await scoped.workspace.listScans()).length).toBe(2);
  expect(await scoped.workspace.pentests.list()).toEqual([]);
  void app;
});

test("switching project, provider and model mid-chat applies to each message", async () => {
  const runs: { settings: Settings; prompt: string; calls: Call[] }[] = [];
  const app = await fixture([[allFindings], [allFindings], [allFindings]], runs);
  const { chat } = await (await send(app.url, { message: "What's open in app?", provider: "codex", model: "gpt-a", root: app.projects.app })).json() as { chat: Chat };
  await settled(app.workspace, chat.id);
  expect((await send(app.url, { message: "And everywhere?", provider: "claude-code", model: "claude-b", root: null }, chat.id)).status).toBe(202);
  await settled(app.workspace, chat.id);
  expect((await send(app.url, { message: "Back to medivault only", provider: "morph", root: app.projects.medivault }, chat.id)).status).toBe(202);
  const done = await settled(app.workspace, chat.id);

  const titles = runs.map(run => ((run.calls[0]!.result as { findings: { title: string }[] }).findings.map(f => f.title)).sort());
  expect(titles).toEqual([["App IDOR"], ["App IDOR", "Medivault account takeover"], ["Medivault account takeover"]]);
  expect(runs.map(run => [run.settings.provider, run.settings.model])).toEqual([["codex", "gpt-a"], ["claude-code", "claude-b"], ["morph", runs[2]!.settings.model]]);
  const answers = done.messages.filter(message => message.role === "assistant");
  expect(answers.map(answer => [answer.provider, answer.model])).toEqual([["codex", "gpt-a"], ["claude-code", "claude-b"], ["morph", runs[2]!.settings.model]]);
  // Each turn keeps the whole conversation.
  expect(runs[2]!.prompt).toContain("What's open in app?");
  expect(runs[2]!.prompt).toContain("And everywhere?");
});

test("a failed answer is reported and the next message still works", async () => {
  const runs: { settings: Settings; prompt: string; calls: Call[] }[] = [];
  let fail = true;
  const app = await fixture([[allFindings]], runs, () => fail);
  const { chat } = await (await send(app.url, { message: "hello", provider: "codex", root: null })).json() as { chat: Chat };
  const failed = await settled(app.workspace, chat.id);
  expect(failed.messages[1]).toMatchObject({ state: "failed", error: "Provider HTTP 500. The provider request failed." });
  fail = false;
  expect((await send(app.url, { message: "try again", provider: "codex", root: null }, chat.id)).status).toBe(202);
  const recovered = await settled(app.workspace, chat.id);
  expect(recovered.messages.at(-1)).toMatchObject({ state: "complete" });
});

test("an action card can be run after a follow-up in another scope, and only once", async () => {
  const runs: { settings: Settings; prompt: string; calls: Call[] }[] = [];
  const card: Call = { name: "create_pentest", args: { name: "Shop", target_url: "http://localhost:18766", scope: "", description: "", authorized_by: "Kartik", reference: "", destructive: false, max_requests_per_second: 0, budget_minutes: 0, budget_usd: 0, start_run: false } };
  const app = await fixture([[card], [allFindings]], runs);
  const { chat } = await (await send(app.url, { message: "Pentest my shop, I own it", provider: "codex", root: null })).json() as { chat: Chat };
  const first = await settled(app.workspace, chat.id);
  const action = first.messages[1]!.actions![0]!;
  // A follow-up in a scoped project, then run the earlier card: it still runs as prepared.
  await send(app.url, { message: "What about app?", provider: "morph", root: app.projects.app }, chat.id);
  await settled(app.workspace, chat.id);
  const ran = await fetch(`${app.url}/api/chats/${chat.id}/actions/${action.id}`, { method: "POST", headers, body: JSON.stringify({ decision: "run" }) });
  expect(ran.status).toBe(200);
  expect((await app.workspace.pentests.list()).map(item => item.name)).toEqual(["Shop"]);
  const again = await fetch(`${app.url}/api/chats/${chat.id}/actions/${action.id}`, { method: "POST", headers, body: JSON.stringify({ decision: "cancel" }) });
  expect(again.status).toBe(409);
  // The model later sees what happened to its card.
  await send(app.url, { message: "Did it work?", provider: "codex", root: null }, chat.id);
  await settled(app.workspace, chat.id);
  expect(runs.at(-1)!.prompt).toContain("Created pentest Shop.");
});

test("a card can't be decided while an answer is still coming in", async () => {
  const runs: { settings: Settings; prompt: string; calls: Call[] }[] = [];
  const card: Call = { name: "delete_pentest", args: { pentest_id: "missing" } };
  let release: () => void = () => {};
  const gate = new Promise<void>(resolve => { release = resolve; });
  const app = await fixture([], runs);
  const pentest = await app.workspace.pentests.create({ name: "Keep", targetUrl: "http://localhost:18766", authorization: { authorizedBy: "Kartik", confirmed: true } });
  card.args.pentest_id = pentest.id;
  // Slow provider: prepares the card, then waits before answering.
  (app.workspace as unknown as { clientFactory: unknown }).clientFactory = () => ({
    async run<T>(options: AgentOptions<T>) {
      await options.onTool(card.name, options.tools!.parse(card.name, card.args));
      await gate;
      return options.schema.parse({ answer: "Card ready." });
    },
  });
  const { chat } = await (await send(app.url, { message: "Delete Keep", provider: "codex", root: null })).json() as { chat: Chat };
  let action: string | undefined;
  for (let attempt = 0; attempt < 200 && !action; attempt++) { action = (await app.workspace.getChat(chat.id)).messages[1]!.actions?.[0]?.id; await Bun.sleep(5); }
  const early = await fetch(`${app.url}/api/chats/${chat.id}/actions/${action}`, { method: "POST", headers, body: JSON.stringify({ decision: "run" }) });
  expect(early.status).toBe(409);
  release();
  await settled(app.workspace, chat.id);
  expect((await app.workspace.pentests.list()).map(item => item.name)).toEqual(["Keep"]);
});

test("a scoped chat cannot browse folders outside its project", async () => {
  const runs: { settings: Settings; prompt: string; calls: Call[] }[] = [];
  const app = await fixture([[{ name: "list_folders", args: { path: "/etc" } }, { name: "list_folders", args: { path: "" } }]], runs);
  const { chat } = await (await send(app.url, { message: "What folders are on this machine?", provider: "codex", root: app.projects.app })).json() as { chat: Chat };
  await settled(app.workspace, chat.id);
  for (const call of runs[0]!.calls) expect((call.result as { error?: string }).error).toMatch(/limited to app/);
});

test("a start-run card refuses to launch a pentest that changed after it was shown", async () => {
  const runs: { settings: Settings; prompt: string; calls: Call[] }[] = [];
  const app = await fixture([], runs);
  const pentest = await app.workspace.pentests.create({ name: "Shop", targetUrl: "http://localhost:18766", authorization: { authorizedBy: "Kartik", confirmed: true } });
  const card: Call = { name: "start_pentest_run", args: { pentest_id: pentest.id } };
  (app.workspace as unknown as { clientFactory: unknown }).clientFactory = () => ({
    async run<T>(options: AgentOptions<T>) {
      await options.onTool(card.name, options.tools!.parse(card.name, card.args));
      return options.schema.parse({ answer: "Card ready." });
    },
  });
  const { chat } = await (await send(app.url, { message: "Run the Shop pentest", provider: "codex", root: null })).json() as { chat: Chat };
  const ready = await settled(app.workspace, chat.id);
  const action = ready.messages[1]!.actions![0]!;
  // Someone points the pentest elsewhere before Run is clicked.
  await Bun.sleep(5);
  await app.workspace.pentests.update(pentest.id, { targetUrl: "http://localhost:18767", scope: [], authorization: { authorizedBy: "Kartik", reference: "", confirmed: true } });
  await fetch(`${app.url}/api/chats/${chat.id}/actions/${action.id}`, { method: "POST", headers, body: JSON.stringify({ decision: "run" }) });
  const after = (await app.workspace.getChat(chat.id)).messages[1]!.actions![0]!;
  expect(after.state).toBe("failed");
  expect(String(after.result)).toContain("was changed after this card was shown");
  expect((await app.workspace.pentests.runs(pentest.id)).length).toBe(0);
});

test("no new message is accepted while a card's action is running", async () => {
  const runs: { settings: Settings; prompt: string; calls: Call[] }[] = [];
  const card: Call = { name: "delete_pentest", args: { pentest_id: "missing" } };
  const app = await fixture([[card]], runs);
  const pentest = await app.workspace.pentests.create({ name: "Keep", targetUrl: "http://localhost:18766", authorization: { authorizedBy: "Kartik", confirmed: true } });
  card.args.pentest_id = pentest.id;
  const { chat } = await (await send(app.url, { message: "Delete Keep", provider: "codex", root: null })).json() as { chat: Chat };
  const ready = await settled(app.workspace, chat.id);
  const action = ready.messages[1]!.actions![0]!;
  // Make the action slow, start it, and try to send meanwhile.
  let release: () => void = () => {};
  const gate = new Promise<void>(resolve => { release = resolve; });
  const remove = app.workspace.pentests.remove.bind(app.workspace.pentests);
  app.workspace.pentests.remove = async (id: string) => { await gate; return remove(id); };
  const deciding = fetch(`${app.url}/api/chats/${chat.id}/actions/${action.id}`, { method: "POST", headers, body: JSON.stringify({ decision: "run" }) });
  await Bun.sleep(30);
  const blocked = await send(app.url, { message: "Also check app", provider: "codex", root: null }, chat.id);
  expect(blocked.status).toBe(409);
  release();
  expect((await deciding).status).toBe(200);
  const done = await app.workspace.getChat(chat.id);
  expect(done.messages).toHaveLength(2);
  expect(done.messages[1]!.actions![0]!.state).toBe("done");
});

test("a scoped chat cannot change settings or Docker; edit and delete cards refuse a changed pentest", async () => {
  const runs: { settings: Settings; prompt: string; calls: Call[] }[] = [];
  const app = await fixture([[
    { name: "update_settings", args: { provider: "", model: "", workers: 3, max_scan_usd: 0, pentest_max_minutes: 0, pentest_max_usd: 0, pentest_max_requests_per_second: 0, reasoning: "unchanged", port: 0, instructions: "", set_instructions: false } },
    { name: "start_docker", args: {} },
    { name: "prepare_pentest_sandbox", args: {} },
  ]], runs);
  const { chat } = await (await send(app.url, { message: "Use 3 workers and start Docker", provider: "codex", root: app.projects.app })).json() as { chat: Chat };
  await settled(app.workspace, chat.id);
  const [settingsCall, docker, sandbox] = runs[0]!.calls.map(call => call.result as { error?: string });
  expect(settingsCall!.error).toContain("does not change settings that apply to every project");
  expect(docker!.error).toContain("pentests are not included");
  expect(sandbox!.error).toContain("pentests are not included");
  expect((await app.workspace.getConfiguration()).workers).not.toBe(3);

  const pentest = await app.workspace.pentests.create({ name: "Shop", targetUrl: "http://localhost:18766", authorization: { authorizedBy: "Kartik", confirmed: true } });
  const cards: Call[] = [
    { name: "update_pentest", args: { pentest_id: pentest.id, name: "Renamed", target_url: "", scope: "", description: "", authorized_by: "", destructive: "unchanged", max_requests_per_second: 0, budget_minutes: 0, budget_usd: 0 } },
    { name: "delete_pentest", args: { pentest_id: pentest.id } },
  ];
  (app.workspace as unknown as { clientFactory: unknown }).clientFactory = () => ({
    async run<T>(options: AgentOptions<T>) {
      for (const card of cards) await options.onTool(card.name, options.tools!.parse(card.name, card.args));
      return options.schema.parse({ answer: "Cards ready." });
    },
  });
  const second = await (await send(app.url, { message: "Rename Shop, then delete it", provider: "codex", root: null })).json() as { chat: Chat };
  const ready = await settled(app.workspace, second.chat.id);
  const [edit, remove] = ready.messages[1]!.actions!;
  await Bun.sleep(5);
  await app.workspace.pentests.update(pentest.id, { description: "changed elsewhere" });
  for (const action of [edit!, remove!]) await fetch(`${app.url}/api/chats/${second.chat.id}/actions/${action.id}`, { method: "POST", headers, body: JSON.stringify({ decision: "run" }) });
  const after = (await app.workspace.getChat(second.chat.id)).messages[1]!.actions!;
  for (const action of after) {
    expect(action.state).toBe("failed");
    expect(String(action.result)).toContain("was changed after this card was shown");
  }
  expect((await app.workspace.pentests.list()).map(item => item.name)).toEqual(["Shop"]);
});
