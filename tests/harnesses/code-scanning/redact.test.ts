import { expect, test } from "bun:test";
import { redactSecrets } from "../../../src/harnesses/code-scanning/redact";

test("high-confidence credentials are replaced without moving line numbers", () => {
  const source = [
    "const aws = 'AKIA1234567890ABCDEF';",
    "const token = 'ghp_" + "a".repeat(36) + "';",
    "const url = 'https://user:hunter2secret@example.com/path';",
    "const key = \"api_key\": \"0123456789abcdef\";",
    "const normal = 'sk-test-key';",
  ].join("\n");
  const out = redactSecrets(source);
  expect(out).not.toContain("AKIA1234567890ABCDEF");
  expect(out).not.toContain("ghp_");
  expect(out).not.toContain("hunter2secret");
  expect(out).not.toContain("0123456789abcdef");
  expect(out).toContain("sk-test-key");
  expect(out.split("\n")).toHaveLength(source.split("\n").length);
});

test("a private key block is collapsed to a marker with the same line count", () => {
  const source = "before\n-----BEGIN RSA PRIVATE KEY-----\nAAAA\nBBBB\n-----END RSA PRIVATE KEY-----\nafter\n";
  const out = redactSecrets(source);
  expect(out).toContain("[REDACTED PRIVATE KEY]");
  expect(out).not.toContain("AAAA");
  expect(out.split("\n")).toHaveLength(source.split("\n").length);
});
