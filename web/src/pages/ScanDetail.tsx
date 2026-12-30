import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import { Button } from "../components/controls/Button";
import { Tooltip } from "../components/controls/Tooltip";
import { type ProviderRef } from "../../../src/shared/providers";
import type { FindingRecord, Report } from "../../../src/shared/contracts";
import {
  ChevronRight,
  Download,
  PlayFill,
  RefreshCw,
  ShieldCheck,
  Square,
  CircleAlert,
} from "../components/nucleo-icons";
import { ProviderMark, useProviderName } from "../components/provider-icons";
import { ScanProviders, scanProviders } from "../components/ScanProviders";
import { ScanActivity, ScanProgress } from "../components/ScanProgress";
import { isDone } from "../scan-progress";
import { CopyForAgent } from "../components/CopyForAgent";
import { openScanAgain, unavailableTogetherModel } from "./NewScanPage";
import { findingsMarkdown } from "../agent-markdown";
import { FindingsInbox } from "../components/FindingsInbox";
import { routeHash } from "../App";
import { projectHash } from "../project-options";
import { currentQuery, useUrlState } from "../url-state";
import { request, ApiError } from "../api";
import { dateTime, duration, ErrorBanner, relative, Status } from "../components/ui";

function Fact({ label, className = "", children }: { label: string; className?: string; children: ReactNode }) {
  return (
    <div className={`scan-fact ${className}`}>
      <span className="scan-fact-label">{label}</span>
      <span className="scan-fact-value">{children}</span>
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
      <section className="scan-facts" aria-label="Scan details">
        {/* The header shows these two, except on a phone. */}
        <Fact label="Status" className="phone-only">
          <Status value={scan.paused ? "paused" : scan.state === "running" && scan.providerWait ? "waiting" : scan.state} />
        </Fact>
        <Fact label="Duration" className="phone-only">{duration(scan.startedAt, scan.finishedAt)}</Fact>
        <Fact label="Started">{dateTime(scan.startedAt)}</Fact>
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
        {scan.fallback && <Fact label="Fallback">
          <ProviderMark provider={scan.fallback.provider as ProviderRef} size={14} />
          {scan.fallback.model} <span className="muted">{scan.fallbackUsed ? "Used" : "Ready"}</span>
        </Fact>}
        <Fact label="Directory"><code>{scan.root}</code></Fact>
      </section>
      <ScanProgress scan={scan} />
      <ScanActivity scan={scan} />
    </div>
  );
}

export function ScanDetail({
  scan,
  number,
  findingId,
  project,
  busy,
  error,
  onAction,
  onRefresh,
}: {
  scan: Report;
  number?: number;
  findingId?: string;
  /** Set when the scan was opened from its project. */
  project?: { slug: string; name: string };
  busy: boolean;
  error: string | null;
  onAction: (action: "resume" | "cancel" | "recheck") => void;
  onRefresh: () => Promise<void>;
}) {
  const hash = (key?: string) => project ? projectHash(project.slug, "scans", scan.id, key) : routeHash("scans", scan.id, key);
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
  const done = tasks.filter(isDone).length;
  const provider = (scan.provider ?? "openai") as ProviderRef;
  return (
    <>
      <header className="pagebar scan-bar">
        <div className="scan-bar-main">
          <nav className="breadcrumb" aria-label="Breadcrumb">
            {project ? (
              <>
                <a href={routeHash("projects")}>Projects</a>
                <ChevronRight size={10} aria-hidden="true" />
                <a href={projectHash(project.slug, "scans")} className="truncate" title={project.name}>{project.name}</a>
              </>
            ) : (
              <a href="#/scans">Scans</a>
            )}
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
              {scanProviders(scan).length > 1 ? <ScanProviders scan={scan} row /> : <ProviderMark provider={provider} size={14} />}
              <span className="truncate">{scan.model}</span>
            </span>
            <span className="mono-value">{duration(scan.startedAt, scan.finishedAt)}</span>
            <Tooltip content={dateTime(scan.startedAt)}>
              <span className="mono-value" tabIndex={0}>{relative(scan.startedAt)}</span>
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
                <PlayFill size={11} />
                Resume scan
              </Button>
            )
          )}
          {scan.state !== "running" && (
            <Button className="button" disabled={busy} onClick={() => openScanAgain(scan, project?.slug)}>
              <RefreshCw size={12} />
              Run again
            </Button>
          )}
          <a className="button" href={`/api/scans/${encodeURIComponent(scan.id)}/report?format=markdown`} download>
            <Download size={13} />
            Download report
          </a>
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
            <PlayFill size={11} />
            Resume scan
          </Button>
        </div>
      )}
      {scan.paused?.reason === "credits" && scan.paused.billingSetup && scan.state !== "running" && (
        <div className="scan-running-notice" role="status">
          <CircleAlert size={14} aria-hidden="true" />
          <span>Paused because {scan.error ?? "API billing is not configured. Set up billing, then resume this scan."}</span>
          <Button className="button" disabled={busy} onClick={() => onAction("resume")}>
            <PlayFill size={11} />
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
            <PlayFill size={11} />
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
          hrefFor={(key) => `${hash(key)}${currentQuery()}`}
          listHref={`${hash()}${currentQuery()}`}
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
