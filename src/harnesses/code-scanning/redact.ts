/**
 * Redacts high-confidence credentials from the source snapshot before any
 * excerpt reaches a model. The snapshot is changed at read time only (bytes on
 * disk are untouched); line numbers and evidence checks stay consistent because
 * every consumer sees the same redacted text.
 */

const INLINE_RULES: readonly [RegExp, string][] = [
  [/\bAKIA[0-9A-Z]{16}\b/g, "[REDACTED AWS KEY]"],
  [/\bASIA[0-9A-Z]{16}\b/g, "[REDACTED AWS KEY]"],
  [/\bgithub_pat_[A-Za-z0-9_]{20,}\b/g, "[REDACTED GITHUB TOKEN]"],
  [/\bgh[pousr]_[A-Za-z0-9]{30,}\b/g, "[REDACTED GITHUB TOKEN]"],
  [/\bsk-ant-[A-Za-z0-9_-]{20,}\b/g, "[REDACTED API KEY]"],
  [/\bsk-(?:proj-|live-|test-)?[A-Za-z0-9_-]{24,}\b/g, "[REDACTED API KEY]"],
  [/\b[rs]k_live_[A-Za-z0-9]{16,}\b/g, "[REDACTED API KEY]"],
  [/\b[rs]k_test_[A-Za-z0-9]{16,}\b/g, "[REDACTED API KEY]"],
  [/\bxox[baprs]-[A-Za-z0-9-]{10,}\b/g, "[REDACTED SLACK TOKEN]"],
  [/\bAIza[0-9A-Za-z_-]{35}\b/g, "[REDACTED GOOGLE KEY]"],
  [/\beyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\b/g, "[REDACTED JWT]"],
  [/\b(Bearer\s+)[A-Za-z0-9._~+/=-]{24,}/gi, "$1[REDACTED]"],
  [/\b(password|passwd|secret|api[_-]?key|access[_-]?token|auth[_-]?token)(["']?\s*[:=]\s*["'])([^"'\n]{8,})(["'])/gi, "$1$2[REDACTED]$4"],
  [/\b([a-z][a-z0-9+.-]*:\/\/[^/\s:@]+:)([^/\s@]{4,})(@)/gi, "$1[REDACTED]$3"],
];

export function redactSecrets(source: string): string {
  let out = source.replace(
    /(-----BEGIN [A-Z0-9 ]*PRIVATE KEY-----)([\s\S]*?)(-----END [A-Z0-9 ]*PRIVATE KEY-----)/g,
    (_, begin: string, inner: string, end: string) => {
      const newlines = (inner.match(/\n/g) ?? []).length;
      return begin + "\n[REDACTED PRIVATE KEY]" + "\n".repeat(Math.max(0, newlines - 1)) + end;
    },
  );
  for (const [pattern, replacement] of INLINE_RULES) out = out.replace(pattern, replacement);
  return out;
}
