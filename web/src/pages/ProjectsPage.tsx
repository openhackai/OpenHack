import type { FindingRecord, Report } from "../../../src/shared/contracts";
import { navigate, routeHash } from "../App";
import { Button } from "../components/controls/Button";
import { Tooltip } from "../components/controls/Tooltip";
import { openNewScan } from "./NewScanPage";
import { ChevronRight, GitHub, Play, Plus } from "../components/nucleo-icons";
import { dateTime, EmptyState, Loading, relative, SearchField, Status } from "../components/ui";
import { projectOptions } from "../project-options";
import { useUrlState } from "../url-state";

const SEVERITIES = ["critical", "high", "medium", "low"] as const;

/**
 * Projects (company/app Repositories list): every folder scanned on this
 * machine, with its open findings and latest scan. A project opens its latest scan.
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
  const [query, setQuery] = useUrlState("q", "");
  const setScanPath = (path: string) => openNewScan({ path });
  const labels = new Map(projectOptions(scans).map((option) => [option.value, option.label]));
  const projects = [...labels.keys()].map((root) => {
    const projectScans = scans.filter((scan) => scan.root === root);
    const open = findings.filter((finding) => finding.root === root && finding.status === "open" && finding.validation !== "rejected");
    return {
      root,
      name: labels.get(root)!,
      latest: projectScans[0]!,
      scans: projectScans.length,
      open: SEVERITIES.map((severity) => ({ severity, count: open.filter((finding) => finding.severity === severity).length })),
    };
  });
  const filtered = projects.filter((project) => `${project.name} ${project.root}`.toLowerCase().includes(query.toLowerCase()));

  return (
    <section className="page">
      <div className="pagebar">
        <div className="page-title">
          <h1>Projects</h1>
          {projects.length > 0 && <span className="muted">{projects.length} on this machine</span>}
        </div>
        <div className="actions">
          <Button className="button primary" onClick={() => setScanPath("")}>
            <Plus size={12} />
            Add project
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
              <Play size={12} />
              Scan a project
            </Button>
          }
        >
          A project appears here after its first scan.
        </EmptyState>
      ) : (
        <>
          <div className="toolbar">
            <SearchField value={query} onChange={setQuery} placeholder="Search projects" />
          </div>
          <div className="table-scroll">
            {/* Explicit roles preserve table semantics when mobile rows use CSS grid. */}
            <table className="projects-table" role="table" aria-label="Projects">
              <thead role="rowgroup">
                <tr role="row">
                  <th role="columnheader" scope="col">Project</th>
                  <th role="columnheader" scope="col">Open findings</th>
                  <th role="columnheader" scope="col">Last scan</th>
                  <th role="columnheader" scope="col">Scans</th>
                  <th role="columnheader" scope="col" aria-label="Actions" />
                </tr>
              </thead>
              <tbody role="rowgroup">
                {filtered.map((project) => {
                  const href = routeHash("scans", project.latest.id);
                  const counts = project.open.filter((item) => item.count);
                  return (
                    <tr
                      role="row"
                      key={project.root}
                      className="row-link"
                      onClick={(event) => {
                        if (!(event.target as HTMLElement).closest("a, button")) window.location.hash = href.slice(1);
                      }}
                    >
                      <td role="cell">
                        <a href={href} className="project-cell">
                          <GitHub size={16} />
                          <span className="project-name">
                            <span className="truncate">{project.name}</span>
                            <small className="truncate" title={project.root}>{project.root}</small>
                          </span>
                        </a>
                      </td>
                      <td role="cell">
                        {project.latest.state === "running" && !counts.length ? (
                          <span className="muted">Scanning</span>
                        ) : counts.length ? (
                          <span className="severity-summary">
                            {counts.map(({ severity, count }) => (
                              <span key={severity} title={`${count} ${severity}`}>
                                <i className={`severity-square ${severity}`} />
                                {count}
                              </span>
                            ))}
                          </span>
                        ) : (
                          <span className="muted">No open findings</span>
                        )}
                      </td>
                      <td role="cell">
                        <span className="project-scan">
                          <Tooltip content={dateTime(project.latest.startedAt)}>
                            <span tabIndex={0}>{relative(project.latest.startedAt)}</span>
                          </Tooltip>
                          <Status value={project.latest.paused ? "paused" : project.latest.state} />
                        </span>
                      </td>
                      <td className="muted" role="cell">
                        {project.scans}
                        <span className="project-count-label">{project.scans === 1 ? " scan" : " scans"}</span>
                      </td>
                      <td role="cell">
                        <span className="project-actions">
                          <ChevronRight size={12} className="project-chevron" />
                        </span>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
            {filtered.length === 0 && (
              <EmptyState title="No matching projects">Try another search.</EmptyState>
            )}
          </div>
        </>
      )}
    </section>
  );
}
