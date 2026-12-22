// Runs the test suite with LCOV coverage and fails when src/ line coverage drops below the floor.
// The dashboard (web/) is exercised by scripts/e2e_dashboard.py, not by unit tests, so it is not counted.
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const threshold = Number(process.argv[2] ?? process.env.OPENHACK_COVERAGE_MIN ?? "85");
if (!Number.isFinite(threshold) || threshold <= 0 || threshold > 100) {
  console.error("Coverage threshold must be a number from 1 to 100.");
  process.exit(2);
}
const dir = mkdtempSync(join(tmpdir(), "openhack-coverage-"));
try {
  const run = Bun.spawnSync(["bun", "test", "--timeout", "30000", "--coverage", "--coverage-reporter=lcov", `--coverage-dir=${dir}`], { stdout: "inherit", stderr: "inherit" });
  if (run.exitCode !== 0) {
    process.exitCode = run.exitCode ?? 1;
  } else {
    const lcov = readFileSync(join(dir, "lcov.info"), "utf8");
    let found = 0, hit = 0;
    for (const record of lcov.split("end_of_record")) {
      const file = /^SF:(.+)$/m.exec(record)?.[1]?.trim();
      if (!file?.startsWith("src/")) continue;
      found += Number(/^LF:(\d+)$/m.exec(record)?.[1] ?? 0);
      hit += Number(/^LH:(\d+)$/m.exec(record)?.[1] ?? 0);
    }
    if (!found) {
      console.error("No src/ coverage data was produced.");
      process.exitCode = 1;
    } else {
      const percent = (100 * hit) / found;
      const ok = percent >= threshold;
      console.log(`src line coverage: ${percent.toFixed(1)}% (${hit}/${found} lines), floor ${threshold}%`);
      process.exitCode = ok ? 0 : 1;
    }
  }
} finally {
  rmSync(dir, { recursive: true, force: true });
}
