import { afterEach, expect, test } from "bun:test";
import { chmod, mkdtemp, realpath, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { LocalWorkspace } from "../src/core/workspace";

const roots: string[] = [];
afterEach(async () => { await Promise.all(roots.splice(0).map(root => rm(root, { recursive: true, force: true }))); });

async function home(settings: unknown) {
  const directory = await realpath(await mkdtemp(join(tmpdir(), "openhack-lang-")));
  roots.push(directory);
  await chmod(directory, 0o700);
  await writeFile(join(directory, "settings.json"), JSON.stringify(settings));
  return directory;
}

const base = {
  provider: "openai",
  model: "gpt-5.1",
  models: { openai: "gpt-5.1" },
  port: 6969,
};

test("resetting lang to default clears it instead of failing validation", async () => {
  const directory = await home({ ...base, lang: "id" });
  const workspace = new LocalWorkspace({ home: directory });

  const saved = await workspace.updateSettings({ lang: null });
  expect(saved.lang).toBeUndefined();

  const config = await workspace.getConfiguration();
  expect(config.lang).toBeUndefined();

  const raw = JSON.parse(await (await import("node:fs/promises")).readFile(join(directory, "settings.json"), "utf8"));
  expect("lang" in raw ? raw.lang : undefined).toBeUndefined();
});

test("setting lang persists the choice", async () => {
  const directory = await home({ ...base });
  const workspace = new LocalWorkspace({ home: directory });

  const saved = await workspace.updateSettings({ lang: "id" });
  expect(saved.lang).toBe("id");
  expect((await workspace.getConfiguration()).lang).toBe("id");
});