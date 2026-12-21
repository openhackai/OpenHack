import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { version } from "../package.json";
import { releaseTargets } from "./targets";

const identifier = "OpenHack.OpenHack";
const manifestVersion = "1.9.0";
const releaseUrl = `https://github.com/openhackai/OpenHack/releases/tag/v${version}`;
const downloadUrl = `https://github.com/openhackai/OpenHack/releases/download/v${version}`;
const releaseDir = join("dist", "releases");
const manifestDir = join("dist", "winget", "manifests", "o", "OpenHack", "OpenHack", version);
const common = `PackageIdentifier: ${identifier}\nPackageVersion: ${JSON.stringify(version)}`;

const installers = await Promise.all(
  releaseTargets.filter(target => target.startsWith("bun-windows-")).map(async target => {
    const architecture = target.slice("bun-windows-".length);
    const folder = `openhack-${version}-windows-${architecture}`;
    const archive = `${folder}.zip`;
    const path = join(releaseDir, archive);
    const file = Bun.file(path);
    const checksumFile = Bun.file(`${path}.sha256`);
    if (!await file.exists() || !await checksumFile.exists()) {
      throw new Error(`Place the published ${archive} and its .sha256 file in ${releaseDir}.`);
    }

    const [expected, name, extra] = (await checksumFile.text()).trim().split(/\s+/);
    const hasher = new Bun.CryptoHasher("sha256");
    for await (const chunk of file.stream()) hasher.update(chunk);
    const sha256 = hasher.digest("hex").toUpperCase();
    if (name !== archive || extra !== undefined || expected?.toUpperCase() !== sha256) {
      throw new Error(`Release checksum does not match ${archive}.`);
    }

    return `  - Architecture: ${architecture}
    InstallerUrl: ${downloadUrl}/${archive}
    InstallerSha256: ${sha256}
    NestedInstallerFiles:
      - RelativeFilePath: ${folder}/openhack.exe
        PortableCommandAlias: openhack`;
  }),
);

function manifest(kind: string, fields: string): string {
  const schema = `https://aka.ms/winget-manifest.${kind}.${manifestVersion}.schema.json`;
  return `# yaml-language-server: \$schema=${schema}
${common}
${fields}
ManifestType: ${kind}
ManifestVersion: ${manifestVersion}
`;
}

await mkdir(manifestDir, { recursive: true });
await Promise.all([
  writeFile(join(manifestDir, `${identifier}.yaml`), manifest("version", "DefaultLocale: en-US")),
  writeFile(join(manifestDir, `${identifier}.installer.yaml`), manifest("installer", `InstallerType: zip
NestedInstallerType: portable
Scope: user
Installers:
${installers.join("\n")}`)),
  writeFile(join(manifestDir, `${identifier}.locale.en-US.yaml`), manifest("defaultLocale", `PackageLocale: en-US
Publisher: OpenHack
PublisherUrl: https://openhack.com
PublisherSupportUrl: https://github.com/openhackai/OpenHack/issues
PackageName: OpenHack
PackageUrl: https://github.com/openhackai/OpenHack
License: AGPL-3.0-only
LicenseUrl: https://github.com/openhackai/OpenHack/blob/v${version}/LICENSE
ShortDescription: Local application security scanner and findings dashboard.
ReleaseNotesUrl: ${releaseUrl}`)),
]);
console.log(`WinGet manifests: ${manifestDir}`);
