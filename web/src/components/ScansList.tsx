import { useVirtualizer } from "@tanstack/react-virtual";
import { Fragment, useRef } from "react";
import type { Report } from "../../../src/shared/contracts";
import { providerLabel, type ProviderRef } from "../../../src/shared/providers";
import { routeHash } from "../App";
import { openNewScan, openScanAgain } from "../pages/NewScanPage";
import { projectHash, projectOptions } from "../project-options";
import { scanPage } from "../scan-pagination";
import { setUrlParams, useUrlState } from "../url-state";
import { Button } from "./controls/Button";
import { Select } from "./controls/Select";
import { Tooltip } from "./controls/Tooltip";
import { SeverityCounts, TableFooter } from "./ListTable";
import { ProjectIcon } from "./ProjectIcon";
import { PlayFill } from "./nucleo-icons";
import { useEndpoints } from "./provider-icons";
import { ScanProviders } from "./ScanProviders";
import { ScanRowMenu } from "./ScanRowMenu";
import { scanMatchesFilter, type ScanExportFilter } from "../../../src/shared/scan-export";
import { dateTime, duration, EmptyState, relative, SearchField, Status } from "./ui";

/** Chronological scan numbers across the workspace, oldest first (#1), like company/app. */
export function scanNumbers(scans: readonly Report[]) {
  return new Map([...scans]
    .sort((a, b) => a.startedAt.localeCompare(b.startedAt) || a.id.localeCompare(b.id))
    .map((scan, index) => [scan.id, index + 1]));
}

function scanReason(scan: Report): string | undefined {
  if (scan.state === "partial" && scan.phase === "Model guardrail stopped source review")
    return `Model guardrail prevented complete coverage. ${scan.error ?? "Some source remains unreviewed."}`;
  if (scan.paused?.reason === "credits" && scan.paused.billingSetup)
    return `Paused because ${scan.error ?? "API billing is not configured. Set up billing, then resume this scan."}`;
  if (scan.paused?.reason === "credits") return "Paused because there are not enough credits. Add credits, then resume this scan.";
  if (scan.paused?.reason === "spend") return `Paused at this scan's $${scan.paused.limitUsd} spend limit.`;
  return scan.state === "failed" ? scan.error : undefined;
}

/** The filters, table and pages of scans: every scan, or with `slug` one project's, which then open inside that project. */
export function ScansList({ scans, numbers, slug }: { scans: Report[]; numbers: Map<string, number>; slug?: string }) {
  const endpoints = useEndpoints();
  // Filters live in the URL, so a refresh or a shared link shows the same list.
  const [query] = useUrlState("q", "");
  const [status] = useUrlState("status", "all");
  const [project] = useUrlState("project", "all");
  const [pageParam, setPage] = useUrlState("page", "1");
  const tableRef = useRef<HTMLDivElement>(null);
  const projects = projectOptions(scans);
  const scanHref = (scan: Report) => slug ? projectHash(slug, "scans", scan.id) : routeHash("scans", scan.id);
  // Every scan is filtered as the server filters an export, so the Scans page's Export menu downloads
  // what this list shows. A project's list searches its scans' numbers and models instead.
  const filtered = scans.filter((scan) => slug
    ? (status === "all" || scan.state === status) &&
      `#${numbers.get(scan.id)} ${scan.model} ${scan.id}`.toLowerCase().includes(query.toLowerCase())
    : scanMatchesFilter(scan, { status, project, q: query } as ScanExportFilter));
  const paged = scanPage(filtered, pageParam);
  const pageScans = paged.rows;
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
  return (
    <>
      <div className="toolbar">
        <SearchField
          value={query}
          onChange={(value) => changeFilter("q", value)}
          placeholder={slug ? "Filter by model or scan number…" : "Filter by project or directory…"}
        />
        {!slug && (
          <Select
            className="bar-filter"
            aria-label="Filter by project"
            searchable
            value={project}
            onValueChange={(value) => changeFilter("project", value)}
            options={[{ value: "all", label: "All projects", icon: <ProjectIcon /> }, ...projects.map((option) => ({ ...option, icon: <ProjectIcon root={option.value} /> }))]}
          />
        )}
        <Select
          className="bar-filter"
          prefix="Status"
          aria-label="Filter by status"
          searchable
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
              <th>{slug ? "Scan" : "Project"}</th>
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
              const href = scanHref(scan);
              const primaryProvider = (scan.provider ?? "openai") as ProviderRef;
              const primaryModel = scan.model;
              const roleModels = Object.values(scan.roleModels ?? {}).filter((choice) => choice != null);
              const isCouncil = roleModels.length > 0;
              const count = (severity: Report["findings"][number]["severity"]) =>
                scan.findings.filter((f) => f.severity === severity && f.validation !== "rejected").length;
              const reason = scanReason(scan);
              return (
                <Fragment key={scan.id}>
                <tr
                  className={`row-link${reason ? " scan-row-with-reason" : ""}`}
                  onClick={(event) => {
                    if (!(event.target as HTMLElement).closest("a"))
                      window.location.hash = href.slice(1);
                  }}
                >
                  <td>
                    <a href={href} className="project-name">
                      <span className="truncate">{slug ? `Scan #${numbers.get(scan.id)}` : scan.project}</span>
                      <small className="truncate" title={slug ? undefined : scan.root}>
                        {slug ? dateTime(scan.startedAt) : scan.root}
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
                    ) : (
                      <SeverityCounts open={{ critical: count("critical"), high: count("high"), medium: count("medium"), low: count("low") }} empty="No findings" />
                    )}
                  </td>
                  <td className="date-cell">
                    <span className="date-cell-inner">
                      <Tooltip content={dateTime(scan.startedAt)}>
                        <span tabIndex={0} className="date-cell-text">{relative(scan.startedAt)}</span>
                      </Tooltip>
                      <ScanRowMenu scan={scan} href={href} onRerun={(again) => openScanAgain(again, slug)} />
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
            noResults={scans.length > 0}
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
      <TableFooter noun="scan" total={filtered.length} paged={paged} onPage={changePage} />
    </>
  );
}
