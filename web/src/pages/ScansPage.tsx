import { projectOptions } from "../project-options";
import { Button } from "../components/controls/Button";
import { Select } from "../components/controls/Select";
import { Tooltip } from "../components/controls/Tooltip";
import { Fragment, useEffect, useRef, useState } from "react";
import { useVirtualizer } from "@tanstack/react-virtual";
import { useRequestGate } from "../use-request-gate";
import { ArrowLeft, GitHub, PlayFill, RefreshCw } from "../components/nucleo-icons";
import type { Report } from "../../../src/shared/contracts";
import { navigate } from "../App";
import { setUrlParams, useUrlState } from "../url-state";
import { request, errorMessage } from "../api";
import {
  dateTime,
  duration,
  relative,
  EmptyState,
  ErrorBanner,
  Loading,
  SearchField,
  Status,
} from "../components/ui";
import { openNewScan, openScanAgain } from "./NewScanPage";
import { ScanRowMenu } from "../components/ScanRowMenu";
import { ScanDetail } from "./ScanDetail";
import { useEndpoints } from "../components/provider-icons";
import { ScanProviders } from "../components/ScanProviders";
import { providerLabel, type ProviderRef } from "../../../src/shared/providers";
import { SCANS_PER_PAGE, scanPage } from "../scan-pagination";

function scanReason(scan: Report): string | undefined {
  if (scan.state === "partial" && scan.phase === "Model guardrail stopped source review")
    return `Model guardrail prevented complete coverage. ${scan.error ?? "Some source remains unreviewed."}`;
  if (scan.paused?.reason === "credits" && scan.paused.billingSetup)
    return `Paused because ${scan.error ?? "API billing is not configured. Set up billing, then resume this scan."}`;
  if (scan.paused?.reason === "credits") return "Paused because there are not enough credits. Add credits, then resume this scan.";
  if (scan.paused?.reason === "spend") return `Paused at this scan's $${scan.paused.limitUsd} spend limit.`;
  return scan.state === "failed" ? scan.error : undefined;
}

export function ScansPage({
  scans,
  loading,
  selectedId,
  findingId,
  refresh,
}: {
  scans: Report[];
  loading: boolean;
  selectedId?: string;
  findingId?: string;
  refresh: () => Promise<void>;
}) {
  const action = useRequestGate();
  const endpoints = useEndpoints();
  // Filters live in the URL, so a refresh or a shared link shows the same list.
  const [query] = useUrlState("q", "");
  const [status] = useUrlState("status", "all");
  const [project] = useUrlState("project", "all");
  const [pageParam, setPage] = useUrlState("page", "1");
  const tableRef = useRef<HTMLDivElement>(null);
  const rerun = (scan: Report) => openScanAgain(scan);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    setBusy(false);
    setError(null);
    return () => action.cancel();
  }, [selectedId, action]);
  const selected = scans.find((scan) => scan.id === selectedId);
  const projects = projectOptions(scans);
  // Chronological scan numbers, oldest first (#1), like company/app.
  const numbers = new Map(
    [...scans]
      .sort(
        (a, b) =>
          a.startedAt.localeCompare(b.startedAt) || a.id.localeCompare(b.id),
      )
      .map((scan, index) => [scan.id, index + 1]),
  );
  const filtered = scans.filter(
    (scan) =>
      (status === "all" || scan.state === status) &&
      (project === "all" || scan.root === project) &&
      `${scan.project} ${scan.root} ${scan.id}`
        .toLowerCase()
        .includes(query.toLowerCase()),
  );
  const {page, pages, rows: pageScans, from, to} = scanPage(filtered, pageParam);
  const rowVirtualizer = useVirtualizer({
    count: pageScans.length,
    getScrollElement: () => tableRef.current,
    estimateSize: (index) => scanReason(pageScans[index]!) ? 116 : 62,
    getItemKey: (index) => pageScans[index]!.id,
    overscan: 5,
  });
  const virtualRows = rowVirtualizer.getVirtualItems();
  const paddingTop = virtualRows[0]?.start ?? 0;
  const paddingBottom = virtualRows.length ? Math.max(0, rowVirtualizer.getTotalSize() - virtualRows[virtualRows.length - 1]!.end) : 0;
  const changePage = (next: number) => {
    setPage(String(next));
    tableRef.current?.scrollTo({top: 0});
  };
  const changeFilter = (key: "q" | "project" | "status", value: string) => {
    setUrlParams({[key]: key !== "q" && value === "all" ? null : value, page: null});
    tableRef.current?.scrollTo({top: 0});
  };
  const showDetail = !loading && Boolean(selectedId && selected);
  async function act(scanAction: "resume" | "cancel" | "recheck") {
    if (!selected) return;
    const signal = action.begin();
    if (!signal) return;
    setBusy(true);
    setError(null);
    try {
      await request(`/scans/${encodeURIComponent(selected.id)}/${scanAction}`, {
        method: "POST",
        signal,
        body: "{}",
      });
      if (action.owns(signal)) await refresh();
    } catch (failure) {
      if (action.owns(signal)) setError(errorMessage(failure));
    } finally {
      if (action.owns(signal)) setBusy(false);
      action.finish(signal);
    }
  }
  return (
    <section className={`page geist-page ${showDetail ? "scan-detail-page" : "scans-page"}`}>
      {!showDetail && (
        <div className="pagebar">
          <div className="page-title">
            {selectedId && (
              <Button
                className="icon-button"
                aria-label="Back to scans"
                onClick={() => navigate("scans")}
              >
                <ArrowLeft size={15} />
              </Button>
            )}
            <h1>{selected ? selected.project : "Scans"}</h1>
            <span className="muted page-count">
              {selected
                ? selected.id.slice(0, 8)
                : `${scans.length}${scans.some((scan) => scan.state === "running") ? ` · ${scans.filter((scan) => scan.state === "running").length} running` : ""}`}
            </span>
          </div>
          <div className="actions">
            <Button
              className="button icon-button"
              aria-label="Refresh scans"
              onClick={() => void refresh()}
            >
              <RefreshCw size={14} />
            </Button>
            <Button className="button primary" onClick={() => openNewScan()}>
              <PlayFill size={12} />
              Run scan
            </Button>
          </div>
        </div>
      )}
      {!showDetail && <ErrorBanner message={error} />}
      {loading ? (
        <Loading />
      ) : selectedId ? (
        selected ? (
          <ScanDetail
            key={selected.id}
            scan={selected}
            busy={busy}
            error={error}
            onAction={(scanAction) => void act(scanAction)}
            number={numbers.get(selected.id)}
            findingId={findingId}
            onRefresh={refresh}
          />
        ) : (
          <EmptyState title="Scan not found">
            This scan is no longer available.{" "}
            <a href="#/scans">Return to scans.</a>
          </EmptyState>
        )
      ) : (
        <>
          <div className="toolbar">
            <SearchField
              value={query}
              onChange={(value) => changeFilter("q", value)}
              placeholder="Filter by project or directory…"
            />
            <Select
              className="bar-filter"
              aria-label="Filter by project"
              value={project}
              onValueChange={(value) => changeFilter("project", value)}
              options={[{ value: "all", label: "All projects", icon: <GitHub size={14} /> }, ...projects.map((option) => ({ ...option, icon: <GitHub size={14} /> }))]}
            />
            <Select
              className="bar-filter"
              prefix="Status"
              aria-label="Filter by status"
              value={status}
              onValueChange={(value) => changeFilter("status", value)}
              options={[
                { value: "all", label: "All" },
                { value: "running", label: "Scanning" },
                { value: "complete", label: "Completed" },
                { value: "partial", label: "Partial" },
                { value: "failed", label: "Failed" },
                { value: "cancelled", label: "Cancelled" },
              ]}
            />
          </div>
          <div className="table-scroll scans-scroll" ref={tableRef}>
            <table className="scans-table">
              <thead>
                <tr>
                  <th>Project</th>
                  <th>Model</th>
                  <th>Status</th>
                  <th>Findings</th>
                  <th>Started</th>
                </tr>
              </thead>
              <tbody>
                {paddingTop > 0 && <tr className="scan-spacer" aria-hidden="true"><td colSpan={5} style={{height: paddingTop}} /></tr>}
                {virtualRows.map((virtual) => {
                  const scan = pageScans[virtual.index]!;
                  const href = `#/scans/${encodeURIComponent(scan.id)}`;
                  const primaryProvider = (scan.provider ?? "openai") as ProviderRef;
                  const primaryModel = scan.model;
                  const roleModels = Object.values(scan.roleModels ?? {}).filter((choice) => choice != null);
                  const isCouncil = roleModels.length > 0;
                  const counts = (
                    ["critical", "high", "medium", "low"] as const
                  )
                    .map((severity) => ({
                      severity,
                      count: scan.findings.filter(
                        (f) =>
                          f.severity === severity &&
                          f.validation !== "rejected",
                      ).length,
                    }))
                    .filter((item) => item.count);
                  const reason = scanReason(scan);
                  return (
                    <Fragment key={scan.id}>
                    <tr
                      className={`row-link${reason ? " scan-row-with-reason" : ""}`}
                      onClick={(event) => {
                        if (!(event.target as HTMLElement).closest("a"))
                          navigate("scans", scan.id);
                      }}
                    >
                      <td>
                        <a href={href} className="project-name">
                          <span className="truncate">{scan.project}</span>
                          <small className="truncate" title={scan.root}>
                            {scan.root}
                          </small>
                        </a>
                      </td>
                      <td>
                        <span className="provider-cell">
                          <ScanProviders scan={scan} />
                          <span className="truncate">
                            {isCouncil ? "Model Council" : "Single model"}
                            <small title={`${providerLabel(primaryProvider, endpoints)} · ${primaryModel}`}>{primaryModel}</small>
                          </span>
                        </span>
                      </td>
                      <td>
                        <span className={`scan-status${scan.state === "running" && scan.providerWait ? " scan-status-waiting" : ""}`}>
                          <Status value={scan.paused ? "paused" : scan.state === "running" && scan.providerWait ? "waiting" : scan.state} />
                          <span className="muted scan-elapsed" title="Total scan elapsed time">
                            {scan.state === "running" && scan.providerWait ? "Elapsed " : ""}{duration(scan.startedAt, scan.finishedAt)}
                          </span>
                        </span>
                      </td>
                      <td>
                        {scan.state === "running" ? (
                          <span className="muted">Pending</span>
                        ) : counts.length ? (
                          <span className="severity-summary">
                            {counts.slice(0, 2).map(({ severity, count }) => (
                              <span key={severity}>
                                <i className={`severity-square ${severity}`} />
                                {count}{" "}
                                {severity.charAt(0).toUpperCase() +
                                  severity.slice(1)}
                              </span>
                            ))}
                            {counts.length > 2 && (
                              <span className="muted">
                                +
                                {counts
                                  .slice(2)
                                  .reduce((sum, item) => sum + item.count, 0)}
                              </span>
                            )}
                          </span>
                        ) : (
                          <span className="muted">No findings</span>
                        )}
                      </td>
                      <td className="date-cell">
                        <span className="date-cell-inner">
                          <Tooltip content={dateTime(scan.startedAt)}>
                            <span tabIndex={0} className="date-cell-text">{relative(scan.startedAt)}</span>
                          </Tooltip>
                          <ScanRowMenu scan={scan} onRerun={rerun} />
                        </span>
                      </td>
                    </tr>
                    {reason && <tr className="scan-row-reason"><td colSpan={5}>
                      <a href={`${href}?view=progress`} title={reason} className={`scan-reason ${scan.phase === "Model guardrail stopped source review" ? "scan-reason-info" : scan.paused ? "scan-reason-paused" : "scan-reason-failed"}`}>{reason}</a>
                    </td></tr>}
                    </Fragment>
                  );
                })}
                {paddingBottom > 0 && <tr className="scan-spacer" aria-hidden="true"><td colSpan={5} style={{height: paddingBottom}} /></tr>}
              </tbody>
            </table>
            {filtered.length === 0 && (
              <EmptyState
                title={scans.length ? "No matching scans" : "No scans yet"}
                action={
                  !scans.length && (
                    <Button
                      className="button primary"
                      onClick={() => openNewScan()}
                    >
                      <PlayFill size={12} />
                      Run your first scan
                    </Button>
                  )
                }
              >
                {scans.length ? (
                  "Try another search or status filter."
                ) : (
                  <>
                    <p>
                      Run a scan of any local project to review its findings
                      here.
                    </p>
                    <code>openhack scan /path/to/project</code>
                  </>
                )}
              </EmptyState>
            )}
          </div>
          <footer className="table-footer">
            <span>{filtered.length} scan{filtered.length === 1 ? "" : "s"}{filtered.length > SCANS_PER_PAGE ? ` · ${from}–${to} shown` : ""}</span>
            {pages > 1 && <nav className="table-pagination" aria-label="Scan pages">
              <Button className="button" disabled={page === 1} onClick={() => changePage(page - 1)}>Previous</Button>
              <span>Page {page} of {pages}</span>
              <Button className="button" disabled={page === pages} onClick={() => changePage(page + 1)}>Next</Button>
            </nav>}
          </footer>
        </>
      )}
    </section>
  );
}
