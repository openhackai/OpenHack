import { useRef } from "react";
import type { FindingRecord, Report } from "../../../src/shared/contracts";
import { Button } from "../components/controls/Button";
import { Tooltip } from "../components/controls/Tooltip";
import { openNewScan } from "./NewScanPage";
import { SeverityCounts, TableFooter } from "../components/ListTable";
import { ProjectIcon } from "../components/ProjectIcon";
import { PlayFill, Plus } from "../components/nucleo-icons";
import { dateTime, duration, EmptyState, Loading, relative, SearchField, Status } from "../components/ui";
import { projectHash, projectOptions, projectSlugs } from "../project-options";
import { scanPage } from "../scan-pagination";
import { setUrlParams, useUrlState } from "../url-state";

/**
 * Projects (company/app Repositories list): every folder scanned on this
 * machine, with its open findings and latest scan. A project opens its own page.
 */
export function ProjectsPage({
  scans,
  findings,
  loading,
  refresh,
}: {
  scans: Report[];
  findings: FindingRecord[];
  loading: boolean;
  refresh: () => Promise<void>;
}) {
  const [query] = useUrlState("q", "");
  const [pageParam, setPage] = useUrlState("page", "1");
  const tableRef = useRef<HTMLDivElement>(null);
  const setScanPath = (path: string) => openNewScan({ path });
  const labels = new Map(projectOptions(scans).map((option) => [option.value, option.label]));
  const slugs = projectSlugs(scans);
  const projects = [...labels.keys()].map((root) => {
    const projectScans = scans.filter((scan) => scan.root === root);
    const open = findings.filter((finding) => finding.root === root && finding.status === "open" && finding.validation !== "rejected");
    const count = (severity: FindingRecord["severity"]) => open.filter((finding) => finding.severity === severity).length;
    return {
      root,
      name: labels.get(root)!,
      latest: projectScans[0]!,
      scans: projectScans.length,
      open: { critical: count("critical"), high: count("high"), medium: count("medium"), low: count("low") },
    };
  });
  const filtered = projects.filter((project) => `${project.name} ${project.root}`.toLowerCase().includes(query.toLowerCase()));
  const paged = scanPage(filtered, pageParam);
  const toTop = () => tableRef.current?.scrollTo({ top: 0 });

  return (
    <section className="page geist-page">
      <div className="pagebar">
        <div className="page-title">
          <h1>Projects</h1>
          {projects.length > 0 && <span className="muted page-count" aria-label={`${projects.length} on this machine`}>{projects.length}</span>}
        </div>
        <div className="actions">
          <Button className="button primary" onClick={() => setScanPath("")}>
            <Plus size={14} strokeWidth={2.25} />
            Scan new project
          </Button>
        </div>
      </div>
      {loading ? (
        <Loading />
      ) : projects.length === 0 ? (
        <EmptyState
          title="No projects yet"
          action={
            <Button className="button primary" onClick={() => setScanPath("")}>
              <PlayFill size={12} />
              Scan a project
            </Button>
          }
        >
          A project appears here after its first scan.
        </EmptyState>
      ) : (
        <>
          <div className="toolbar">
            <SearchField value={query} onChange={(value) => { setUrlParams({ q: value, page: null }); toTop(); }} placeholder="Search projects" />
          </div>
          <div className="table-scroll scans-scroll" ref={tableRef}>
            <table className="scans-table list-table">
              <thead>
                <tr>
                  <th>Project</th>
                  <th>Scans</th>
                  <th>Status</th>
                  <th>Open findings</th>
                  <th>Last scan</th>
                </tr>
              </thead>
              <tbody>
                {paged.rows.map((project) => {
                  const href = projectHash(slugs.get(project.root)!);
                  const { latest } = project;
                  return (
                    <tr
                      key={project.root}
                      className="row-link"
                      onClick={(event) => {
                        if (!(event.target as HTMLElement).closest("a, button")) window.location.hash = href.slice(1);
                      }}
                    >
                      <td>
                        <a href={href} className="project-cell">
                          <ProjectIcon root={project.root} size={16} />
                          <span className="project-name">
                            <span className="truncate" title={project.name}>{project.name}</span>
                            <small className="truncate" title={project.root}>{project.root}</small>
                          </span>
                        </a>
                      </td>
                      <td><span className="muted list-number">{project.scans}</span></td>
                      <td>
                        <span className="scan-status">
                          <Status value={latest.paused ? "paused" : latest.state} />
                          <span className="muted scan-elapsed" title="How long the last scan took">{duration(latest.startedAt, latest.finishedAt)}</span>
                        </span>
                      </td>
                      <td>
                        <SeverityCounts open={project.open} empty={latest.state === "running" ? "Scanning" : "No open findings"} />
                      </td>
                      <td className="date-cell">
                        <Tooltip content={dateTime(latest.startedAt)}>
                          <span tabIndex={0}>{relative(latest.startedAt)}</span>
                        </Tooltip>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
            {filtered.length === 0 && (
              <EmptyState title="No matching projects" noResults>Try another search.</EmptyState>
            )}
          </div>
          <TableFooter noun="project" total={filtered.length} paged={paged} onPage={(next) => { setPage(String(next)); toTop(); }} />
        </>
      )}
    </section>
  );
}
