// Keeps the installer's default version in step with package.json, so a release
// cannot ship a package at one version and an installer that fetches another.
import { readFileSync } from "node:fs";
import { join } from "node:path";

const root = join(import.meta.dir, "..");
const version = JSON.parse(readFileSync(join(root, "package.json"), "utf8")).version as string;
const installer = readFileSync(join(root, "install.sh"), "utf8");
const match = installer.match(/^ {2}version=(\S+)$/m);
if (!match) throw new Error("install.sh: no default version line found");
if (match[1] !== version) throw new Error(`install.sh installs ${match[1]} but package.json is ${version}; update the installer default`);
console.log(`version: ${version} (installer in step)`);
