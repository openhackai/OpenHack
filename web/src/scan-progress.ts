import type { Report } from "../../src/shared/contracts";

export type Task = NonNullable<Report["execution"]>["tasks"][number];
export type Tone = "running" | "success" | "danger" | "warning" | "muted" | "plain";

/** One stage per role, in the order a scan works through them. */
export const STAGES: { role: Task["role"]; label: string }[] = [
  { role: "planner", label: "Recon" },
  { role: "research", label: "Source hunter" },
  { role: "advocate", label: "Advocate" },
  { role: "validator", label: "Validator" },
  { role: "judge", label: "Judge" },
  { role: "proof", label: "Proof writer" },
];

const DONE: Task["state"][] = ["complete", "limited", "failed"];
export const isDone = (task: Task) => DONE.includes(task.state);

export function stageStatus(tasks: Task[], scanning: boolean): { label: string; tone: Tone } {
  if (!tasks.length) return { label: scanning ? "Queued" : "Not run", tone: "muted" };
  if (tasks.some((task) => task.state === "running")) return { label: "Running", tone: "running" };
  if (tasks.some((task) => task.state === "failed")) {
    if (tasks.some((task) => task.state === "queued")) return { label: "In progress", tone: "running" };
    return tasks.some((task) => task.state === "complete" || task.state === "limited")
      ? { label: "Partial", tone: "warning" }
      : { label: "Failed", tone: "danger" };
  }
  if (tasks.every(isDone))
    return tasks.some((task) => task.state === "limited") ? { label: "Incomplete", tone: "warning" } : { label: "Done", tone: "success" };
  if (tasks.some(isDone)) return { label: "In progress", tone: "running" };
  return { label: "Queued", tone: "muted" };
}

/** Every result a task can show, with its colour. */
export const RESULT_TONES = {
  Running: "running", Queued: "muted", Blocked: "muted", Done: "plain", Validated: "plain",
  Rejected: "danger", Uncertain: "muted", Unreviewed: "warning", Failed: "danger",
} satisfies Record<string, Tone>;
export type Result = keyof typeof RESULT_TONES;

/** What a task came to: a reviewer's verdict once it has one, otherwise where the task is. */
export function taskResult(task: Task): Result {
  switch (task.state) {
    case "running": return "Running";
    case "queued": return "Queued";
    case "blocked": return "Blocked";
    case "failed": return "Failed";
    case "limited": return "Unreviewed";
  }
  switch (task.verdict?.verdict) {
    case "validated": return "Validated";
    case "rejected": return "Rejected";
    case "uncertain": return "Uncertain";
    default: return "Done";
  }
}

/** Agent seconds spent on a task. A running task's own total is only saved when it stops, so count from its last start. */
export function taskSeconds(task: Task, now = Date.now()) {
  if (task.state !== "running") return task.elapsed;
  const started = task.trace.findLast((event) => event.text.startsWith("Started "));
  return task.elapsed + (started ? Math.max(0, Math.floor((now - Date.parse(started.at)) / 1000)) : 0);
}

/** What a task is about: the finding under review, or the source it reads. */
export function taskSubject(task: Task, titles: ReadonlyMap<string, string>): { title: string; source: string } {
  const title = (task.candidate && titles.get(task.candidate)) || task.title;
  const source = task.scope.length > 1 ? `${task.scope.length} files` : task.scope[0] ?? "";
  return { title, source };
}

const rank = (task: Task) => task.state === "running" ? 0 : task.state === "failed" ? 1 : isDone(task) ? 3 : 2;
/** Running first, then anything that failed, then what is waiting, then finished work. */
export const orderTasks = (tasks: Task[]) => [...tasks].sort((a, b) => rank(a) - rank(b));

const ACTORS: Record<string, string> = {
  advocate: "Advocate", validator: "Validator", judge: "Judge", proof: "Proof writer", scope: "Source hunter", recover: "Source hunter",
};
/** An activity message with agent and finding ids replaced by the names used in the table. */
export function readableActivity(message: string, titles: ReadonlyMap<string, string>) {
  return message
    .replace(/^(advocate|validator|judge|proof|scope|recover)-[^\s:]+: /, (_, actor: string) => `${ACTORS[actor]}: `)
    .replace(/^coordinator: /, "")
    .replace(/\b[0-9a-f]{12}\b/g, (id) => titles.get(id) ?? id);
}
