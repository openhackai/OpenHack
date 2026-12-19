import { randomBytes } from "node:crypto";
import { join, resolve } from "node:path";
import { z } from "zod";
import { atomicJson, isMissing, readRegular, regularDirectory } from "../core/files";
import { dashboardConnectHost, dashboardHost, defaultDashboardHost, hostAuthority, isLoopbackHost } from "../server/binding";

const bindingSchema = z.object({
  host: z.string().transform(dashboardHost),
  tls: z.object({
    cert: z.string(),
    key: z.string(),
    ca: z.string().optional(),
    password: z.string().regex(/^[a-f0-9]{64}$/),
  }).strict().optional(),
}).strict().refine(binding => Boolean(binding.tls) === !isLoopbackHost(binding.host));

export type DashboardBinding = z.infer<typeof bindingSchema>;
const bindingPath = (home: string, port: number) => join(home, `dashboard-${port}.binding.json`);

export async function readDashboardBinding(home: string, port: number): Promise<DashboardBinding | undefined> {
  try {
    await regularDirectory(home);
    return bindingSchema.parse(JSON.parse(await readRegular(bindingPath(home, port), 32 * 1024)));
  } catch (error) {
    if (!isMissing(error)) throw new Error("Could not read the saved dashboard binding.");
  }
}

export function launchBinding(host: string, saved?: DashboardBinding): DashboardBinding {
  if (isLoopbackHost(host)) return { host };
  const cert = process.env.OPENHACK_DASHBOARD_TLS_CERT;
  const key = process.env.OPENHACK_DASHBOARD_TLS_KEY;
  const ca = process.env.OPENHACK_DASHBOARD_TLS_CA;
  if (cert === undefined && key === undefined && ca === undefined && saved?.tls) return { host, tls: saved.tls };
  if (!cert || !key) throw new Error("Set OPENHACK_DASHBOARD_TLS_CERT and OPENHACK_DASHBOARD_TLS_KEY to PEM file paths for a non-loopback dashboard.");
  return { host, tls: { cert: resolve(cert), key: resolve(key), ...(ca ? { ca: resolve(ca) } : {}), password: saved?.tls?.password ?? randomBytes(32).toString("hex") } };
}

export async function saveDashboardBinding(home: string, port: number, binding: DashboardBinding): Promise<void> {
  await atomicJson(bindingPath(home, port), binding);
}

export function selectedDashboardHost(flag?: string): string | undefined {
  const value = flag ?? process.env.OPENHACK_HOST;
  return value === undefined ? undefined : dashboardHost(value);
}

export function dashboardUrl(port: number, host = defaultDashboardHost): string {
  return `${isLoopbackHost(host) ? "http" : "https"}://${hostAuthority(dashboardConnectHost(host), port)}`;
}

export function dashboardFetch(path: string, port: number, binding: DashboardBinding, init: RequestInit = {}) {
  return fetch(`${dashboardUrl(port, binding.host)}${path}`, {
    ...init, redirect: "error", proxy: "",
    ...(binding.tls ? { tls: { rejectUnauthorized: true, ...(binding.tls.ca ? { ca: Bun.file(binding.tls.ca) } : {}) } } : {}),
  });
}
