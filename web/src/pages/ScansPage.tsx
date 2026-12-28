import { projectHash } from "../project-options";
import { Button } from "../components/controls/Button";
import { useEffect, useState } from "react";
import { useRequestGate } from "../use-request-gate";
import { ArrowLeft, PlayFill, RefreshCw } from "../components/nucleo-icons";
import type { Report } from "../../../src/shared/contracts";
import { navigate } from "../App";
import { request, errorMessage } from "../api";
import {
  EmptyState,
  ErrorBanner,
  Loading,
} from "../components/ui";
import { openNewScan } from "./NewScanPage";
import { ScansList, scanNumbers } from "../components/ScansList";
import { ScanExportMenu } from "../components/ScanExportMenu";
import { useUrlState } from "../url-state";
import { scanMatchesFilter, type ScanExportFilter } from "../../../src/shared/scan-export";
import { ScanDetail } from "./ScanDetail";

export function ScansPage({
  scans,
  loading,
  selectedId,
  findingId,
  project,
  refresh,
}: {
  scans: Report[];
  loading: boolean;
  selectedId?: string;
  findingId?: string;
  /** The project this scan was opened from; its links and breadcrumb then stay inside it. */
  project?: { slug: string; name: string };
  refresh: () => Promise<void>;
}) {
  const action = useRequestGate();
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    setBusy(false);
    setError(null);
    return () => action.cancel();
  }, [selectedId, action]);
  const selected = scans.find((scan) => scan.id === selectedId);
  const numbers = scanNumbers(scans);
  // The list's own filters, read from the same URL. The Export menu downloads exactly the scans
  // the list shows: ScansList and the server apply the same filter.
  const [query] = useUrlState("q", "");
  const [status] = useUrlState("status", "all");
  const [projectFilter] = useUrlState("project", "all");
  const exportFilter = { status, project: projectFilter, q: query } as ScanExportFilter;
  const exportCount = scans.filter((scan) => scanMatchesFilter(scan, exportFilter)).length;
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
                onClick={() => { if (project) window.location.hash = projectHash(project.slug, "scans").slice(1); else navigate("scans"); }}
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
            {!selectedId && <ScanExportMenu filter={exportFilter} count={exportCount} />}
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
            project={project}
            onRefresh={refresh}
          />
        ) : (
          <EmptyState title="Scan not found">
            This scan is no longer available.{" "}
            <a href={project ? projectHash(project.slug, "scans") : "#/scans"}>Return to scans.</a>
          </EmptyState>
        )
      ) : (
        <ScansList scans={scans} numbers={numbers} />
      )}
    </section>
  );
}
