import { describe, expect, test } from "bun:test";
import { assertInScope, createScopeConfig, isRestrictedIp, ScopeViolationError } from "../src/core/scope";
import { isLocalHost, localTargetError } from "../src/shared/pentest";

describe("pentest target scope isolation", () => {
  test("blocks RFC 1918, loopback, link-local, CGNAT, metadata and IPv6 equivalents", () => {
    for (const ip of ["127.0.0.1", "10.0.0.5", "172.16.0.1", "192.168.1.10", "169.254.169.254", "100.64.0.1", "::1", "fe80::1", "fc00::1", "fd12::1", "::ffff:7f00:1", "not-an-ip"]) {
      expect(isRestrictedIp(ip)).toBe(true);
    }
    expect(isRestrictedIp("93.184.216.34")).toBe(false);
    expect(isRestrictedIp("8.8.8.8")).toBe(false);
  });

  test("rejects private targets unless allowLocalTargets is true", async () => {
    await expect(createScopeConfig(["http://127.0.0.1:8080"], false)).rejects.toThrow(ScopeViolationError);
    const local = await createScopeConfig(["http://127.0.0.1:8080"], true);
    await expect(assertInScope("http://127.0.0.1:8080/api/login", local)).resolves.toBeUndefined();
  });

  test("blocks out-of-scope domains and metadata pivots", async () => {
    const scope = await createScopeConfig(["https://93.184.216.34"], false);
    await expect(assertInScope("https://93.184.216.34/admin", scope)).resolves.toBeUndefined();
    await expect(assertInScope("http://169.254.169.254/latest/meta-data/", scope)).rejects.toThrow(ScopeViolationError);
    await expect(assertInScope("https://evil.example.com", scope)).rejects.toThrow(ScopeViolationError);
  });

  test("local target rule helper mirrors the engine's check", () => {
    expect(isLocalHost("http://localhost:3000")).toBe(true);
    expect(isLocalHost("http://169.254.169.254")).toBe(true);
    expect(isLocalHost("https://app.example.com")).toBe(false);
    expect(localTargetError("http://127.0.0.1:8080", [], false)).toContain("Allow local targets");
    expect(localTargetError("http://127.0.0.1:8080", [], true)).toBeUndefined();
    expect(localTargetError("https://app.example.com", [], false)).toBeUndefined();
  });
});
