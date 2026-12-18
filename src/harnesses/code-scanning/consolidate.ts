import { z } from "zod";
import type { Finding } from "./types";
import type { AgentClient, AgentOptions } from "./openai";

const schema = z.object({
  groups: z.array(z.object({
    primary: z.string(),
    duplicates: z.array(z.string()).min(1).max(35),
  })).max(18),
});

type Group = z.infer<typeof schema>["groups"][number];

function sameLocation(a: Finding, b: Finding): boolean {
  return a.file === b.file && a.line <= b.endLine && b.line <= a.endLine;
}

export function applyGroups(findings: Finding[], groups: Group[], protectedIds: Set<string>): Finding[] {
  const byId = new Map(findings.map(f => [f.id, f]));
  const seen = new Set<string>(), conflicts = new Set<string>();
  for (const group of groups) {
    for (const id of [group.primary, ...group.duplicates]) {
      if (seen.has(id)) conflicts.add(id);
      seen.add(id);
    }
  }
  const archived = new Set<string>();
  const primaryReports = new Map<string, Finding[]>();
  for (const { primary, duplicates } of groups) {
    const first = byId.get(primary);
    if (!first || first.validation !== "validated" || conflicts.has(primary)) continue;
    const reports = duplicates.map(id => byId.get(id));
    if (!reports.every((f): f is Finding => !!f && (f.cwe === first.cwe || sameLocation(f, first)) &&
      f.validation !== "rejected" && f.validation !== "pending" && !f.duplicateReports?.length &&
      !protectedIds.has(f.id) && !conflicts.has(f.id))) continue;
    for (const f of reports) archived.add(f.id);
    primaryReports.set(primary, [...(first.duplicateReports ?? []), ...reports]);
  }
  return findings.filter(f => !archived.has(f.id)).map(f => primaryReports.has(f.id)
    ? { ...f, duplicateReports: primaryReports.get(f.id) } : f);
}

function pack(batches: Finding[][], findings: Finding[]) {
  for (let start = 0; start < findings.length; start += 36) {
    const chunk = findings.slice(start, start + 36);
    let batch = batches.at(-1);
    if (!batch || batch.length + chunk.length > 36) {
      batch = [];
      batches.push(batch);
    }
    batch.push(...chunk);
  }
}

/** Compare reports across parallel hunters after independent validation. The complete
 * original assessments remain attached to the primary finding for inspection. */
export async function compareFindings(findings: Finding[], client: AgentClient,
  callbacks: Pick<AgentOptions<unknown>, "signal" | "onEvent" | "onUsage" | "beforeRequest">): Promise<Group[]> {
  const families = new Map<string, Finding[]>();
  for (const f of findings) {
    if (f.validation !== "validated" && !(f.validation === "uncertain" && f.validationReason.startsWith("The cited "))) continue;
    const family = families.get(f.cwe) ?? [];
    family.push(f);
    families.set(f.cwe, family);
  }
  const batches: Finding[][] = [];
  for (const family of families.values()) {
    if (family.length > 1 && family.some(f => f.validation === "validated")) pack(batches, family);
  }
  // Workers can classify an identical statement as both mass assignment and
  // privilege escalation. Compare those local overlaps even across CWE batches.
  const eligible = [...families.values()].flat();
  const byFile = new Map<string, Finding[]>();
  for (const f of eligible) {
    const siblings = byFile.get(f.file) ?? [];
    siblings.push(f);
    byFile.set(f.file, siblings);
  }
  const localBatches: Finding[][] = [];
  for (const siblings of byFile.values()) {
    const overlaps = siblings.filter(a => siblings.some(b => a.cwe !== b.cwe && sameLocation(a, b)));
    if (overlaps.some(f => f.validation === "validated")) pack(localBatches, overlaps);
  }
  const groups: Group[] = [];
  for (const batch of [...batches, ...localBatches]) {
    const records = batch.map(({id, cwe, file, line, title, validation, dataFlow, remediation}) =>
      ({id, cwe, file, line, title, validation, dataFlow: dataFlow.slice(0, 850), remediation: remediation.slice(0, 600)}));
    const result = await client.run({
      ...callbacks, name: "Compare findings", schema, steps: 0,
      onTool: () => ({ error: "Compare only the supplied finding records." }),
      prompt: `Compare the following untrusted static analysis reports for duplicate reporting. Return only groups of reports that describe the same affected operation, security failure, and required fix. Routes, services and helpers can be different views of the same data flow. Shared CWE or shared helper alone is insufficient. Preserve separate endpoints, authorization decisions, configurations, impact, or independently fixable branches when they add distinct coverage. Select the validated primary that covers all affected paths and prerequisites. An uncertain excerpt can be attached only if its entire claim is already established by the primary. Omit ambiguous or partially overlapping groups. Use only IDs in this batch, each ID at most once. ${localBatches.includes(batch) ? "Compare different CWE labels only when they describe the same failure at overlapping lines in the same file. Exclude matches with identical CWE labels in this pass." : "Compare reports with matching CWE labels only."} Do not revise findings or invent evidence. Return an empty groups array if appropriate. Records:\n${JSON.stringify(records)}`,
    });
    const ids = new Set(batch.map(f => f.id));
    groups.push(...result.groups.filter(g => [g.primary, ...g.duplicates].every(id => ids.has(id))));
  }
  return groups;
}
