import { expect, test } from "bun:test";
import { mkdtemp, readFile, realpath, rm, stat, writeFile } from "node:fs/promises";
import { networkInterfaces, tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { dashboardHost, isLoopbackHost } from "../src/server/binding";

test("validates and normalizes bind addresses", () => {
  expect(dashboardHost("localhost")).toBe("127.0.0.1");
  expect(dashboardHost("0:0:0:0:0:0:0:1")).toBe("::1");
  expect(isLoopbackHost(dashboardHost("127.0.0.2"))).toBe(true);
  expect(isLoopbackHost(dashboardHost("::ffff:127.0.0.1"))).toBe(false);
  for (const value of ["", "127.1", "127.0.0.1:6969", "https://localhost", "example.org", "fe80::1%eth0"]) {
    expect(() => dashboardHost(value)).toThrow("Dashboard host");
  }
});

test("persists the HTTPS dashboard binding while keeping auth, Host, Origin and CSRF checks active", async () => {
  const home = await realpath(await mkdtemp(join(tmpdir(), "openhack-dashboard-bind-")));
  const probe = Bun.serve({ hostname: "127.0.0.1", port: 0, fetch: () => new Response() });
  const port = probe.port!;
  await probe.stop(true);
  const cert = join(home, "cert.pem");
  const key = join(home, "key.pem");
  const bindingPath = join(home, `dashboard-${port}.binding.json`);
  const interfaceIp = Object.values(networkInterfaces()).flat().find(entry => entry?.family === "IPv4" && !entry.internal)?.address;
  const entry = resolve(import.meta.dir, "../src/cli/index.ts");
  const env = { ...process.env, OPENHACK_TELEMETRY: "0", OPENHACK_NO_UPDATE_CHECK: "1" };
  for (const name of ["OPENHACK_HOST", "OPENHACK_DASHBOARD_TLS_CERT", "OPENHACK_DASHBOARD_TLS_KEY", "OPENHACK_DASHBOARD_TLS_CA"]) delete env[name as keyof typeof env];
  async function cli(args: string[], extraEnv: NodeJS.ProcessEnv = {}) {
    const child = Bun.spawn([process.execPath, entry, ...args, "--home", home, "--port", String(port)], {
      env: { ...env, ...extraEnv }, stdout: "pipe", stderr: "pipe",
    });
    const [code, stdout, stderr] = await Promise.all([child.exited, new Response(child.stdout).text(), new Response(child.stderr).text()]);
    return { code, stdout, stderr };
  }
  try {
    const missingTls = await cli(["dashboard", "start", "--no-open"], { OPENHACK_HOST: "0.0.0.0" });
    expect(missingTls.code).toBe(1);
    expect(missingTls.stderr).toContain("OPENHACK_DASHBOARD_TLS_CERT");
    expect((await cli(["--host", "localhost", "--no-open"], { OPENHACK_HOST: "0.0.0.0" })).stdout).toContain("http://127.0.0.1:");
    expect((await cli(["dashboard", "stop"])).code).toBe(0);

    // Generate a throwaway certificate so the test never uses a checked-in private key.
    const config = join(home, "openssl.cnf");
    await writeFile(config, [
      "[req]", "distinguished_name = dn", "prompt = no", "x509_extensions = extensions",
      "[dn]", "CN = OpenHack test", "[extensions]",
      `subjectAltName = IP:127.0.0.1${interfaceIp ? `,IP:${interfaceIp}` : ""}`, "",
    ].join("\n"));
    const ssl = Bun.spawnSync(["openssl", "req", "-x509", "-newkey", "rsa:2048", "-nodes",
      "-config", config, "-days", "1", "-keyout", key, "-out", cert]);
    expect(ssl.exitCode).toBe(0);
    const start = await cli(["dashboard", "start", "--no-open"], {
      OPENHACK_HOST: "0.0.0.0", OPENHACK_DASHBOARD_TLS_CERT: cert, OPENHACK_DASHBOARD_TLS_KEY: key, OPENHACK_DASHBOARD_TLS_CA: cert,
    });
    expect(start.stderr).toBe("");
    expect(start.code).toBe(0);
    const url = `https://127.0.0.1:${port}`;
    expect(start.stdout).toContain(url);
    const binding = JSON.parse(await readFile(bindingPath, "utf8"));
    expect(binding.host).toBe("0.0.0.0");
    if (process.platform !== "win32") expect((await stat(bindingPath)).mode & 0o777).toBe(0o600);
    const request = (path: string, init: RequestInit = {}, base = url) => fetch(base + path, {
      ...init, proxy: "", tls: { ca: Bun.file(cert), rejectUnauthorized: true },
    });
    const authorization = { Authorization: `Basic ${Buffer.from(`openhack:${binding.tls.password}`).toString("base64")}` };
    for (const path of ["/", "/assets/app.js", "/api/settings", "/api/health"]) {
      const response = await request(path);
      expect(response.status).toBe(401);
      expect(response.headers.get("WWW-Authenticate")).toBe('Basic realm="OpenHack"');
    }
    expect((await request("/api/settings", { headers: { Authorization: "Basic invalid" } })).status).toBe(401);
    expect((await request("/api/settings", { headers: authorization })).status).toBe(200);
    if (interfaceIp) {
      const interfaceUrl = `https://${interfaceIp}:${port}`;
      expect((await request("/api/settings", {}, interfaceUrl)).status).toBe(401);
      expect((await request("/api/settings", { headers: authorization }, interfaceUrl)).status).toBe(200);
    }
    const lifecycle = JSON.parse(await readFile(join(home, `dashboard-${port}.json`), "utf8"));
    expect((await request("/api/settings", { headers: { "X-OpenHack-Token": lifecycle.token } })).status).toBe(401);
    const rejectedHeaders: Record<string, string>[] = [
      { Host: `attacker.example:${port}` }, { Origin: `https://localhost:${port}` },
      { Origin: `http://127.0.0.1:${port}` }, { "Sec-Fetch-Site": "cross-site" },
    ];
    for (const headers of rejectedHeaders) {
      expect((await request("/api/settings", { headers: { ...authorization, ...headers } })).status).toBe(403);
    }
    expect((await cli(["dashboard", "start", "--host", "127.0.0.1", "--no-open"])).stderr).toContain("Stop the running dashboard");
    const mutation = { method: "PATCH", body: JSON.stringify({ workers: 3 }) };
    expect((await request("/api/settings", { ...mutation, headers: { ...authorization, "Content-Type": "application/json" } })).status).toBe(403);
    expect((await request("/api/settings", {
      ...mutation, headers: { ...authorization, Origin: url, "Content-Type": "application/json", "X-OpenHack-Client": "dashboard" },
    })).status).toBe(200);
    expect((await cli(["dashboard", "stop"])).code).toBe(0);
    expect((await cli(["--no-open"])).stdout).toContain(url);
    expect((await request("/api/settings", { headers: authorization })).status).toBe(200);
    expect((await request("/api/health")).status).toBe(401);
  } finally {
    await cli(["dashboard", "stop"]);
    await rm(home, { recursive: true, force: true });
  }
}, 30_000);
