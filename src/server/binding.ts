import { isIP } from "node:net";
import { networkInterfaces } from "node:os";

export const defaultDashboardHost = "127.0.0.1";

export function dashboardHost(value: string): string {
  // Use numeric addresses so both binding and the Host allowlist are independent of DNS.
  if (value === "localhost") return defaultDashboardHost;
  if (isIP(value) === 4) return value;
  if (isIP(value) === 6 && !value.includes("%")) return new URL(`http://[${value}]`).hostname.slice(1, -1);
  throw new Error("Dashboard host must be an IPv4 or IPv6 address, or localhost.");
}

export function isLoopbackHost(host: string): boolean {
  return host === "::1" || (isIP(host) === 4 && host.startsWith("127."));
}

export function dashboardConnectHost(host: string): string {
  if (host === "0.0.0.0") return defaultDashboardHost;
  if (host === "::") return "::1";
  return host;
}

export function hostAuthority(host: string, port: number): string {
  return `${isIP(host) === 6 ? `[${host}]` : host}:${port}`;
}

function interfaceHosts(): string[] {
  return Object.values(networkInterfaces()).flatMap(interfaces =>
    (interfaces ?? []).filter(entry => !entry.address.includes("%")).map(entry => dashboardHost(entry.address)));
}

export function isLocalDashboardHost(host: string): boolean {
  return isLoopbackHost(dashboardConnectHost(host)) || interfaceHosts().includes(host);
}

export function dashboardAuthorities(host: string, port: number, protocol: "http" | "https"): Set<string> {
  const names = [dashboardConnectHost(host)];
  if (host === defaultDashboardHost || host === "0.0.0.0" || host === "::1" || host === "::") names.push("localhost");
  if (host === "0.0.0.0" || host === "::") {
    names.push(...interfaceHosts().filter(address => host === "::" || isIP(address) === 4));
  }
  const authorities = names.map(name => hostAuthority(name, port));
  if (port === (protocol === "https" ? 443 : 80)) {
    for (const authority of [...authorities]) authorities.push(authority.slice(0, -(String(port).length + 1)));
  }
  return new Set(authorities);
}
