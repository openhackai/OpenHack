import { expect, test } from "bun:test";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { sourcePriority } from "../../src/harness/coverage";
import { inventory } from "../../src/harness/project";

test("inventory includes TypeScript module and C++ source variants", async () => {
  const root = await mkdtemp(join(tmpdir(), "openhack-ext-"));
  const names = ["a.cc", "b.cxx", "c.hh", "d.hxx", "e.mts", "f.cts"];
  try {
    for (const name of names) await writeFile(join(root, name), "x\n");
    const project = await inventory(root);
    expect([...project.files.keys()].sort()).toEqual(names);
    expect(project.skipped).toBe(0);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("module test files are reviewed last like other tests", () => {
  for (const name of ["src/a.test.mts", "src/a.spec.cts", "src/a.test.mjs"]) expect(sourcePriority(name)).toBe(3);
});
