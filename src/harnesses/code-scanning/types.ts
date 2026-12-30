import { z } from "zod";
import { providerIds, isCustomRef, type ProviderRef } from "../../shared/providers";

export const MAX_WORKERS = 100;
export const severities = ["critical", "high", "medium", "low"] as const;
export const statuses = ["open", "resolved", "dismissed"] as const;
/** Shared by every agent that assigns severity, so ratings are comparable. */
export const SEVERITY_RUBRIC = "Severity rubric. critical: an unauthenticated attacker, or any self-registered user, can execute code or commands, bypass authentication, take over other accounts, gain admin privileges, or read, modify or delete other users' data or arbitrary server files. high: the same kinds of impact but needing a meaningful precondition (a privileged account, victim interaction such as stored XSS, a non-default configuration), or exposure of secrets or credentials. medium: impact limited in scope, such as partial data disclosure, SSRF without shown internal reach, CSRF, open redirect or business-logic abuse with bounded loss. low: hardening and defense-in-depth gaps with little direct impact. Rate the realistic impact if exploited from the source; do not lower severity only because exploitation was not run.";
export const candidateSchema = z.object({
  title: z.string().min(1).max(180), severity: z.enum(severities),
  cwe: z.string().regex(/^CWE-\d+$/), file: z.string().min(1).max(500),
  line: z.number().int().positive(), endLine: z.number().int().positive(),
  summary: z.string().min(1).max(5000), evidence: z.string().min(1).max(6000),
  dataFlow: z.string().min(1).max(5000), impact: z.string().min(1).max(3000),
  remediation: z.string().min(1).max(5000),
});
export const reconSchema = z.object({
  overview: z.string().max(6000), stack: z.array(z.string()).max(30),
  entryPoints: z.array(z.string()).max(40), trustBoundaries: z.array(z.string()).max(30),
  risks: z.array(z.string()).max(12),
});
export const huntSchema = z.object({ findings: z.array(candidateSchema).max(12) });
/**
 * Whether a reviewed segment's defect reached the findings: "none" (no defect),
 * "reported" (in findings, or an existing candidate covers it) or "unreported"
 * (the reason describes a defect that is not in findings). An unreported
 * defect sends the segment to a recovery agent that files it.
 */
export const reviewDefects = ["none", "reported", "unreported"] as const;
const segmentReviewSchema = z.object({ key: z.string(), status: z.enum(["reviewed", "unreviewed"]), reason: z.string().min(1).max(1500) });
/** What a research agent returns. `defect` is required of the model. */
export const sourceReviewSchema = huntSchema.extend({
  reviews: z.array(segmentReviewSchema.extend({ defect: z.enum(reviewDefects) })).max(32),
});
/** Reviews as stored; checkpoints written before `defect` existed lack it. */
const storedReviewsSchema = z.array(segmentReviewSchema.extend({ defect: z.enum(reviewDefects).optional() })).max(32);
export const verdictSchema = z.object({
  verdict: z.enum(["validated", "rejected", "uncertain"]),
  reason: z.string().min(1).max(5000), severity: z.enum(severities),
});
export const pocLanguages = ["bash", "python", "javascript", "http"] as const;
/** What the proof-of-concept agent returns for one confirmed finding. */
export const proofSchema = z.object({
  possible: z.boolean(), reason: z.string().max(1500), language: z.enum(pocLanguages),
  prerequisites: z.string().max(1500), script: z.string().max(10000), expected: z.string().max(1500),
});
/**
 * A proof of concept written from the source for a confirmed finding. OpenHack
 * never runs it: a scan reads code and has no running target. "unavailable"
 * says why none was written.
 */
export const pocSchema = z.object({
  status: z.enum(["written", "unavailable"]), language: z.enum(pocLanguages).optional(),
  script: z.string().max(10000).optional(), prerequisites: z.string().max(1500).optional(),
  expected: z.string().max(1500).optional(), reason: z.string().max(1500).optional(),
  // What a check of the script found that the reader should look at before running it.
  warnings: z.array(z.string().max(300)).max(8).optional(),
});
export type ProofOfConcept = z.infer<typeof pocSchema>;
const reviewedCandidateSchema = candidateSchema.extend({
  id: z.string(), validation: z.enum(["pending", "validated", "rejected", "uncertain"]), validationReason: z.string(),
  poc: pocSchema.optional(),
});
export const findingSchema = reviewedCandidateSchema.extend({
  duplicateReports: z.array(reviewedCandidateSchema).optional(),
});
export const triageSchema = z.object({ status: z.enum(statuses), note: z.string().max(10000), updatedAt: z.string() });
export const agentEventSchema = z.object({ at: z.string(), actor: z.string(), text: z.string(), tone: z.enum(["success", "warning", "danger"]).optional() });
export const sourceSegmentSchema = z.object({ path: z.string(), from: z.number(), to: z.number(), start: z.number(), end: z.number() });
export type SourceSegment = z.infer<typeof sourceSegmentSchema>;
export const scanRoles = ["planner", "research", "advocate", "validator", "judge", "proof"] as const;
export type ScanRole = typeof scanRoles[number];
export const scanModelChoiceSchema = z.object({
  provider: z.string().refine(v => (providerIds as readonly string[]).includes(v) || isCustomRef(v), "Unknown provider.").transform(v => v as ProviderRef),
  model: z.string().trim().min(1).max(200),
}).strict();
export const scanRoleModelsSchema = z.object({
  planner: scanModelChoiceSchema.optional(),
  research: scanModelChoiceSchema.optional(),
  advocate: scanModelChoiceSchema.optional(),
  validator: scanModelChoiceSchema.optional(),
  judge: scanModelChoiceSchema.optional(),
  proof: scanModelChoiceSchema.optional(),
}).strict();
export type ScanRoleModels = z.infer<typeof scanRoleModelsSchema>;
/** The role choices in force: once the fallback is used it reviews source, and nothing else changes provider. */
export const activeRoleModels = (report: Pick<Report, "roleModels" | "fallback" | "fallbackUsed">): ScanRoleModels =>
  report.fallbackUsed && report.fallback ? {...report.roleModels, research: scanModelChoiceSchema.parse(report.fallback)} : report.roleModels ?? {};
export const agentTaskSchema = z.object({
  id: z.string(), role: z.enum(scanRoles), title: z.string(), scope: z.array(z.string()),
  state: z.enum(["queued", "running", "complete", "failed", "blocked", "limited"]), elapsed: z.number(), duration: z.number(), files: z.number(),
  provider: z.string().optional(), model: z.string().optional(),
  candidate: z.string().optional(), results: z.array(z.number()), trace: z.array(agentEventSchema),
  instruction: z.string().optional(), findingIds: z.array(z.string()).optional(), verdict: verdictSchema.optional(),
  segments: z.array(sourceSegmentSchema).optional(), stopReason: z.enum(["completed", "tool_limit"]).optional(),
  reviews: storedReviewsSchema.optional(), recoveryOf: z.string().optional(), recovered: z.boolean().optional(),
});
export type AgentTask = z.infer<typeof agentTaskSchema>;
export type AgentEvent = z.infer<typeof agentEventSchema>;
export const degradationStages = ["poc_unavailable", "verdict_downgraded", "research_recovery", "rate_limit_backoff", "consolidation_unavailable"] as const;
export const degradationStageSchema = z.enum(degradationStages);
export const degradationRecordSchema = z.object({
  at: z.string(),
  stage: degradationStageSchema,
  taskId: z.string().min(1).max(120),
  summary: z.string().min(1).max(300),
  count: z.number().int().nonnegative().optional(),
  slots: z.number().int().positive().optional(),
  retry: z.number().int().positive().optional(),
});
export type DegradationStage = z.infer<typeof degradationStageSchema>;
export type DegradationRecord = z.infer<typeof degradationRecordSchema>;
export const executionSchema = z.object({
  version: z.literal(1), workers: z.number().int().min(1).max(MAX_WORKERS), steps: z.number().int().min(1).max(30),
  context: z.string(), reasoning: z.enum(["none", "minimal", "low", "medium", "high", "xhigh"]).optional(),
  sourceHash: z.string().optional(), paused: z.boolean(), elapsed: z.number(), cached: z.number(),
  tasks: z.array(agentTaskSchema), events: z.array(agentEventSchema),
  degradations: z.array(degradationRecordSchema).max(500).optional(),
  planVersion: z.literal(2).optional(),
});
export const reportSchema = z.object({
  provider: z.string().refine(v => (providerIds as readonly string[]).includes(v) || isCustomRef(v)).optional(),
  /** Only explicit per-role model choices; omitted roles use the scan's model. */
  roleModels: scanRoleModelsSchema.optional(),
  /** Optional user-selected model used once if the primary model declines source review. */
  fallback: z.object({provider: z.string().refine(v => (providerIds as readonly string[]).includes(v) || isCustomRef(v)), model: z.string().min(1).max(200)}).strict().optional(),
  fallbackUsed: z.boolean().optional(),
  version: z.literal(1), id: z.string(), project: z.string(), root: z.string(), model: z.string(),
  startedAt: z.string(), finishedAt: z.string().optional(),
  state: z.enum(["running", "complete", "cancelled", "failed", "partial"]), phase: z.string(), error: z.string().optional(),
  /** Set while the scan is paused at a limit; Resume clears it and continues. */
  paused: z.discriminatedUnion("reason", [
    z.object({ reason: z.literal("spend"), limitUsd: z.number() }),
    z.object({ reason: z.literal("credits"), billingSetup: z.boolean().optional() }),
  ]).optional(),
  /** Temporary provider backoff; the scan remains active and retries at this time. */
  providerWait: z.object({ reason: z.enum(["rate_limit", "in_flight", "payment_check"]), retryAt: z.string(), agents: z.number().int().positive() }).optional(),
  /**
   * How many times OpenHack has automatically resumed this scan to clear a partial result (never a spend-limit pause).
   * Bounded by AUTO_RESUME_LIMIT so a scan that cannot finish does not retry forever; a manual resume clears it.
   */
  autoResumeAttempts: z.number().int().nonnegative().optional(),
  /** Estimated spend since the last manual start or Resume; automatic retries share this allowance. */
  autoResumeSpentUsd: z.number().nonnegative().optional(),
  inventory: z.object({ files: z.number(), bytes: z.number(), skipped: z.number(), limited: z.boolean(), omissions: z.array(z.object({path:z.string(),reason:z.string()})).optional() }),
  readFiles: z.array(z.string()), recon: reconSchema.optional(), findings: z.array(findingSchema),
  /**
   * `costUsd` is the estimated model spend across every run of this scan, from the
   * model's published prices. It is absent where no price is known (subscription
   * CLIs, unpriced models) and on scans saved before it was recorded.
   */
  usage: z.object({ input: z.number(), output: z.number(), requests: z.number(), costUsd: z.number().nonnegative().optional() }),
  events: z.array(z.object({ at: z.string(), message: z.string() })),
  execution: executionSchema.optional(),
});
export type Candidate = z.infer<typeof candidateSchema>;
export type Finding = z.infer<typeof findingSchema>;
export type Report = z.infer<typeof reportSchema>;
export type Triage = z.infer<typeof triageSchema>;
export type Status = typeof statuses[number];
export type Severity = typeof severities[number];
export type TriageMap = Record<string, Triage>;
export const rank = (s: Severity) => severities.indexOf(s);
export const stateFor = (id: string, triage: TriageMap): Triage => triage[id] ?? { status: "open", note: "", updatedAt: "" };
