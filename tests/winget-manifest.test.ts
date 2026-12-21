import { expect, test } from "bun:test";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { version } from "../package.json";

const script = resolve(import.meta.dir, "../scripts/package-winget.ts");

test("WinGet manifests pin both Windows archives and reject mismatched release bytes", async () => {
  const cwd = await mkdtemp(join(tmpdir(), "openhack-winget-"));
  try {
    const releases = join(cwd, "dist", "releases");
    await mkdir(releases, { recursive: true });
    const architectures = ["arm64", "x64"];
    const installers = await Promise.all(architectures.map(async architecture => {
      const folder = `openhack-${version}-windows-${architecture}`;
      const name = `${folder}.zip`;
      const content = `fixture for ${architecture}`;
      const hash = Bun.CryptoHasher.hash("sha256", content, "hex");
      await writeFile(join(releases, name), content);
      await writeFile(join(releases, `${name}.sha256`), `${hash}  ${name}\n`);
      return {
        Architecture: architecture,
        InstallerUrl: `https://github.com/openhackai/OpenHack/releases/download/v${version}/${name}`,
        InstallerSha256: hash.toUpperCase(),
        NestedInstallerFiles: [{ RelativeFilePath: `${folder}/openhack.exe`, PortableCommandAlias: "openhack" }],
      };
    }));

    const generate = () => Bun.spawnSync([process.execPath, script], { cwd });
    const output = generate();
    expect(output.stderr.toString()).toBe("");
    expect(output.exitCode).toBe(0);

    const manifestDir = join(cwd, "dist", "winget", "manifests", "o", "OpenHack", "OpenHack", version);
    const readManifest = async (name: string) => Bun.YAML.parse(await Bun.file(join(manifestDir, name)).text());
    expect(await readManifest("OpenHack.OpenHack.installer.yaml")).toMatchObject({
      PackageIdentifier: "OpenHack.OpenHack",
      PackageVersion: version,
      InstallerType: "zip",
      NestedInstallerType: "portable",
      Installers: installers,
    });
    expect(await readManifest("OpenHack.OpenHack.yaml")).toMatchObject({ PackageVersion: version, DefaultLocale: "en-US" });
    expect(await readManifest("OpenHack.OpenHack.locale.en-US.yaml")).toMatchObject({ PackageVersion: version, PackageLocale: "en-US" });

    await writeFile(join(releases, `openhack-${version}-windows-x64.zip`), "different bytes");
    const rejected = generate();
    expect(rejected.exitCode).not.toBe(0);
    expect(rejected.stderr.toString()).toContain("Release checksum does not match");
  } finally {
    await rm(cwd, { recursive: true, force: true });
  }
});
