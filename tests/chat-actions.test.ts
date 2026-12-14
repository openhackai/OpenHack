import { afterEach, expect, test } from "bun:test";
import { mkdir, mkdtemp, realpath, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { z } from "zod";
import { LocalWorkspace } from "../src/core/workspace";
import { chatToolSet } from "../src/core/chat-tools";
import { createEnvelopeSchema } from "../src/providers/cli-protocol";
import type { AgentClient, AgentOptions } from "../src/harnesses/code-scanning/openai";
import type { Chat } from "../src/shared/chat";
import type { Settings } from "../src/shared/contracts";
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

/** A fake provider that makes the given tool calls in order, then answers with what it saw. */
function scripted(calls: [string, Record<string, unknown>][], seen: { settings?: Settings; tools?: string[]; system?: string; results: unknown[] }) {
  return (settings: Settings): AgentClient => ({
    async run<T>(options: AgentOptions<T>) {
      seen.settings = settings;
      seen.tools = options.tools?.definitions.map(tool => tool.name);
      seen.system = options.system;
      for (const [name, args] of calls) seen.results.push(await options.onTool(name, options.tools!.parse(name, args)));
      return options.schema.parse({ answer: "Done." });
    },
  });
}

async function fixture(factory: (settings: Settings) => AgentClient) {
  const root = await realpath(await mkdtemp(join(tmpdir(), "openhack-chat-actions-")));
  directories.push(root);
  const home = join(root, "home");
  await mkdir(join(root, "project"));
  const workspace = new LocalWorkspace({ home, clientFactory: factory, pentests: { skipChecks: true } });
  workspaces.push(workspace);
  const server = startDashboard({ workspace, port: 0 });
  servers.push(server);
  return { root, workspace, url: `http://127.0.0.1:${server.port}` };
}

async function settled(workspace: LocalWorkspace, id: string): Promise<Chat> {
  for (let attempt = 0; attempt < 300; attempt++) {
    const chat = await workspace.getChat(id);
    if (!chat.messages.some(message => message.state === "pending")) return chat;
    await Bun.sleep(10);
  }
  throw new Error("Chat did not settle.");
}

test("every chat tool is strict-compatible for API providers and the CLI envelope", () => {
  for (const withSource of [false, true]) {
    const tools = chatToolSet(withSource);
    for (const definition of tools.definitions) {
      expect(definition.parameters.additionalProperties).toBe(false);
      expect(definition.parameters.required.sort()).toEqual(Object.keys(definition.parameters.properties).sort());
    }
    // The CLI providers send this envelope as their structured-output schema.
    expect(() => z.toJSONSchema(createEnvelopeSchema(z.object({ answer: z.string() }), tools), { target: "draft-7" })).not.toThrow();
    expect(tools.callSchema.safeParse({ name: "list_findings", args: { source: "all", project: "", severity: "high", status: "open", query: "", limit: 10 } }).success).toBe(true);
    expect(tools.callSchema.safeParse({ name: "list_findings", args: { source: "all" } }).success).toBe(false);
  }
  expect(chatToolSet(false).definitions.some(tool => tool.name === "read_file")).toBe(false);
  expect(chatToolSet(true).definitions.some(tool => tool.name === "read_file")).toBe(true);
});

test("the chat works with zero scans, can act, and uses the chosen model", async () => {
  const seen = { results: [] as unknown[] } as { settings?: Settings; tools?: string[]; system?: string; results: unknown[] };
  const app = await fixture(scripted([["get_overview", {}], ["list_folders", { path: "" }]], seen));
  const response = await fetch(`${app.url}/api/chats`, { method: "POST", headers, body: JSON.stringify({ message: "What can you do?", provider: "codex", model: "gpt-test-mini", root: null }) });
  expect(response.status).toBe(202);
  const { chat } = await response.json() as { chat: Chat };
  const done = await settled(app.workspace, chat.id);
  expect(done.messages[1]).toMatchObject({ state: "complete", content: "Done.", provider: "codex", model: "gpt-test-mini" });
  expect(seen.settings?.model).toBe("gpt-test-mini");
  expect(seen.system).toContain("You are the OpenHack Assistant");
  expect(seen.tools).toContain("start_scan");
  expect(seen.tools).toContain("create_pentest");
  expect((seen.results[0] as { scans: { total: number } }).scans.total).toBe(0);
  expect(done.messages[1]!.steps).toEqual(["Checked the overview", expect.stringMatching(/^Looked in /)]);
});

test("a risky action becomes a card that only runs on Run, and Cancel does nothing", async () => {
  const pentest = { name: "Local shop", target_url: "http://localhost:18766", scope: "", description: "", authorized_by: "Kartik", reference: "", destructive: false, max_requests_per_second: 0, budget_minutes: 0, budget_usd: 0, recon_minutes: -1, start_run: false };
  const seen = { results: [] as unknown[] };
  const app = await fixture(scripted([["create_pentest", pentest], ["create_pentest", { ...pentest, name: "Second" }]], seen));
  const { chat } = await (await fetch(`${app.url}/api/chats`, { method: "POST", headers, body: JSON.stringify({ message: "Pentest my local shop, I own it", provider: "codex", root: null }) })).json() as { chat: Chat };
  const done = await settled(app.workspace, chat.id);
  expect(seen.results[0]).toMatchObject({ status: "awaiting_confirmation" });
  const [first, second] = done.messages[1]!.actions!;
  expect(first).toMatchObject({ state: "pending", tool: "create_pentest", title: "Create a pentest of http://localhost:18766" });
  // Nothing was created by the model's call.
  expect((await app.workspace.pentests.list())).toHaveLength(0);

  const cancelled = await fetch(`${app.url}/api/chats/${chat.id}/actions/${second!.id}`, { method: "POST", headers, body: JSON.stringify({ decision: "cancel" }) });
  expect(cancelled.status).toBe(200);
  expect((await app.workspace.pentests.list())).toHaveLength(0);

  const ran = await fetch(`${app.url}/api/chats/${chat.id}/actions/${first!.id}`, { method: "POST", headers, body: JSON.stringify({ decision: "run" }) });
  const after = (await ran.json() as { chat: Chat }).chat.messages[1]!.actions!;
  expect(after[0]).toMatchObject({ state: "done", result: "Created pentest Local shop." });
  expect(after[0]!.link).toMatch(/^#\/pentests\/[a-f0-9-]{36}$/);
  expect(after[1]).toMatchObject({ state: "cancelled" });
  expect((await app.workspace.pentests.list()).map(item => item.name)).toEqual(["Local shop"]);

  // A decided card can't run again.
  const again = await fetch(`${app.url}/api/chats/${chat.id}/actions/${first!.id}`, { method: "POST", headers, body: JSON.stringify({ decision: "run" }) });
  expect(again.status).toBe(409);
  expect((await app.workspace.pentests.list())).toHaveLength(1);
});

test("a tool that fails tells the model why instead of ending the answer", async () => {
  const seen = { results: [] as unknown[] };
  const app = await fixture(scripted([["get_scan", { scan_id: "missing" }]], seen));
  const { chat } = await (await fetch(`${app.url}/api/chats`, { method: "POST", headers, body: JSON.stringify({ message: "Open scan missing", provider: "codex", root: null }) })).json() as { chat: Chat };
  const done = await settled(app.workspace, chat.id);
  expect(seen.results[0]).toEqual({ error: "Scan missing not found." });
  expect(done.messages[1]).toMatchObject({ state: "complete", steps: ["Couldn't get scan: Scan missing not found."] });
});

test("leaked tool-call template tokens are stripped from answers", async () => {
  const { cleanAnswer } = await import("../src/core/chats");
  expect(cleanAnswer("All clear.</arg_value>}")).toBe("All clear.");
  expect(cleanAnswer("Done.<|im_end|>")).toBe("Done.");
  expect(cleanAnswer("Use `<arg_value>` carefully.\n\nDone.")).toBe("Use `<arg_value>` carefully.\n\nDone.");
});
