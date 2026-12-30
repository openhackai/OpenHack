import { readFile, stat } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";
import type { RepositoryHost } from "../shared/contracts";

/** The service in a Git remote's address. Matched on whole words of the host name, so self-hosted servers and SSH aliases ("github-work") count too. */
export function hostOf(remote: string): RepositoryHost | undefined {
  // https://host/…, ssh://git@host:22/…, and git@host:owner/repo. A plain path has no host.
  const host = (remote.match(/^[a-z][a-z0-9+.-]*:\/\/(?:[^/@]*@)?([^/:]+)/i) ?? remote.match(/^(?:[^/@:]+@)?([^/:]{2,}):(?!\/\/)/))?.[1]?.toLowerCase();
  if (!host) return undefined;
  const words = host.split(/[.-]/);
  if (words.includes("github")) return "github";
  if (words.includes("gitlab")) return "gitlab";
  if (words.includes("bitbucket")) return "bitbucket";
  if (host === "dev.azure.com" || host === "ssh.dev.azure.com" || host.endsWith(".visualstudio.com")) return "azure";
  if (words.includes("gitea")) return "gitea";
  if (words.includes("codeberg")) return "codeberg";
  return undefined;
}

/** The address of the remote named "origin" in a Git config file. */
export function originUrl(config: string): string | undefined {
  let inOrigin = false;
  for (const raw of config.split(/\r?\n/)) {
    const line = raw.trim();
    if (line.startsWith("[")) inOrigin = /^\[\s*remote\s+"origin"\s*\]/i.test(line);
    else if (inOrigin) {
      const url = line.match(/^url\s*=\s*"?([^"\s]+)/i)?.[1];
      if (url) return url;
    }
  }
  return undefined;
}

const text = (path: string) => readFile(path, "utf8").catch(() => undefined);

/** The Git config of the repository a folder is in: its own, or that of the folder above that holds it. */
async function gitConfig(root: string): Promise<string | undefined> {
  for (let folder = root; ; folder = dirname(folder)) {
    const git = join(folder, ".git");
    const info = await stat(git).catch(() => undefined);
    if (info?.isDirectory()) return text(join(git, "config"));
    if (info?.isFile()) {
      // A worktree or submodule: ".git" names the real folder, and a worktree's config is in the shared one.
      const target = (await text(git))?.match(/^gitdir:\s*(.+)$/m)?.[1]?.trim();
      if (!target) return undefined;
      const directory = resolve(folder, target);
      const shared = (await text(join(directory, "commondir")))?.trim();
      return text(join(shared ? resolve(directory, shared) : directory, "config"));
    }
    if (dirname(folder) === folder) return undefined;
  }
}

/**
 * Where a project's repository is hosted, from its "origin" remote. Git is not run, and only the service's
 * name leaves here: a remote's address can hold a token.
 */
export async function repositoryHost(root: string): Promise<RepositoryHost | undefined> {
  if (!(await stat(root).catch(() => undefined))?.isDirectory()) return undefined;
  const url = originUrl(await gitConfig(root) ?? "");
  return url ? hostOf(url) : undefined;
}
