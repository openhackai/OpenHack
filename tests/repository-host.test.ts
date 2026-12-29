import { afterEach, expect, test } from "bun:test";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { hostOf, originUrl, repositoryHost } from "../src/core/repository-host";

const folders: string[] = [];
afterEach(async () => { await Promise.all(folders.splice(0).map(folder => rm(folder, {recursive: true, force: true}))); });
const origin = (url: string) => `[core]\n\tbare = false\n[remote "origin"]\n\turl = ${url}\n\tfetch = +refs/heads/*:refs/remotes/origin/*\n`;

test("a remote's service is read from its host, never from its path", () => {
  for (const [url, host] of [
    ["https://github.com/acme/shop.git", "github"], ["git@github.com:acme/shop.git", "github"], ["git@github-work:acme/shop.git", "github"],
    ["https://user:token@gitlab.com/acme/shop", "gitlab"], ["ssh://git@gitlab.acme.dev:2222/shop.git", "gitlab"],
    ["git@bitbucket.org:acme/shop.git", "bitbucket"], ["https://acme@dev.azure.com/acme/_git/shop", "azure"], ["git@ssh.dev.azure.com:v3/acme/shop/shop", "azure"],
    ["https://acme.visualstudio.com/_git/shop", "azure"], ["https://gitea.acme.dev/shop", "gitea"], ["https://codeberg.org/acme/shop", "codeberg"],
    ["https://git.acme.dev/github/shop", undefined], ["https://notgithub.com/acme/shop", undefined], ["/srv/github/shop.git", undefined], ["../github.com", undefined], ["C:\\github\\shop", undefined],
  ] as const) expect(hostOf(url), url).toBe(host);
});

test("only the remote named origin counts", () => {
  expect(originUrl(`[remote "upstream"]\n\turl = https://github.com/a/b\n${origin("https://gitlab.com/a/b")}`)).toBe("https://gitlab.com/a/b");
  expect(originUrl(`[remote "upstream"]\n\turl = https://github.com/a/b\n`)).toBeUndefined();
});

test("a project finds its origin from its own folder, a folder inside a repository, and a worktree", async () => {
  const base = await mkdtemp(join(tmpdir(), "openhack-host-")); folders.push(base);
  const repo = join(base, "repo"), inner = join(repo, "apps", "web"), worktree = join(base, "worktree"), plain = join(base, "plain");
  await mkdir(join(repo, ".git", "worktrees", "one"), {recursive: true});
  await Promise.all([inner, worktree, join(plain, ".git")].map(folder => mkdir(folder, {recursive: true})));
  await writeFile(join(repo, ".git", "config"), origin("git@gitlab.com:acme/shop.git"));
  await writeFile(join(repo, ".git", "worktrees", "one", "commondir"), "../..\n");
  await writeFile(join(worktree, ".git"), `gitdir: ${join(repo, ".git", "worktrees", "one")}\n`);
  await writeFile(join(plain, ".git", "config"), "[core]\n\tbare = false\n");
  expect(await Promise.all([repo, inner, worktree].map(repositoryHost))).toEqual(["gitlab", "gitlab", "gitlab"]);
  expect(await repositoryHost(plain)).toBeUndefined();
  expect(await repositoryHost(join(repo, "deleted"))).toBeUndefined();
});
