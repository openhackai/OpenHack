/** Scores reported findings against labelled expectations (file + CWE). */
export interface ExpectedFinding { file: string; cwe: string; title?: string }
export interface ReportedFinding { file?: string; cwe?: string; title?: string; severity?: string }
export interface Evaluation {
  expected: number;
  reported: number;
  matched: number;
  missed: ExpectedFinding[];
  falsePositives: ReportedFinding[];
  precision: number;
  recall: number;
  f1: number;
}

const normalizeCwe = (value: unknown) => String(value ?? "").trim().toUpperCase();
const normalizePath = (value: unknown) => String(value ?? "").trim().replaceAll("\\", "/").replace(/^\.\//, "");
const key = (file: unknown, cwe: unknown) => `${normalizePath(file)}\0${normalizeCwe(cwe)}`;

export function evaluateFindings(expected: readonly ExpectedFinding[], reported: readonly ReportedFinding[]): Evaluation {
  const remaining = new Map<string, ExpectedFinding[]>();
  for (const item of expected) {
    const id = key(item.file, item.cwe);
    remaining.set(id, [...(remaining.get(id) ?? []), item]);
  }
  const falsePositives: ReportedFinding[] = [];
  let matched = 0;
  for (const item of reported) {
    const id = key(item.file, item.cwe);
    const bucket = remaining.get(id);
    if (bucket && bucket.length) { bucket.pop(); matched++; }
    else falsePositives.push(item);
  }
  const missed = [...remaining.values()].flat();
  const precision = reported.length ? matched / reported.length : 0;
  const recall = expected.length ? matched / expected.length : 0;
  const f1 = precision + recall ? (2 * precision * recall) / (precision + recall) : 0;
  return {
    expected: expected.length, reported: reported.length, matched, missed, falsePositives,
    precision: round(precision), recall: round(recall), f1: round(f1),
  };
}
const round = (value: number) => Math.round(value * 1000) / 1000;
