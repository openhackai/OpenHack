// Builds dist/sbom.json (CycloneDX 1.5) from the locked JS and Python dependencies and
// verifies that every Python dependency carries a hash and every Dockerfile base image
// is pinned by digest. Fails loudly when a lock or pin is missing, so CI breaks drift.
import { mkdirSync, readFileSync, writeFileSync, readdirSync } from "node:fs";
import { join, resolve } from "node:path";

const root = resolve(import.meta.dir, "..");
const engine = join(root, "src/harnesses/pentest/engine");
const components: Record<string, unknown>[] = [];

// Bun lockfile: package entries are `"name": ["name@version", ..., "sha512-..."]`.
const bunLock = readFileSync(join(root, "bun.lock"), "utf8");
for (const line of bunLock.split("\n")) {
  const match = line.match(/^\s*"([^"]+)":\s*\["([^"]+)"[\s\S]*?(?:"(sha512-[A-Za-z0-9+/=]+)"|\])\s*,?\s*$/);
  if (!match) continue;
  const [, name, nameAtVersion, hash] = match;
  const version = nameAtVersion!.slice(name!.length + 1);
  components.push({
    type: "library", name, version,
    "bom-ref": `npm:${name}@${version}`,
    properties: hash ? [{ name: "openhack:hash", value: hash }] : [],
  });
}

function pythonLock(path: string, scope: string) {
  const text = readFileSync(path, "utf8");
  const blocks = text.split(/\n(?=[A-Za-z0-9_.-]+==)/);
  let count = 0;
  for (const block of blocks) {
    const head = block.match(/^([A-Za-z0-9_.-]+)==([^\s\\]+)/);
    if (!head) continue;
    const hashes = [...block.matchAll(/--hash=sha256:([a-f0-9]{64})/g)].map(m => m[1]);
    if (!hashes.length) throw new Error(`${path}: ${head[1]} has no --hash entry`);
    components.push({
      type: "library", name: head[1], version: head[2],
      "bom-ref": `pypi:${scope}:${head[1]}@${head[2]}`,
      hashes: hashes.map(content => ({ alg: "SHA-256", content })),
    });
    count++;
  }
  if (!count) throw new Error(`${path}: no pinned packages found`);
  return count;
}
const pyCounts = {
  runtime: pythonLock(join(engine, "requirements.lock"), "runtime"),
  agent: pythonLock(join(engine, "docker/requirements-agent.lock"), "agent"),
  jwt: pythonLock(join(engine, "docker/requirements-jwt.lock"), "jwt_tool"),
  dev: pythonLock(join(engine, "requirements-dev.lock"), "dev"),
};

// Every FROM in the engine's Dockerfiles must carry a sha256 digest.
const dockerDir = join(engine, "docker");
const dockerfiles = ["agent.Dockerfile", "proxy.Dockerfile", "runner.Dockerfile", "socket_proxy.Dockerfile"];
for (const file of dockerfiles) {
  const text = readFileSync(join(engine, "docker", file), "utf8");
  const froms = [...text.matchAll(/^FROM\s+(\S+)/gm)].map(m => m[1]);
  if (!froms.length) throw new Error(`${file}: no FROM line`);
  for (const image of froms) {
    if (!/@sha256:[a-f0-9]{64}$/.test(image!)) throw new Error(`${file}: base image is not pinned by digest: ${image}`);
  }
  components.push({
    type: "container", name: `${file} base`, version: froms[0],
    "bom-ref": `docker:${file}`,
  });
}

const bom = {
  bomFormat: "CycloneDX", specVersion: "1.5", version: 1,
  metadata: {
    tools: [{ vendor: "OpenHack", name: "scripts/sbom.ts" }],
    component: { type: "application", name: "@openhack/local", version: JSON.parse(readFileSync(join(root, "package.json"), "utf8")).version },
  },
  components,
};
mkdirSync(join(root, "dist"), { recursive: true });
writeFileSync(join(root, "dist/sbom.json"), JSON.stringify(bom, null, 2) + "\n");
console.log(`SBOM: ${components.length} components (python runtime ${pyCounts.runtime}, agent ${pyCounts.agent}, jwt ${pyCounts.jwt}, dev ${pyCounts.dev})`);
