import { afterEach, expect, test } from "bun:test";
import { mkdir, mkdtemp, readdir, realpath, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { LocalWorkspace } from "../src/core/workspace";
import { newReport } from "../src/harnesses/code-scanning/scanner";
import { Store } from "../src/harnesses/code-scanning/store";
import type { AgentClient, AgentOptions } from "../src/harnesses/code-scanning/openai";
import type { Chat } from "../src/shared/chat";
import { startDashboard } from "../src/server";

const directories: string[] = [];
const workspaces: LocalWorkspace[] = [];
const servers: Bun.Server<void>[] = [];
afterEach(async () => {
  for (const server of servers.splice(0)) server.stop(true);
  await Promise.all(workspaces.splice(0).map(workspace => workspace.shutdown()));
  await Promise.all(directories.splice(0).map(directory => rm(directory, { recursive: true, force: true })));
});

const headers = { "Content-Type": "application/json", "X-OpenHack-Client": "dashboard" };

async function fixture(client: AgentClient) {
  const root = await realpath(await mkdtemp(join(tmpdir(), "openhack-chat-")));
  directories.push(root);
  const home = join(root, "home"), project = join(root, "project");
  await mkdir(project);
  await writeFile(join(project, "app.ts"), "export const secret = process.env.KEY;\n");
  const report = newReport(project, "fixture-model");
  report.state = "complete";
  report.finishedAt = report.startedAt;
  await new Store(project, home).save(report);
  const workspace = new LocalWorkspace({ home, clientFactory: () => client });
  workspaces.push(workspace);
  const server = startDashboard({ workspace, port: 0 });
  servers.push(server);
  return { root, home, project, workspace, url: `http://127.0.0.1:${server.port}` };
}

async function settled(workspace: LocalWorkspace, id: string): Promise<Chat> {
  for (let attempt = 0; attempt < 200; attempt++) {
    const chat = await workspace.getChat(id);
    if (!chat.messages.some(message => message.state === "pending")) return chat;
    await Bun.sleep(10);
  }
  throw new Error("Chat did not settle.");
}

test("a Home chat answers with the scan provider, reads source, and keeps history", async () => {
  const prompts: string[] = [];
  const client: AgentClient = { async run<T>(options: AgentOptions<T>) {
    prompts.push(options.prompt);
    const read = options.onTool("read_file", { path: "app.ts", start: 1 }) as { source?: string };
    return options.schema.parse({ answer: `Read ${read.source ? "app.ts" : "nothing"}.` });
  } };
  const app = await fixture(client);
  const created = await fetch(`${app.url}/api/chats`, { method: "POST", headers, body: JSON.stringify({ message: "Where is the key read?", provider: "codex", root: app.project }) });
  expect(created.status).toBe(202);
  const { chat } = await created.json() as { chat: Chat };
  expect(chat.title).toBe("Where is the key read?");
  expect(chat.messages.map(message => message.role)).toEqual(["user", "assistant"]);
  expect(chat.messages[1]!.state).toBe("pending");

  const answered = await settled(app.workspace, chat.id);
  expect(answered.messages[1]).toMatchObject({ state: "complete", content: "Read app.ts.", provider: "codex" });
  expect(prompts[0]).toContain("Selected project:");

  const followUp = await fetch(`${app.url}/api/chats/${chat.id}/messages`, { method: "POST", headers, body: JSON.stringify({ message: "And across projects?", provider: "codex", root: null }) });
  expect(followUp.status).toBe(202);
  const second = await settled(app.workspace, chat.id);
  expect(second.messages).toHaveLength(4);
  expect(prompts[1]).toContain("Where is the key read?");
  expect(prompts[1]).toContain("No project is selected");
  expect(second.messages[3]!.content).toBe("Read nothing.");

  const list = await fetch(`${app.url}/api/chats`).then(response => response.json()) as { chats: { id: string; messageCount: number }[] };
  expect(list.chats).toEqual([expect.objectContaining({ id: chat.id, messageCount: 4 })]);
  const removed = await fetch(`${app.url}/api/chats/${chat.id}`, { method: "DELETE", headers, body: "{}" });
  expect(removed.status).toBe(200);
  expect((await fetch(`${app.url}/api/chats/${chat.id}`)).status).toBe(404);
});

test("a Home chat can search the CKE only when NotHoly answers", async () => {
  const offered: boolean[] = [];
  const client: AgentClient = { async run<T>(options: AgentOptions<T>) {
    const cke = !!options.tools!.argumentSchema("cke_search");
    offered.push(cke);
    return options.schema.parse({ answer: cke ? String(await options.onTool("cke_search", { query: "ssrf", limit: 3 })) : "No CKE." });
  } };
  const app = await fixture(client);
  const key = process.env.NOTHOLY_API_KEY, realFetch = globalThis.fetch;
  process.env.NOTHOLY_API_KEY = "fixture-notholy-key";
  globalThis.fetch = (async (url: string, init: RequestInit) => {
    expect(url).toBe("https://api.notholy.com/mcp");
    expect(new Headers(init.headers).get("authorization")).toBe("Bearer fixture-notholy-key");
    return Response.json({ result: { content: [{ type: "text", text: "SSRF Prevention Cheat Sheet" }] } });
  }) as typeof fetch;
  try {
    const asked = await app.workspace.createChat({ message: "How is SSRF fixed?", provider: "notholy", root: null });
    const answered = await settled(app.workspace, asked.id);
    expect(answered.messages[1]).toMatchObject({ state: "complete", content: "SSRF Prevention Cheat Sheet", steps: ["Searched the CKE for “ssrf”"] });
    const other = await app.workspace.createChat({ message: "How is SSRF fixed?", provider: "openai", root: null });
    expect((await settled(app.workspace, other.id)).messages[1]!.content).toBe("No CKE.");
    expect(offered).toEqual([true, false]);
  } finally {
    globalThis.fetch = realFetch;
    if (key === undefined) delete process.env.NOTHOLY_API_KEY; else process.env.NOTHOLY_API_KEY = key;
  }
});

test("a Home chat only reads projects that were scanned, and can be stopped", async () => {
  const client: AgentClient = { async run<T>(options: AgentOptions<T>) {
    await new Promise((_, reject) => options.signal.addEventListener("abort", () => reject(options.signal.reason), { once: true }));
    throw new Error("unreachable");
  } };
  const app = await fixture(client);
  const unscanned = join(app.root, "other");
  await mkdir(unscanned);
  const rejected = await fetch(`${app.url}/api/chats`, { method: "POST", headers, body: JSON.stringify({ message: "Hi", provider: "codex", root: unscanned }) });
  expect(rejected.status).toBe(400);
  expect(await readdir(join(app.home, "chats")).catch(() => [])).toEqual([]);

  const { chat } = await fetch(`${app.url}/api/chats`, { method: "POST", headers, body: JSON.stringify({ message: "Hi", provider: "codex", root: null }) }).then(response => response.json()) as { chat: Chat };
  const busy = await fetch(`${app.url}/api/chats/${chat.id}/messages`, { method: "POST", headers, body: JSON.stringify({ message: "Again", provider: "codex", root: null }) });
  expect(busy.status).toBe(409);
  const stopped = await fetch(`${app.url}/api/chats/${chat.id}/stop`, { method: "POST", headers, body: "{}" });
  expect(stopped.status).toBe(200);
  const { chat: after } = await stopped.json() as { chat: Chat };
  expect(after.messages[1]!.state).toBe("stopped");
});

test("an answer left pending by a stopped dashboard shows as stopped", async () => {
  const root = await mkdtemp(join(tmpdir(), "openhack-chat-restart-"));
  directories.push(root);
  const home = join(root, "home");
  await mkdir(join(home, "chats"), { recursive: true });
  const chat: Chat = { version: 1, id: "1-abc", title: "Hi", createdAt: "2026-01-01T00:00:00.000Z", updatedAt: "2026-01-01T00:00:00.000Z", messages: [
    { id: "u", role: "user", content: "Hi", at: "2026-01-01T00:00:00.000Z" },
    { id: "a", role: "assistant", content: "", at: "2026-01-01T00:00:00.000Z", state: "pending" },
  ] };
  await writeFile(join(home, "chats", "1-abc.json"), JSON.stringify(chat));
  const workspace = new LocalWorkspace({ home, clientFactory: () => ({ run: async () => { throw new Error("unused"); } }) });
  workspaces.push(workspace);
  expect((await workspace.getChat("1-abc")).messages[1]!.state).toBe("stopped");
  expect((await workspace.listChats())[0]).toMatchObject({ id: "1-abc", pending: false });
});
