import { expect, test } from "bun:test";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { inventory } from "../../src/harness/project";

// Snapshot contents are sent to the configured model provider. These are common
// token stores, found in projects and, more often, when a home directory is scanned.
const credentialStores: Record<string, string> = {
  ".yarnrc.yml": "npmAuthToken: npm_fixture\n",
  "web/.yarnrc.yml": "npmAuthToken: npm_fixture\n",
  ".docker/config.json": "{\"auths\":{\"ghcr.io\":{\"auth\":\"Zml4dHVyZQ==\"}}}\n",
  ".config/gh/hosts.yml": "github.com:\n  oauth_token: gho_fixture\n",
  ".config/hub/hosts.yml": "github.com:\n- oauth_token: fixture\n",
  ".config/gcloud/application_default_credentials.json": "{\"refresh_token\":\"fixture\"}\n",
  ".config/gcloud/configurations/config_default.json": "{\"account\":\"fixture\"}\n",
  "functions/application_default_credentials.json": "{\"refresh_token\":\"fixture\"}\n",
  ".streamlit/secrets.toml": "api_key = \"fixture\"\n",
  ".m2/settings.xml": "<settings><password>fixture</password></settings>\n",
  ".m2/settings-security.xml": "<master>fixture</master>\n",
  ".kube/config.yaml": "users:\n- user:\n    token: fixture\n",
};
// Same generic names elsewhere are ordinary project source and must still be reviewed.
const ordinarySource: Record<string, string> = {
  "app.ts": "export const app = true;\n",
  "config.json": "{\"port\": 3000}\n",
  ".docker/app/compose.yaml": "services: {}\n",
  "docs/hosts.yml": "hosts: []\n",
  "pom/settings.xml": "<settings/>\n",
  ".config/eslint.json": "{}\n",
};

test("well-known credential stores never enter the source snapshot", async () => {
  const root = await mkdtemp(join(tmpdir(), "openhack-credentials-"));
  try {
    for (const [path, content] of Object.entries({ ...credentialStores, ...ordinarySource })) {
      await mkdir(dirname(join(root, path)), { recursive: true });
      await writeFile(join(root, path), content);
    }
    const files = [...(await inventory(root)).files.keys()];
    for (const path of Object.keys(credentialStores)) expect(files).not.toContain(path);
    expect(files.sort()).toEqual(Object.keys(ordinarySource).sort());
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});
