import { afterEach, expect, test } from "bun:test";
import { mkdtemp, mkdir, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { lineArguments, openFindingSource, sourceEditors } from "../src/server/editors";
import type { FindingRecord } from "../src/shared/contracts";

const directories: string[] = [];
afterEach(async () => {
  await Promise.all(directories.splice(0).map(path => rm(path, { recursive: true, force: true })));
});

async function scratch(): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), "openhack-editors-"));
  directories.push(dir);
  return dir;
}

function finding(root: string, file: string): FindingRecord {
  return {
    key: "scan-1:finding-1", id: "finding-1", scanId: "scan-1", project: "fixture", root,
    title: "Fixture", severity: "high", cwe: "CWE-79", file, line: 7, endLine: 7,
    summary: "", evidence: "", dataFlow: "", impact: "", remediation: "",
    validation: "validated", validationReason: "", status: "open", note: "", updatedAt: "",
  };
}

test("lineArguments formats each editor style", () => {
  expect(lineArguments("goto", "/p/app.ts", 42)).toEqual(["--goto", "/p/app.ts:42:1"]);
  expect(lineArguments("line", "/p/app.ts", 42)).toEqual(["--line", "42", "/p/app.ts"]);
  expect(lineArguments("plus", "/p/app.ts", 42)).toEqual(["+42", "/p/app.ts"]);
  expect(lineArguments("position", "/p/app.ts", 42)).toEqual(["/p/app.ts:42"]);
});

test("sourceEditors reports a well-formed inventory", async () => {
  const inventory = await sourceEditors();
  expect(Array.isArray(inventory.editors)).toBe(true);
  expect(inventory.automatic === null || typeof inventory.automatic === "string").toBe(true);
  for (const editor of inventory.editors) {
    expect(typeof editor.id).toBe("string");
    expect(typeof editor.name).toBe("string");
  }
});

test("openFindingSource refuses a file outside the scanned root before launching", async () => {
  const root = await scratch();
  await mkdir(join(root, "src"), { recursive: true });
  await writeFile(join(root, "src", "app.ts"), "export const ok = true;\n");
  // A path that escapes the scanned project must be rejected, never spawned.
  await expect(openFindingSource(finding(root, "../../../etc/hosts"))).rejects.toThrow(
    /scanned project|no matching source editor/i,
  );
  await expect(openFindingSource(finding(root, "src/missing.ts"))).rejects.toThrow(
    /scanned project|no matching source editor/i,
  );
});
