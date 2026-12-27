import { expect, test } from "bun:test";
import { projectHash, projectOptions, projectSlugs, scanForRoute } from "../web/src/project-options";

test("project filters keep distinct roots with the same folder name", () => {
  expect(projectOptions([
    { root: "/client/app", project: "app" },
    { root: "/server/app", project: "app" },
    { root: "/client/app", project: "app" },
    { root: "/tools", project: "tools" },
  ])).toEqual([
    { value: "/client/app", label: "app (/client/app)" },
    { value: "/server/app", label: "app (/server/app)" },
    { value: "/tools", label: "tools" },
  ]);
});

test("project scan links only open scans from that root, even for folders with the same name", () => {
  const client = { id: "scan-1", root: "/client/app" };
  const server = { id: "scan-2", root: "/server/app" };
  const scans = [server, client];
  expect(scanForRoute(scans, server.id, client.root)).toBeUndefined();
  expect(scanForRoute(scans, server.id, server.root)).toBe(server);
  expect(scanForRoute(scans, server.id)).toBe(server);
});

test("project links use the folder name, and a new folder with the same name leaves older links alone", () => {
  const first = { root: "/client/app", project: "app", startedAt: "2026-01-01T00:00:00.000Z" };
  const later = { root: "/server/app", project: "app", startedAt: "2026-02-01T00:00:00.000Z" };
  const spaced = { root: "/my tools", project: "my tools", startedAt: "2026-03-01T00:00:00.000Z" };
  expect([...projectSlugs([first])]).toEqual([["/client/app", "app"]]);
  // Scans arrive newest first; a rescan of the first project does not move it.
  const slugs = projectSlugs([{ ...first, startedAt: "2026-04-01T00:00:00.000Z" }, spaced, later, first]);
  expect(slugs.get("/client/app")).toBe("app");
  expect(slugs.get("/server/app")).toMatch(/^app-[a-z0-9]{7}$/);
  expect(slugs.get("/my tools")).toBe("my-tools");
  expect(projectHash("app")).toBe("#/projects/app");
  expect(projectHash("app", "scans", "scan-1", "scan-1:f")).toBe("#/projects/app/scans/scan-1/scan-1%3Af");
});
