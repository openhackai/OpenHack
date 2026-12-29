import { NoResults } from "./NoResults";
import { useMemo, useState } from "react";
import type { Report } from "../../../src/shared/contracts";
import { providerLabel, type ProviderRef } from "../../../src/shared/providers";
import { RESULT_TONES, STAGES, isDone, orderTasks, readableActivity, stageStatus, taskResult, taskSeconds, taskSubject, type Result, type Task, type Tone } from "../scan-progress";
import { ChevronRight } from "./nucleo-icons";
import { ProviderMark, useEndpoints } from "./provider-icons";
import { taskModel } from "./ScanProviders";
import { Select } from "./controls/Select";

/** Tasks listed in an open stage before "Show more". */
const PREVIEW = 8;

const seconds = (value: number) => value < 60 ? `${value}s` : `${Math.floor(value / 60)}m ${value % 60}s`;
const titlesOf = (scan: Report) => new Map(scan.findings.map((finding) => [finding.id, finding.title.replaceAll("`", "")]));

type Model = { provider: ProviderRef; model: string };
const modelKey = ({ provider, model }: Model) => `${provider}:${model}`;

/** The models a stage's tasks ran on, or the one chosen for it before it starts. */
function stageModels(scan: Report, role: Task["role"], tasks: Task[]): (Model | null)[] {
  if (!tasks.length) return [scan.roleModels?.[role] ?? { provider: (scan.provider ?? "openai") as ProviderRef, model: scan.model }];
  const seen = new Map<string, Model | null>();
  for (const task of tasks) {
    const choice = taskModel(scan, task);
    seen.set(choice ? modelKey(choice) : "", choice);
  }
  return [...seen.values()];
}

/** The one status mark on this page: stages, tasks and the status filter all use it. */
const StatusMark = ({ tone }: { tone: Tone | "any" }) => <i className={`status-mark tone-${tone}`} aria-hidden="true" />;

function TaskRows({ tasks, titles }: { tasks: Task[]; titles: ReadonlyMap<string, string> }) {
  const [all, setAll] = useState(false);
  const ordered = orderTasks(tasks);
  const shown = all ? ordered : ordered.slice(0, PREVIEW);
  return (
    <div className="progress-tasks">
      <ul>
        {shown.map((task) => {
          const { title, source } = taskSubject(task, titles);
          const result = taskResult(task);
          const waiting = task.state === "queued" || task.state === "blocked";
          return (
            <li key={task.id} className={waiting ? "is-waiting" : undefined}>
              <span className="progress-task-title" title={title}>{title}</span>
              <span className="progress-task-source" title={task.scope.join("\n")}>{source}</span>
              <span className={`progress-status progress-result tone-${RESULT_TONES[result]}`}><StatusMark tone={RESULT_TONES[result]} />{result}</span>
              <span className="progress-time">{waiting ? "–" : seconds(taskSeconds(task))}</span>
            </li>
          );
        })}
      </ul>
      {ordered.length > shown.length && (
        <button type="button" className="progress-more" onClick={() => setAll(true)}>Show {ordered.length - shown.length} more</button>
      )}
    </div>
  );
}

/** Every stage of a scan: its model, how far it is, and the tasks behind it. */
export function ScanProgress({ scan }: { scan: Report }) {
  const endpoints = useEndpoints();
  const [toggled, setToggled] = useState<Record<string, boolean>>({});
  const [status, setStatus] = useState<Result | "">("");
  const [model, setModel] = useState("");
  const tasks = scan.execution?.tasks ?? [];
  const titles = useMemo(() => titlesOf(scan), [scan]);
  const scanning = scan.state === "running";
  const done = tasks.filter(isDone).length;
  const running = tasks.filter((task) => task.state === "running").length;
  const percent = tasks.length ? Math.floor((done / tasks.length) * 100) : 0;

  const statuses = [...new Set([...tasks.map(taskResult), ...(status ? [status] : [])])].sort();
  const models = new Map<string, Model>();
  for (const task of tasks) {
    const choice = taskModel(scan, task);
    if (choice) models.set(modelKey(choice), choice);
  }
  const filtering = Boolean(status || model);
  const matches = (task: Task) => {
    if (status && taskResult(task) !== status) return false;
    if (!model) return true;
    const choice = taskModel(scan, task);
    return Boolean(choice && modelKey(choice) === model);
  };
  const stages = STAGES.map((stage) => {
    const own = tasks.filter((task) => task.role === stage.role);
    return { ...stage, tasks: own, listed: filtering ? own.filter(matches) : own };
  }).filter((stage) => filtering ? stage.listed.length : stage.tasks.length || scanning || scan.roleModels?.[stage.role]);

  return (
    <section className="progress-section" aria-label="Scan progress">
      <div className="progress-toolbar">
        {tasks.length > 0 && (
          <>
            <Select
              aria-label="Filter tasks by status"
              value={status}
              onValueChange={(value) => setStatus(value as Result | "")}
              options={[{ value: "", label: "All statuses", icon: <StatusMark tone="any" /> }, ...statuses.map((label) => ({
                // Done is green here, as in the Status column; in the task list it keeps the text colour.
                value: label, label, icon: <StatusMark tone={label === "Done" ? "success" : RESULT_TONES[label]} />,
              }))]}
            />
            <Select
              aria-label="Filter tasks by model"
              value={model}
              onValueChange={setModel}
              options={[{ value: "", label: "All models" }, ...[...models].map(([key, choice]) => ({
                value: key, label: choice.model, icon: <ProviderMark provider={choice.provider} endpoints={endpoints} size={14} />,
              }))]}
            />
          </>
        )}
        <span className="progress-phase">{running ? `${running} ${running === 1 ? "task" : "tasks"} running` : scan.phase}</span>
        {tasks.length > 0 && (
          <span className="progress-count" role="progressbar" aria-label="Tasks complete" aria-valuemin={0} aria-valuemax={100} aria-valuenow={percent}>
            {done}/{tasks.length} ({percent}%)
          </span>
        )}
      </div>
      {scan.inventory.limited && <p className="progress-note">Source inventory was limited; coverage is partial.</p>}
      {stages.length > 0 && (
        <div className={`progress-table ${scanning ? "is-scanning" : ""}`}>
          <div className="progress-row progress-labels" aria-hidden="true">
            <span>Stage</span><span>Model</span><span>Status</span>{scanning && <span>Running</span>}<span>Tasks</span><span>Agent time</span>
          </div>
          {stages.map((stage) => {
            const state = stageStatus(stage.tasks, scanning);
            const key = `${stage.role}${filtering ? ":filtered" : ""}`;
            const open = stage.listed.length > 0 && (toggled[key] ?? (filtering || state.tone === "running" || state.tone === "danger"));
            const active = stage.tasks.filter((task) => task.state === "running").length;
            const time = stage.tasks.reduce((sum, task) => sum + taskSeconds(task), 0);
            return (
              <div key={stage.role}>
                <button
                  type="button"
                  className="progress-row progress-stage"
                  aria-expanded={open}
                  disabled={!stage.listed.length}
                  onClick={() => setToggled({ ...toggled, [key]: !open })}
                >
                  <span className="progress-name"><ChevronRight size={12} />{stage.label}</span>
                  <span className="progress-models">
                    {stageModels(scan, stage.role, stage.tasks).map((choice) => choice ? (
                      <span key={modelKey(choice)} title={`${providerLabel(choice.provider, endpoints)} · ${choice.model}`}>
                        <ProviderMark provider={choice.provider} endpoints={endpoints} size={14} />
                        <span className="truncate">{choice.model}</span>
                      </span>
                    ) : <span key="unrecorded" className="muted">Model not recorded</span>)}
                  </span>
                  <span className={`progress-status tone-${state.tone}`}><StatusMark tone={state.tone} />{state.label}</span>
                  {scanning && <span className={`progress-running ${active ? "" : "is-zero"}`}>{active}<span className="sr-only"> running</span></span>}
                  <span className="progress-tally">{stage.tasks.filter(isDone).length}/{stage.tasks.length}<span className="sr-only"> tasks</span></span>
                  <span className="progress-time">{stage.tasks.length ? seconds(time) : "–"}</span>
                </button>
                {open && <TaskRows tasks={stage.listed} titles={titles} />}
              </div>
            );
          })}
        </div>
      )}
      {filtering && !stages.length && <p className="progress-note"><NoResults>No tasks match these filters.</NoResults></p>}
    </section>
  );
}

/** The scan's latest events, newest first; collapsed to the most recent one. */
export function ScanActivity({ scan }: { scan: Report }) {
  const [open, setOpen] = useState(false);
  const titles = useMemo(() => titlesOf(scan), [scan]);
  const events = scan.events.slice(-60).reverse();
  if (!events.length) return null;
  return (
    <section className="progress-activity" aria-label="Activity">
      <button type="button" className="progress-activity-toggle" aria-expanded={open} onClick={() => setOpen(!open)}>
        <h3>Activity</h3>
        <span className="progress-count">{scan.events.length}</span>
        <span className="progress-latest">{!open && readableActivity(events[0]!.message, titles)}</span>
        <ChevronRight size={12} />
      </button>
      {open && (
        <ul>
          {events.map((event, index) => (
            <li key={`${event.at}-${index}`}>
              <time>{new Date(event.at).toLocaleTimeString()}</time>
              <span>{readableActivity(event.message, titles)}</span>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
