import { useEffect, useRef, useState } from "react";
import type { FindingRecord, ProjectSettingsResponse, Report } from "../../../src/shared/contracts";
import { errorMessage, request } from "../api";
import { routeHash } from "../App";
import { Button } from "../components/controls/Button";
import { Tooltip } from "../components/controls/Tooltip";
import { InstructionsCard } from "../components/InstructionsCard";
import { ChevronRight, PlayFill } from "../components/nucleo-icons";
import { ScanProviders } from "../components/ScanProviders";
import { ScansList } from "../components/ScansList";
import { dateTime, duration, ErrorBanner, Loading, relative, Status } from "../components/ui";
import { projectHash, type ProjectTab } from "../project-options";
import { Card, cap, Column, rank, SEVERITIES } from "./DashboardPage";
import { openNewScan } from "./NewScanPage";
import "./settings.css";

const TABS: readonly [ProjectTab, string][] = [["overview", "Overview"], ["scans", "Scans"], ["settings", "Settings"]];

/** One scanned folder (company/app repository pages): Overview, its Scans, and Settings, as routes. */
export function ProjectPage({ slug, name, root, tab: requested, scans, findings, numbers }: {
  slug: string;
  name: string;
  root: string;
  tab?: string;
  /** This project's scans, newest first, and its settled findings. */
  scans: Report[];
  findings: FindingRecord[];
  numbers: Map<string, number>;
}) {
  const tab = TABS.find(([key]) => key === requested)?.[0] ?? "overview";
  const latest = scans[0]!;
  return (
    <section className="page geist-page settings-page project-page">
      <header className="pagebar scan-bar">
        <div className="scan-bar-main">
          <nav className="breadcrumb" aria-label="Breadcrumb">
            <a href={routeHash("projects")}>Projects</a>
            <ChevronRight size={10} aria-hidden="true" />
            <span aria-current="page" className="truncate">{latest.project}</span>
          </nav>
          <h1 className="page-heading truncate" title={name}>{latest.project}</h1>
          <span className="scan-bar-meta">
            <code className="truncate" title={root}>{root}</code>
            <Tooltip content={dateTime(latest.startedAt)}>
              <span className="mono-value" tabIndex={0}>Last scan {relative(latest.startedAt)}</span>
            </Tooltip>
          </span>
        </div>
        <div className="actions">
          <Button className="button primary" onClick={() => openNewScan({}, slug)}>
            <PlayFill size={12} />
            Run scan
          </Button>
        </div>
      </header>
      <nav className="view-tabs settings-tabs" aria-label="Project sections">
        {TABS.map(([key, label]) => (
          <a key={key} href={projectHash(slug, key)} aria-current={tab === key ? "page" : undefined}>
            {label}
            {key === "scans" && <span className="tab-count">{scans.length}</span>}
          </a>
        ))}
      </nav>
      {tab === "overview" && <ProjectOverview slug={slug} root={root} scans={scans} findings={findings} numbers={numbers} />}
      {tab === "scans" && <ScansList scans={scans} numbers={numbers} slug={slug} />}
      {tab === "settings" && <ProjectSettingsTab key={root} root={root} />}
    </section>
  );
}

function ProjectOverview({ slug, root, scans, findings, numbers }: { slug: string; root: string; scans: Report[]; findings: FindingRecord[]; numbers: Map<string, number> }) {
  const live = findings.filter((finding) => finding.validation !== "rejected");
  const open = live.filter((finding) => finding.status === "open");
  const closed = live.length - open.length;
  const count = (severity: string) => open.filter((finding) => finding.severity === severity).length;
  const urgent = count("critical") + count("high");
  const validated = open.filter((finding) => finding.validation === "validated").length;
  const top = [...open].sort((a, b) => rank(a.severity) - rank(b.severity)).slice(0, 6);
  const latest = scans[0]!;
  const findingsHref = `${routeHash("findings")}?project=${encodeURIComponent(root)}`;
  return (
    <div className="project-scroll">
      <div className="dash-content">
        <section className="posture" aria-label="Security posture">
          <Column label="Open findings">
            <span className="posture-value">{open.length}</span>
            <span className="posture-sub">
              {open.length ? `${validated} validated · ${closed} closed` : closed ? `${closed} resolved or dismissed` : "Nothing found yet"}
            </span>
          </Column>
          <Column label="Critical and high">
            <span className="posture-row">
              <span className="posture-value">{urgent}</span>
              <span className="posture-dots">
                <i className="severity-square critical" />
                {count("critical")}
                <i className="severity-square high" />
                {count("high")}
              </span>
            </span>
            <span className={`posture-sub ${urgent ? "worse" : ""}`}>{urgent ? "Fix these first" : "None open"}</span>
          </Column>
          <Column label="Scans">
            <span className="posture-value">{scans.length}</span>
            <span className="posture-sub">First on {dateTime(scans.at(-1)!.startedAt).split(",")[0]}</span>
          </Column>
          <Column label="Last scan">
            <span className="posture-value">{relative(latest.startedAt)}</span>
            <span className="posture-sub"><Status value={latest.paused ? "paused" : latest.state} /></span>
          </Column>
        </section>
        <div className="dash-row">
          <Card title="Fix first" meta={urgent ? <span title="Critical or high, open">{urgent}</span> : undefined} href={findingsHref}>
            {top.length ? (
              <ul className="dash-list">
                {top.map((finding) => (
                  <li key={finding.key}>
                    <a href={`${routeHash("findings", finding.key)}?project=${encodeURIComponent(root)}`} className="dash-item">
                      <i className={`severity-square ${finding.severity}`} role="img" aria-label={cap(finding.severity)} title={cap(finding.severity)} />
                      <span className="dash-item-main">
                        <span className="truncate">{finding.title}</span>
                        <small className="truncate">{finding.file}:{finding.line}</small>
                      </span>
                    </a>
                  </li>
                ))}
              </ul>
            ) : (
              <p className="dash-empty">{latest.state === "running" ? "The scan is still running." : "No open findings."}</p>
            )}
          </Card>
          <Card title="Open by severity" href={findingsHref} className="dash-narrow" meta={open.length}>
            <ul className="severity-rows">
              {SEVERITIES.map((severity) => (
                <li key={severity}>
                  <i className={`severity-square ${severity}`} aria-hidden="true" />
                  <span className="severity-row-label">{cap(severity)}</span>
                  <span className="severity-row-count">{count(severity)}</span>
                </li>
              ))}
            </ul>
          </Card>
        </div>
        <Card title="Recent scans" meta={scans.length} href={projectHash(slug, "scans")}>
          <ul className="dash-list">
            {scans.slice(0, 5).map((scan) => {
              const found = scan.findings.filter((finding) => finding.validation !== "rejected").length;
              return (
                <li key={scan.id}>
                  <a href={projectHash(slug, "scans", scan.id)} className="dash-item">
                    <span className="dash-provider"><ScanProviders scan={scan} /></span>
                    <span className="dash-item-main">
                      <span className="truncate">Scan #{numbers.get(scan.id)}</span>
                      <small className="truncate">{scan.model}</small>
                    </span>
                    <span className="dash-item-status">
                      <Status value={scan.paused ? "paused" : scan.state} />
                      <small>{duration(scan.startedAt, scan.finishedAt)}</small>
                    </span>
                    <span className="dash-item-count">
                      {scan.state === "running" ? "Pending" : found ? `${found} finding${found === 1 ? "" : "s"}` : "No findings"}
                    </span>
                    <span className="dash-item-time">{relative(scan.startedAt)}</span>
                  </a>
                </li>
              );
            })}
          </ul>
        </Card>
      </div>
    </div>
  );
}

function ProjectSettingsTab({ root }: { root: string }) {
  const [context, setContext] = useState<string>();
  const [error, setError] = useState<string | null>(null);
  // One save at a time, so an earlier one can't land after a later one.
  const saving = useRef<Promise<void>>(Promise.resolve());
  useEffect(() => {
    const controller = new AbortController();
    void request<ProjectSettingsResponse>(`/projects/settings?root=${encodeURIComponent(root)}`, { signal: controller.signal })
      .then((result) => { if (!controller.signal.aborted) setContext(result.project.context); })
      .catch((failure) => { if (!controller.signal.aborted) setError(errorMessage(failure)); });
    return () => controller.abort();
  }, [root]);
  const save = (value: string) => {
    saving.current = saving.current
      .then(() => request<ProjectSettingsResponse>("/projects/settings", { method: "PATCH", body: JSON.stringify({ root, context: value }) }))
      .then(() => setError(null), (failure) => setError(errorMessage(failure)));
  };
  return (
    <>
      <ErrorBanner message={error} />
      {context === undefined ? !error && <Loading /> : (
        <div className="settings-layout">
          <div className="settings-scroll">
            <div className="settings-cards">
              <InstructionsCard
                title="Project context"
                description="Added to every new scan of this project, after your system instructions."
                placeholder="e.g. Multi-tenant API. Every query must be scoped to the caller's organization; the admin routes are internal."
                value={context}
                onChange={setContext}
                onSave={save}
              />
            </div>
          </div>
        </div>
      )}
    </>
  );
}
