import { lookup } from "node:dns/promises";
import net from "node:net";
import { isLocalHost, isRestrictedIp, type PentestEvent } from "../shared/pentest";

/**
 * Application-layer guard for pentest targets: only authorized hosts, never private, loopback or
 * metadata ranges unless the engagement explicitly allows local targets. The engine's egress
 * proxy and container network enforce the same rule inside the sandbox.
 */

export { isLocalHost, isRestrictedIp };

export interface ScopeConfig {
  allowedHosts: Set<string>;
  allowedIps: Set<string>;
  allowLocalTargets: boolean;
}

export class ScopeViolationError extends Error {
  constructor(
    public readonly target: string,
    public readonly reason: string,
  ) {
    super(`Scope violation blocked [${target}]: ${reason}`);
    this.name = "ScopeViolationError";
  }
}

const parseUrl = (raw: string): URL | undefined => {
  try { return new URL(raw.includes("://") ? raw : `http://${raw}`); } catch { return undefined; }
};

/** URL.hostname keeps IPv6 brackets ("[::1]"); scope and DNS work on the bare address. */
export const bareHost = (url: URL): string => url.hostname.toLowerCase().replace(/^\[|\]$/g, "");

/** Resolves every authorized target host and keeps its addresses; private/local targets need `allowLocalTargets`. */
export async function createScopeConfig(targetUrls: string[], allowLocalTargets = false): Promise<ScopeConfig> {
  const allowedHosts = new Set<string>();
  const allowedIps = new Set<string>();
  for (const raw of targetUrls) {
    const url = parseUrl(raw);
    if (!url) throw new ScopeViolationError(raw, "Malformed target URL or host");
    const hostname = bareHost(url);
    allowedHosts.add(hostname);
    if (net.isIP(hostname)) {
      if (!allowLocalTargets && isRestrictedIp(hostname)) throw new ScopeViolationError(hostname, "Private/local target requires --allow-local-targets");
      allowedIps.add(hostname);
      continue;
    }
    let records;
    try { records = await lookup(hostname, { all: true }); }
    catch (error) {
      if (allowLocalTargets || isLocalHost(hostname)) {
        throw new ScopeViolationError(hostname, `Target host could not be resolved: ${error instanceof Error ? error.message : "lookup failed"}`);
      }
      throw error;
    }
    for (const record of records) {
      if (!allowLocalTargets && isRestrictedIp(record.address)) {
        throw new ScopeViolationError(`${hostname} -> ${record.address}`, "Target resolves to private/local IP; pass --allow-local-targets to override");
      }
      allowedIps.add(record.address);
    }
  }
  return { allowedHosts, allowedIps, allowLocalTargets };
}

/** Throws ScopeViolationError unless `candidate` is one of the authorized hosts and still resolves inside the allowlist. */
export async function assertInScope(candidate: string, scope: ScopeConfig): Promise<void> {
  const url = parseUrl(candidate);
  if (!url) throw new ScopeViolationError(candidate, "Malformed target URL or host");
  const hostname = bareHost(url);
  if (!scope.allowedHosts.has(hostname) && !scope.allowedIps.has(hostname)) {
    throw new ScopeViolationError(candidate, "Host is not in the authorized target allowlist");
  }
  if (net.isIP(hostname)) {
    if (!scope.allowLocalTargets && isRestrictedIp(hostname)) throw new ScopeViolationError(hostname, "Restricted IP range blocked");
    return;
  }
  // Re-resolve at request time to prevent DNS rebinding into internal networks.
  const records = await lookup(hostname, { all: true });
  for (const record of records) {
    if (!scope.allowLocalTargets && isRestrictedIp(record.address)) {
      throw new ScopeViolationError(`${hostname} -> ${record.address}`, "DNS rebinding detected to restricted IP range");
    }
    if (!scope.allowedIps.has(record.address)) {
      throw new ScopeViolationError(`${hostname} -> ${record.address}`, "Resolved IP does not match authorized target IP set");
    }
  }
}

/**
 * Validates a URL before an HTTP request or tool call and follows redirects only inside scope.
 * Returns the final in-scope response; out-of-scope redirects throw ScopeViolationError.
 */
export async function fetchInScope(input: string, init: RequestInit & { maxRedirects?: number; fetch?: typeof fetch } = {}, scope: ScopeConfig): Promise<Response> {
  const { maxRedirects = 10, fetch: fetcher = fetch, ...rest } = init;
  let url = input;
  for (let hop = 0; hop <= maxRedirects; hop++) {
    await assertInScope(url, scope);
    const response = await fetcher(url, { ...rest, redirect: "manual" });
    if (![301, 302, 303, 307, 308].includes(response.status)) return response;
    const location = response.headers.get("location");
    if (!location) return response;
    const next = new URL(location, url).toString();
    await response.body?.cancel().catch(() => {});
    await assertInScope(next, scope);
    url = next;
  }
  throw new ScopeViolationError(url, `Too many redirects (more than ${maxRedirects})`);
}

/** A structured event for the run's audit log when the scope guard blocks a request. */
export function scopeBlockedEvent(error: ScopeViolationError): PentestEvent {
  return { at: new Date().toISOString(), event: "scope.blocked", target: error.target, reason: error.reason };
}
