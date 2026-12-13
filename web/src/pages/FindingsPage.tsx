import { projectOptions } from "../project-options";
import { Button } from "../components/controls/Button";
import { Checkbox } from "../components/controls/Checkbox";
import { Select } from "../components/controls/Select";
import { GitHub, RefreshCw } from "../components/nucleo-icons";
import type { FindingRecord } from "../../../src/shared/contracts";
import { routeHash } from "../App";
import { currentQuery, useUrlState } from "../url-state";
import { EmptyState, Loading } from "../components/ui";
import { CopyForAgent } from "../components/CopyForAgent";
import { findingsMarkdown } from "../agent-markdown";
import { FindingsInbox } from "../components/FindingsInbox";

export function FindingsPage({
  findings,
  loading,
  selectedId,
  refresh,
}: {
  findings: FindingRecord[];
  loading: boolean;
  selectedId?: string;
  refresh: () => Promise<void>;
}) {
  // Filters live in the URL, so a refresh or a shared link shows the same list.
  const [project, setProject] = useUrlState("project", "all");
  const [rejected, setRejected] = useUrlState("rejected", "");
  const includeRejected = rejected === "1";
  const setIncludeRejected = (value: boolean) => setRejected(value ? "1" : "");
  const projects = projectOptions(findings);
  const scoped = findings.filter(
    (finding) =>
      (includeRejected || finding.validation !== "rejected") &&
      (project === "all" || finding.root === project),
  );
  const open = scoped.filter((finding) => finding.status === "open").length;
  const header = (
    <div className="inbox-topbar">
      <div className="page-title">
        <h1>Findings</h1>
        <span className="muted">{open} open</span>
      </div>
      <div className="actions">
        <label className="checkbox-label">
          <Checkbox
            checked={includeRejected}
            onCheckedChange={setIncludeRejected}
            aria-label="Include rejected findings"
          />
          Include rejected
        </label>
        <CopyForAgent
          disabled={!open}
          label={open > 1 ? `Copy ${open} open for Agent` : "Copy for Agent"}
          markdown={() =>
            findingsMarkdown(
              scoped.filter((finding) => finding.status === "open"),
              project === "all" ? {} : { project: scoped[0]?.project, root: project },
            )
          }
        />
        <Button
          className="button icon-button"
          aria-label="Refresh findings"
          onClick={() => void refresh()}
        >
          <RefreshCw size={14} />
        </Button>
      </div>
    </div>
  );
  const projectFilter = (
    <Select
      className="inbox-project"
      aria-label="Filter by project"
      value={project}
      onValueChange={setProject}
      options={[{ value: "all", label: "All projects", icon: <GitHub size={14} /> }, ...projects.map((option) => ({ ...option, icon: <GitHub size={14} /> }))]}
    />
  );
  return (
    <section className="page">
      {loading ? (
        <>
          {header}
          <Loading />
        </>
      ) : findings.length === 0 && !selectedId ? (
        <>
          {header}
          <EmptyState title="No findings yet">
            Findings from your latest project scans will appear here.
          </EmptyState>
        </>
      ) : (
        <FindingsInbox
          findings={scoped}
          selectedId={selectedId}
          hrefFor={(key) => `${routeHash("findings", key)}${currentQuery()}`}
          listHref={`${routeHash("findings")}${currentQuery()}`}
          groupBy="project"
          loadMissing
          onSaved={() => refresh()}
          listHeader={projectFilter}
          detailHeader={header}
        />
      )}
    </section>
  );
}
