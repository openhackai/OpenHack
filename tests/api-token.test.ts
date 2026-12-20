import { afterEach, expect, test } from "bun:test";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { startDashboard, type DashboardWorkspace } from "../src/server";

const servers: Bun.Server<void>[] = [];
const dirs: string[] = [];
afterEach(async () => {
  for (const server of servers.splice(0)) server.stop(true);
  await Promise.all(dirs.splice(0).map(path => rm(path, { recursive: true, force: true })));
});

test("with an instance token, the API needs the token and the page carries it", async () => {
  const webDir = await mkdtemp(join(tmpdir(), "openhack-web-"));
  dirs.push(webDir);
  await writeFile(join(webDir, "index.html"), "<!doctype html><html><head><title>OpenHack</title></head><body></body></html>");
  const workspace = { getSettings: async () => ({ home: "/fixture" }) } as unknown as DashboardWorkspace;
  const server = startDashboard({ workspace, webDir, port: 0, apiToken: "test-token-123" });
  servers.push(server);
  const url = `http://127.0.0.1:${server.port}`;
  expect((await fetch(`${url}/api/settings`)).status).toBe(401);
  expect((await fetch(`${url}/api/settings`, { headers: { "X-OpenHack-Token": "wrong" } })).status).toBe(401);
  expect((await fetch(`${url}/api/settings`, { headers: { "X-OpenHack-Token": "test-token-123" } })).status).toBe(200);
  expect((await fetch(`${url}/api/health`)).status).toBe(200);
  const html = await fetch(url).then(response => response.text());
  expect(html).toContain('name="openhack-token" content="test-token-123"');
});
