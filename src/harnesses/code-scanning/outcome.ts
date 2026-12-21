import type { Report } from "./types";
import { coverageSummary } from "./coverage";

export const unfinishedAgentsMessage = "Partial findings are saved; resume retries unfinished tasks.";

/**
 * How many times OpenHack will automatically resume a scan that finished partial before it stops and leaves the result
 * for the user. A spend-limit pause is never auto-resumed (that would defeat the limit); a manual resume starts over.
 */
export const AUTO_RESUME_LIMIT = 3;

/**
 * Whether OpenHack should automatically resume this just-finished scan. Only a partial result is retried, and only for a
 * cause resuming can clear — a failed agent, incomplete coverage or an unfinished duplicate comparison. A spend-limit
 * pause is never resumed, and no scan is resumed past AUTO_RESUME_LIMIT attempts, so one that cannot finish stops.
 */
export function shouldAutoResume(report: Report): boolean {
  if (report.state !== "partial" || report.paused?.reason === "spend" || (report.autoResumeAttempts ?? 0) >= AUTO_RESUME_LIMIT) return false;
  const tasks = report.execution?.tasks ?? [];
  const coverage = coverageSummary(report);
  return tasks.some(task => task.state === "failed" || task.state === "queued")
    || coverage.limited > 0 || coverage.completed < coverage.planned
    || report.phase === "Finding comparison incomplete";
}

/** Recon alone is not a completed source review. Keep total review failures as failed. */
export function hasReviewResults(report: Report): boolean {
  return report.findings.length > 0 || !!report.execution?.tasks.some(task =>
    task.role !== "planner" && (task.state === "complete" || task.state === "limited"));
}

/** Older harness versions marked a finished run failed if any individual agent failed. */
export function normalizeSavedOutcome(report: Report): Report {
  if (report.state === "failed" && report.finishedAt &&
      report.error?.endsWith(unfinishedAgentsMessage) &&
      report.execution?.tasks.some(task => task.state === "failed") && hasReviewResults(report)) {
    return { ...report, state: "partial", phase: "Review finished · some agents failed" };
  }
  return report;
}
