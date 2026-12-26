import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import { Button } from "../components/controls/Button";
import { Tooltip } from "../components/controls/Tooltip";
import { providerLabel, type ProviderRef } from "../../../src/shared/providers";
import { scanRoles } from "../../../src/harnesses/code-scanning/types";
import type { FindingRecord, Report } from "../../../src/shared/contracts";
import {
  ChevronRight,
  Play,
  RefreshCw,
  ShieldCheck,
  Square,
  CircleAlert,
} from "../components/nucleo-icons";
import { ProviderMark, useEndpoints, useProviderName } from "../components/provider-icons";
import { CopyForAgent } from "../components/CopyForAgent";
import { openScanAgain, unavailableTogetherModel } from "./NewScanPage";
import { findingsMarkdown } from "../agent-markdown";
import { FindingsInbox } from "../components/FindingsInbox";
import { routeHash } from "../App";
import { currentQuery, useUrlState } from "../url-state";
import { request, ApiError } from "../api";
import { dateTime, duration, ErrorBanner, relative, Status } from "../components/ui";

type Task = NonNullable<Report["execution"]>["tasks"][number];
type Tone = "running" | "success" | "danger" | "warning" | "muted";

const STAGES: { key: string; label: string; roles: Task["role"][] }[] = [
  { key: "recon", label: "Recon", roles: ["planner"] },
  { key: "review", label: "Source review", roles: ["research"] },
  { key: "validation", label: "Validation", roles: ["advocate", "validator"] },
  { key: "judging", label: "Judging", roles: ["judge"] },
  { key: "proof", label: "Proof of concept", roles: ["proof"] },
];

const SCAN_STATUS: Record<Report["state"], { label: string; tone: Tone }> = {
  running: { label: "Scanning", tone: "running" },
  complete: { label: "Completed", tone: "success" },
  partial: { label: "Partial", tone: "warning" },
  failed: { label: "Failed", tone: "danger" },
  cancelled: { label: "Cancelled", tone: "muted" },
};

const TASK_STATUS: Record<Task["state"], { label: string; tone: Tone }> = {
  queued: { label: "Queued", tone: "muted" },
  blocked: { label: "Blocked", tone: "muted" },
  running: { label: "Running", tone: "running" },
  complete: { label: "Done", tone: "success" },
  limited: { label: "Unreviewed", tone: "warning" },
  failed: { label: "Failed", tone: "danger" },
};

const DONE: Task["state"][] = ["complete", "limited", "failed"];

function seconds(value: number) {
  if (!value) return "";
  return value < 60 ? `${value}s` : `${Math.floor(value / 60)}m ${value % 60}s`;
}

function compact(value: number) {
  return value >= 1_000_000
    ? `${(value / 1_000_000).toFixed(1)}M`
    : value >= 10_000
      ? `${Math.round(value / 1000)}k`
      : value.toLocaleString();
}

function StatusDot({ tone, label }: { tone: Tone; label: string }) {
  return (
    <span className={`dot-status tone-${tone}`}>
      <i aria-hidden="true" />
      {label}
    </span>
  );
}

function stageStatus(tasks: Task[]): { label: string; tone: Tone } {
  if (tasks.some((task) => task.state === "running"))
    return { label: "Running", tone: "running" };
  if (tasks.some((task) => task.state === "failed")) {
    if (tasks.some((task) => task.state === "queued"))
      return { label: "In progress", tone: "running" };
    return tasks.some((task) => task.state === "complete" || task.state === "limited")
      ? { label: "Partial", tone: "warning" }
      : { label: "Failed", tone: "danger" };
  }
  if (tasks.every((task) => DONE.includes(task.state)))
    return tasks.some((task) => task.state === "limited")
      ? { label: "Incomplete", tone: "warning" }
      : { label: "Done", tone: "success" };
  if (tasks.some((task) => DONE.includes(task.state)))
    return { label: "In progress", tone: "running" };
  return { label: "Queued", tone: "muted" };
}

/** A task records its actual model when it starts. Older reports without that
 * record can use the scan model unless a fallback makes attribution ambiguous. */
function taskModel(scan: Report, task: Task) {
  if (task.provider && task.model) return {provider: task.provider as ProviderRef, model: task.model};
  if (scan.fallbackUsed) return null;
  const choice = scan.roleModels?.[task.role];
  return choice ?? {provider: (scan.provider ?? "openai") as ProviderRef, model: scan.model};
}

function stageModels(scan: Report, roles: Task["role"][], tasks: Task[], endpoints: ReturnType<typeof useEndpoints>) {
  return roles.flatMap(role => {
    const seen = new Set<string>();
    return tasks.filter(task => task.role === role).flatMap(task => {
      const choice = taskModel(scan, task);
      const key = choice ? `${choice.provider}:${choice.model}` : "unrecorded";
      if (seen.has(key)) return [];
      seen.add(key);
      return [
        <span className="stage-model" key={`${role}:${key}`}>
          {roles.length > 1 && <span>{role === "advocate" ? "Advocate" : "Validator"}: </span>}
          {choice ? <>
            <ProviderMark provider={choice.provider} size={12} aria-hidden="true" />
            <span>{providerLabel(choice.provider, endpoints)} · {choice.model}</span>
          </> : "Model not recorded"}
        </span>,
      ];
    });
  });
}

function Disclosure({
  open,
  onToggle,
  children,
  className = "",
}: {
  open: boolean;
  onToggle: () => void;
  children: ReactNode;
  className?: string;
}) {
  return (
    <button
      type="button"
      className={`disclosure ${className}`}
      aria-expanded={open}
      onClick={onToggle}
    >
      <ChevronRight size={12} className="disclosure-chevron" />
      {children}
    </button>
  );
}

function Progress({ scan }: { scan: Report }) {
  const endpoints = useEndpoints();
  const tasks = scan.execution?.tasks ?? [];
  const [toggled, setToggled] = useState<Record<string, boolean>>({});
  const stages = STAGES.map((stage) => ({
    ...stage,
    tasks: tasks.filter((task) => stage.roles.includes(task.role)),
  })).filter((stage) => stage.tasks.length);
  const done = tasks.filter((task) => DONE.includes(task.state)).length;
  const percent = tasks.length ? (done / tasks.length) * 100 : 0;
  const tone = scan.providerWait && scan.state === "running" ? "warning" : SCAN_STATUS[scan.state].tone;

  return (
    <section className="card" aria-label="Scan progress">
      <header className="card-header">
        <h3>Progress</h3>
        <span className="muted truncate">{scan.phase}</span>
        <span className="spacer" />
        {tasks.length > 0 && (
          <span className="muted nowrap">
            {done} of {tasks.length} tasks
          </span>
        )}
      </header>
      <div
        className="progress-track"
        role="progressbar"
        aria-label="Tasks complete"
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={Math.round(percent)}
      >
        <div
          className={`progress-fill tone-${tone}`}
          style={{ width: `${percent}%` }}
        />
      </div>
      {scan.inventory.limited && (
        <p className="card-note">
          Source inventory was limited; coverage is partial.
        </p>
      )}
      {stages.length > 0 && (
        <ul className="stage-list">
          {stages.map((stage) => {
            const status = stageStatus(stage.tasks);
            const stageDone = stage.tasks.filter((task) =>
              DONE.includes(task.state),
            ).length;
            const open =
              toggled[stage.key] ??
              (status.tone === "running" || status.tone === "danger");
            return (
              <li key={stage.key} className="stage">
                <Disclosure
                  open={open}
                  onToggle={() =>
                    setToggled({ ...toggled, [stage.key]: !open })
                  }
                  className="stage-row"
                >
                  <span className="stage-main">
                    <span className="stage-line">
                      <span className="stage-name">{stage.label}</span>
                      <span className="muted nowrap">{stageDone}/{stage.tasks.length}</span>
                    </span>
                    <span className="stage-models">{stageModels(scan, stage.roles, stage.tasks, endpoints)}</span>
                  </span>
                  {status.tone !== "success" && (
                    <span className="stage-bar" aria-hidden="true">
                      <span
                        className={`tone-${status.tone}`}
                        style={{
                          width: `${(stageDone / stage.tasks.length) * 100}%`,
                        }}
                      />
                    </span>
                  )}
                  <span className="stage-status">
                    <StatusDot {...status} />
                  </span>
                </Disclosure>
                {open && (
                  <ul className="task-list">
                    {stage.tasks.map((task) => {
                      const choice = taskModel(scan, task);
                      const label = choice ? `${providerLabel(choice.provider, endpoints)} · ${choice.model}` : "Model not recorded";
                      return <li className="task-row" key={task.id}>
                        <span className="truncate">{task.title}</span>
                        <span className="task-model" title={label}>
                          {choice ? <><ProviderMark provider={choice.provider} size={12} aria-hidden="true" />{providerLabel(choice.provider, endpoints)} · <code>{choice.model}</code></> : label}
                        </span>
                        <span className="muted nowrap">{seconds(task.elapsed)}</span>
                        <span className="stage-status"><StatusDot {...TASK_STATUS[task.state]} /></span>
                      </li>;
                    })}
                  </ul>
                )}
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}

function Activity({ scan }: { scan: Report }) {
  const [open, setOpen] = useState(false);
  const events = scan.events.slice(-60).reverse();
  if (!events.length) return null;
  return (
    <section className="card" aria-label="Activity">
      <Disclosure
        open={open}
        onToggle={() => setOpen(!open)}
        className="card-header"
      >
        <h3>Activity</h3>
        <span className="muted nowrap">{scan.events.length} events</span>
        {!open && (
          <span className="muted truncate activity-latest">
            · {events[0]?.message}
          </span>
        )}
      </Disclosure>
      {open && (
        <ul className="activity-list">
          {events.map((event, index) => (
            <li className="activity-row" key={`${event.at}-${index}`}>
              <time>{new Date(event.at).toLocaleTimeString()}</time>
              <span>{event.message}</span>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

function Fact({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="detail-fact">
      <span className="fact-label">{label}</span>
      <span className="fact-value">{children}</span>
    </div>
  );
}

/** Scan findings with their triage state; refetched as the scan changes. */
function useScanFindings(scan: Report) {
  const [records, setRecords] = useState<FindingRecord[]>();
  const [error, setError] = useState<string | null>(null);
  const [version, setVersion] = useState(0);
  const loadedScan = useRef<string | undefined>(undefined);
  const signature = `${scan.id}|${scan.findings.length}|${scan.state}|${scan.findings
    .map((f) => f.validation)
    .join(",")}`;
  useEffect(() => {
    const controller = new AbortController();
    const signal = controller.signal;
    // A new verdict refreshes the list in place; only another scan starts empty.
    if (loadedScan.current !== scan.id) setRecords(undefined);
    loadedScan.current = scan.id;
    setError(null);
    void request<{ findings: FindingRecord[] }>(
      `/scans/${encodeURIComponent(scan.id)}/findings`,
      { signal },
    )
      .then((result) => result.findings)
      .catch(async (failure) => {
        // Dashboards started before this route existed: read each finding.
        if (!(failure instanceof ApiError) || failure.status !== 404)
          throw failure;
        return Promise.all(
          scan.findings.map((finding) =>
            request<{ finding: FindingRecord }>(
              `/findings/${encodeURIComponent(`${scan.id}:${finding.id}`)}`,
              { signal },
            ).then((result) => result.finding),
          ),
        );
      })
      .then((list) => {
        if (!signal.aborted) setRecords(list);
      })
      .catch(() => {
        if (!signal.aborted) {
          setRecords(undefined);
          setError("Could not load saved findings and triage. Retry to edit findings safely.");
        }
      });
    return () => controller.abort();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [signature, version]);
  const reload = useCallback(() => setVersion((v) => v + 1), []);
  return { records, reload, error };
}

/** A scan's estimated spend; small scans cost less than a cent. */
const scanCost = (usd: number) => usd > 0 && usd < 0.01 ? "<$0.01" : `$${usd.toFixed(2)}`;

function GuardrailBanner({ scan, hasFindings }: { scan: Report; hasFindings: boolean }) {
  const providerName = useProviderName((scan.provider ?? "openai") as ProviderRef);
  return (
    <section className="scan-guardrail-banner" role="status" aria-label="Model guardrail">
      <CircleAlert size={18} aria-hidden="true" />
      <div>
        <strong>Model guardrail prevented complete coverage</strong>
        <p>{providerName}'s selected model declined part of the source review. OpenHack cannot override the model's guardrails. {hasFindings ? "This scan saved findings; check the Findings view for their status. " : "No findings were saved. "}Use another model or provider to review the remaining source.</p>
        {scan.error && <small>{scan.error}</small>}
      </div>
    </section>
  );
}

function Overview({ scan }: { scan: Report }) {
  const provider = (scan.provider ?? "openai") as ProviderRef;
  const providerName = useProviderName(provider);
  const fallbackProviderName = useProviderName((scan.fallback?.provider ?? "openai") as ProviderRef);
  const primaryProviderName = useProviderName((scan.primaryProvider ?? "openai") as ProviderRef);
  const tokens = scan.usage.input + scan.usage.output;
  return (
    <div className="detail-scroll scan-body">
      {scan.error && scan.phase !== "Model guardrail stopped source review" &&
        (scan.paused ? (
          <p className="scan-note" role="status">{scan.error}</p>
        ) : scan.state === "cancelled" ? (
          <p className="scan-note" role="status">
            {scan.error} Resume to finish validating and judging.
          </p>
        ) : (
          <ErrorBanner message={unavailableTogetherModel(scan) ? `Together AI could not serve ${scan.model} (HTTP 404). Check the endpoint or model in Settings, then resume this scan; you can also run it again with a different model.` : scan.error} />
        ))}
      <section className="card" aria-label="Scan details">
        <div className="detail-facts">
          <Fact label="Project">
            <Tooltip content={scan.root}>
              <span tabIndex={0}>{scan.project}</span>
            </Tooltip>
          </Fact>
          <Fact label="Status">
            <Status value={scan.paused ? "paused" : scan.state === "running" && scan.providerWait ? "waiting" : scan.state} />
          </Fact>
          <Fact label="Started">{dateTime(scan.startedAt)}</Fact>
          <Fact label="Duration">
            {duration(scan.startedAt, scan.finishedAt)}
          </Fact>
          <Fact label="Provider">
            <span className="fact-provider">
              <ProviderMark provider={provider} size={13} />
              {providerName}
            </span>
          </Fact>
          <Fact label="Model">
            <code>{scan.model}</code>
          </Fact>
          {scan.fallback && <Fact label="Fallback">
            <span>{scan.fallbackUsed ? "Used" : "Ready"} · {fallbackProviderName} · <code>{scan.fallback.model}</code></span>
          </Fact>}
          {scan.fallbackUsed && scan.primaryModel && <Fact label="Initial model">{primaryProviderName} · <code>{scan.primaryModel}</code></Fact>}
          {scanRoles.map(role => {
            const choice = scan.roleModels?.[role];
            return choice && <Fact key={role} label={`${{planner: "Recon", research: "Source hunter", advocate: "Advocate", validator: "Validator", judge: "Judge", proof: "Proof writer"}[role]} model`}>
              {providerLabel(choice.provider)} · <code>{choice.model}</code>
            </Fact>;
          })}
          <Fact label="Files">{scan.inventory.files.toLocaleString()}</Fact>
          <Fact label="Tokens">{tokens.toLocaleString()}</Fact>
          <Fact label="Cost">
            {scan.usage.costUsd === undefined ? (
              <Tooltip content="No published price for this model, or the scan was saved before cost was recorded.">
                <span tabIndex={0}>Unknown</span>
              </Tooltip>
            ) : (
              <Tooltip content="Estimated from the model's published token prices.">
                <span tabIndex={0}>{scanCost(scan.usage.costUsd)}</span>
              </Tooltip>
            )}
          </Fact>
        </div>
        <div className="detail-path">
          <span className="fact-label">Directory</span>
          <code>{scan.root}</code>
        </div>
      </section>
      <Progress scan={scan} />
      <Activity scan={scan} />
    </div>
  );
}

export function ScanDetail({
  scan,
  number,
  findingId,
  busy,
  error,
  onAction,
  onRefresh,
}: {
  scan: Report;
  number?: number;
  findingId?: string;
  busy: boolean;
  error: string | null;
  onAction: (action: "resume" | "cancel" | "recheck") => void;
  onRefresh: () => Promise<void>;
}) {
  const { records, reload, error: findingsError } = useScanFindings(scan);
  // While the scan runs, show only findings the judge has already ruled on;
  // a pending one can still be rejected. A resumed scan keeps its judged
  // findings in view while it re-checks the rest.
  const running = scan.state === "running";
  const modelGuardrail = scan.state === "partial" && scan.phase === "Model guardrail stopped source review";
  const listed = (records ?? []).filter(
    (f) => f.validation !== "rejected" && !(running && f.validation === "pending"),
  );
  const judging = running ? (records ?? []).filter((f) => f.validation === "pending").length : 0;
  const open = listed.filter((f) => f.status === "open");
  const [viewParam, setViewParam] = useUrlState("view", "findings");
  const view = viewParam === "progress" ? "overview" : "findings";
  const setView = (next: "findings" | "overview") => setViewParam(next === "overview" ? "progress" : "findings");
  const tasks = scan.execution?.tasks ?? [];
  const done = tasks.filter((task) =>
    ["complete", "limited", "failed"].includes(task.state),
  ).length;
  const provider = (scan.provider ?? "openai") as ProviderRef;
  return (
    <>
      <header className="pagebar scan-bar">
        <div className="scan-bar-main">
          <nav className="breadcrumb" aria-label="Breadcrumb">
            <a href="#/scans">Scans</a>
            <ChevronRight size={10} aria-hidden="true" />
            <span aria-current="page">
              Scan {number ? `#${number}` : scan.id.slice(0, 8)}
            </span>
          </nav>
          <Tooltip content={scan.root}>
            <h1 className="page-heading" tabIndex={0}>
              {scan.project}
            </h1>
          </Tooltip>
          <span className="scan-bar-meta">
            <Status value={scan.paused ? "paused" : scan.state === "running" && scan.providerWait ? "waiting" : scan.state} />
            <span className="fact-provider">
              <ProviderMark provider={provider} size={12} />
              <code>{scan.model}</code>
            </span>
            <span>{duration(scan.startedAt, scan.finishedAt)}</span>
            <Tooltip content={dateTime(scan.startedAt)}>
              <span tabIndex={0}>{relative(scan.startedAt)}</span>
            </Tooltip>
          </span>
        </div>
        <div className="actions">
          {scan.state === "running" ? (
            <Button
              className="button tone-danger-text"
              disabled={busy}
              onClick={() => onAction("cancel")}
            >
              <Square size={10} />
              Stop scan
            </Button>
          ) : (
            ["failed", "partial", "cancelled"].includes(scan.state) && (
              <Button
                className="button"
                disabled={busy}
                onClick={() => onAction("resume")}
              >
                <Play size={11} />
                Resume scan
              </Button>
            )
          )}
          {scan.state !== "running" && (
            <Button className="button" disabled={busy} onClick={() => openScanAgain(scan)}>
              <RefreshCw size={12} />
              Run again
            </Button>
          )}
          {open.length > 0 && (
            <CopyForAgent
              label={
                open.length > 1
                  ? `Copy ${open.length} for Agent`
                  : "Copy for Agent"
              }
              markdown={() =>
                findingsMarkdown(open, {
                  project: scan.project,
                  root: scan.root,
                })
              }
            />
          )}
          <Button
            className="button icon-button"
            aria-label="Refresh scan"
            onClick={() => {
              reload();
              void onRefresh();
            }}
          >
            <RefreshCw size={14} />
          </Button>
        </div>
      </header>
      <nav className="view-tabs" aria-label="Scan views">
        <button
          type="button"
          aria-pressed={view === "findings"}
          onClick={() => setView("findings")}
        >
          Findings <span>{listed.length || ""}{judging ? ` · ${judging} being judged` : ""}</span>
        </button>
        <button
          type="button"
          aria-pressed={view === "overview"}
          onClick={() => setView("overview")}
        >
          Progress <span>{tasks.length ? `${done}/${tasks.length}` : ""}</span>
        </button>
      </nav>
      <ErrorBanner message={error} />
      {modelGuardrail && (
        <div className="scan-guardrail-placement">
          <GuardrailBanner scan={scan} hasFindings={scan.findings.length > 0} />
        </div>
      )}
      {scan.state === "running" && scan.providerWait && (
        <div className="scan-running-notice" role="status">
          <CircleAlert size={14} aria-hidden="true" />
          <span>
            {scan.providerWait.reason === "payment_check"
              ? "The provider returned HTTP 402. This may be a temporary in-flight budget limit; OpenHack is retrying."
              : scan.providerWait.reason === "in_flight"
                ? "The provider's in-flight budget is full. OpenHack reduced concurrency and is retrying."
              : "The provider is rate-limiting this scan. OpenHack reduced concurrency and is retrying."}{" "}
            Next retry: {dateTime(scan.providerWait.retryAt)} with {scan.providerWait.agents} {scan.providerWait.agents === 1 ? "agent" : "agents"}.
          </span>
          <Button className="button" disabled={busy} onClick={() => onAction("recheck")}>
            <RefreshCw size={12} />
            Recheck now
          </Button>
        </div>
      )}
      {scan.paused?.reason === "credits" && !scan.paused.billingSetup && scan.state !== "running" && (
        <div className="scan-running-notice" role="status">
          <CircleAlert size={14} aria-hidden="true" />
          <span>Paused because there are not enough credits. Add credits, then resume this scan from its saved checkpoint.</span>
          <Button className="button" disabled={busy} onClick={() => onAction("resume")}>
            <Play size={11} />
            Resume scan
          </Button>
        </div>
      )}
      {scan.paused?.reason === "credits" && scan.paused.billingSetup && scan.state !== "running" && (
        <div className="scan-running-notice" role="status">
          <CircleAlert size={14} aria-hidden="true" />
          <span>Paused because {scan.error ?? "API billing is not configured. Set up billing, then resume this scan."}</span>
          <Button className="button" disabled={busy} onClick={() => onAction("resume")}>
            <Play size={11} />
            Resume scan
          </Button>
        </div>
      )}
      {scan.paused?.reason === "spend" && scan.state !== "running" && (
        <div className="scan-running-notice" role="status">
          <CircleAlert size={14} aria-hidden="true" />
          <span>
            Paused at this scan's ${scan.paused.limitUsd} spend limit. Resume continues from where it stopped, with a fresh ${scan.paused.limitUsd}; nothing is
            lost or repeated.
          </span>
          <Button className="button" disabled={busy} onClick={() => onAction("resume")}>
            <Play size={11} />
            Resume scan
          </Button>
        </div>
      )}
      {view === "findings" && scan.state === "running" && listed.length > 0 && (
        <div className="scan-running-notice" role="status">
          <CircleAlert size={14} aria-hidden="true" />
          <span>
            This scan is still running, so these findings are not final. More can appear, duplicates are merged and some can
            change or drop out before it finishes.
          </span>
        </div>
      )}
      {view === "overview" ? (
        <Overview scan={scan} />
      ) : findingsError ? (
        <div className="scan-empty">
          <ErrorBanner message={findingsError} />
          <Button className="button" onClick={reload}>Retry</Button>
        </div>
      ) : (
        <FindingsInbox
          key={scan.id}
          findings={listed}
          selectedId={findingId}
          hrefFor={(key) => `${routeHash("scans", scan.id, key)}${currentQuery()}`}
          listHref={`${routeHash("scans", scan.id)}${currentQuery()}`}
          groupBy="severity"
          searchPlaceholder="Find a finding in this scan…"
          showScanLink={false}
          backLabel={`Scan ${number ? `#${number}` : ""}`.trim()}
          emptyListText={
            records === undefined
              ? "Loading findings…"
              : scan.state === "running"
                ? "Findings appear here once they're judged."
                : "No findings in this scan."
          }
          emptyDetail={
            <div className="scan-empty">
              <div className="scan-empty-icon">
                <ShieldCheck size={20} strokeWidth={1.4} />
              </div>
              <h2>
                {records === undefined
                  ? "Loading findings…"
                  : scan.state === "running"
                    ? "Scanning"
                    : "No findings"}
              </h2>
              <p>
                {scan.state === "running"
                  ? "Each finding shows here once the council has validated and judged it, so nothing you see is later rejected. You can leave this page."
                  : scan.findings.length
                    ? "Every candidate was rejected during validation."
                    : modelGuardrail
                      ? "The model declined part of the source review, so this scan cannot establish whether the remaining source has vulnerabilities."
                      : "This scan didn't report any vulnerabilities."}
              </p>
              <Button className="button" onClick={() => setView("overview")}>
                View progress
                <ChevronRight size={11} />
              </Button>
            </div>
          }
          onSaved={async () => {
            reload();
            await onRefresh();
          }}
        />
      )}
    </>
  );
}
