import { Dialog as BaseDialog } from "@base-ui/react/dialog";
import { useEffect, useState, type ReactNode } from "react";
import type { FindingRecord, Report } from "../../../src/shared/contracts";
import type { PentestFindingRecord, PentestResponse, PentestRunDetail, PentestRunResponse } from "../../../src/shared/pentest";
import { providerLabel, type ProviderRef } from "../../../src/shared/providers";
import { useEndpoints } from "./provider-icons";
import { errorMessage, request } from "../api";
import { routeHash } from "../App";
import { RunStatus, money, runDuration } from "../pages/pentests/parts";
import { FindingDetail, isPentestFinding, type InboxFinding } from "./FindingsInbox";
import { PentestFindingDetail } from "./PentestFindingDetail";
import { ArrowLeft, ArrowUpRight, X } from "./nucleo-icons";
import { ErrorBanner, Loading, Status, dateTime } from "./ui";
import { VirtualRows } from "./VirtualRows";

/**
 * The chat's side sheet (company/app citation sheet): anything an answer cites
 * (a finding, scan, pentest or pentest run) opens here so the chat stays in
 * place. Items link to each other inside the sheet with Back; "Open full page"
 * goes to the dashboard page.
 */
export type SheetEntry =
  | { kind: "finding"; key: string }
  | { kind: "scan"; id: string }
  | { kind: "pentest"; id: string }
  | { kind: "run"; pentestId: string; runId: string };

const pentestHref = (...segments: string[]) => `#/pentests${segments.map((segment) => `/${encodeURIComponent(segment)}`).join("")}`;
function fullPage(entry: SheetEntry): string {
  if (entry.kind === "finding") return routeHash("findings", entry.key);
  if (entry.kind === "scan") return routeHash("scans", entry.id);
  if (entry.kind === "pentest") return pentestHref(entry.id);
  return pentestHref(entry.pentestId, "runs", entry.runId);
}
const TITLES: Record<SheetEntry["kind"], string> = { finding: "Finding", scan: "Scan", pentest: "Pentest", run: "Pentest run" };

export function EntitySheet({ stack, findings, scans, onPush, onBack, onClose, onSaved }: {
  stack: SheetEntry[];
  findings: InboxFinding[];
  scans: Report[];
  onPush: (entry: SheetEntry) => void;
  onBack: () => void;
  onClose: () => void;
  onSaved: () => Promise<void>;
}) {
  const entry = stack.at(-1);
  // Keep the last entry while the sheet animates closed.
  const [shown, setShown] = useState(entry);
  useEffect(() => { if (entry) setShown(entry); }, [entry]);
  const current = entry ?? shown;
  return (
    <BaseDialog.Root open={!!entry} onOpenChange={(open) => { if (!open) onClose(); }}>
      <BaseDialog.Portal>
        <BaseDialog.Backdrop className="dialog-backdrop sheet-backdrop" />
        <BaseDialog.Popup className="sheet sheet-wide">
          <div className="sheet-header">
            <div className="sheet-header-title">
              {stack.length > 1 && (
                <button type="button" className="icon-button" aria-label="Back" onClick={onBack}>
                  <ArrowLeft size={15} />
                </button>
              )}
              <BaseDialog.Title className="sheet-title">{current ? TITLES[current.kind] : ""}</BaseDialog.Title>
            </div>
            <div className="sheet-header-actions">
              {current && (
                <a className="button home-header-button" href={fullPage(current)} onClick={onClose}>
                  <ArrowUpRight size={13} />
                  Open full page
                </a>
              )}
              <BaseDialog.Close className="icon-button" aria-label="Close">
                <X size={16} />
              </BaseDialog.Close>
            </div>
          </div>
          <BaseDialog.Description className="sr-only">A quick look at this item. Open its full page for everything.</BaseDialog.Description>
          <div className="sheet-entity">
            {current?.kind === "finding" && <FindingView key={current.key} findingKey={current.key} findings={findings} onSaved={onSaved} />}
            {current?.kind === "scan" && <ScanView key={current.id} scanId={current.id} scans={scans} onOpen={onPush} onChanged={onSaved} />}
            {current?.kind === "pentest" && <PentestView key={current.id} pentestId={current.id} findings={findings} onOpen={onPush} />}
            {current?.kind === "run" && <RunView key={current.runId} pentestId={current.pentestId} runId={current.runId} findings={findings} onOpen={onPush} />}
          </div>
        </BaseDialog.Popup>
      </BaseDialog.Portal>
    </BaseDialog.Root>
  );
}

/* ── Finding ───────────────────────────────────────────────────────────── */

function FindingView({ findingKey, findings, onSaved }: { findingKey: string; findings: InboxFinding[]; onSaved: () => Promise<void> }) {
  const listed = findings.find((item) => item.key === findingKey);
  // Findings from older scans aren't in the live list; load them by key.
  const [loaded, setLoaded] = useState<FindingRecord>();
  const [error, setError] = useState<string | null>(null);
  const codeKey = findingKey.split(":").length === 2;
  useEffect(() => {
    if (listed || !codeKey) return;
    const controller = new AbortController();
    void request<{ finding: FindingRecord }>(`/findings/${encodeURIComponent(findingKey)}`, { signal: controller.signal })
      .then((result) => setLoaded(result.finding))
      .catch((failure) => { if (!controller.signal.aborted) setError(errorMessage(failure)); });
    return () => controller.abort();
  }, [findingKey, listed, codeKey]);
  const finding = listed ?? loaded;
  if (finding && isPentestFinding(finding)) return <PentestFindingDetail finding={finding as PentestFindingRecord} onSaved={() => onSaved()} />;
  if (finding) return <FindingDetail finding={finding as FindingRecord} onSaved={() => onSaved()} />;
  if (error || !codeKey) return <SheetMessage>{error ?? "This finding is from an older pentest run. Open its full page to see it."}</SheetMessage>;
  return <Loading />;
}

/* ── Scan ──────────────────────────────────────────────────────────────── */

function coverage(scan: Report): string | undefined {
  if (scan.state === "running") return "This scan is still running; findings appear when it finishes.";
  if (scan.paused?.reason === "spend") return `This scan is partial because it reached the $${scan.paused.limitUsd} spend limit. Resume after reviewing the limit to continue.`;
  if (scan.state === "failed" || scan.state === "cancelled") return `This scan ${scan.state === "failed" ? "failed" : "was stopped"} before it finished, so its results have partial coverage.`;
  if (scan.state === "partial") return "Some analysis did not complete, so these results have partial coverage.";
  if (scan.inventory.limited) return "The project was larger than the file limit, so some files were not reviewed.";
  return undefined;
}

function ScanView({ scanId, scans, onOpen, onChanged }: { scanId: string; scans: Report[]; onOpen: (entry: SheetEntry) => void; onChanged: () => Promise<void> }) {
  const scan = scans.find((item) => item.id === scanId);
  const endpoints = useEndpoints();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  if (!scan) return <SheetMessage>This scan is no longer available.</SheetMessage>;
  const number = [...scans].sort((a, b) => a.startedAt.localeCompare(b.startedAt) || a.id.localeCompare(b.id)).findIndex((item) => item.id === scan.id) + 1;
  const findings = scan.state === "running" ? [] : scan.findings.filter((finding) => finding.validation !== "rejected");
  const resumable = (scan.state === "cancelled" || scan.state === "failed" || scan.state === "partial") && scan.execution?.planVersion === 2;
  const warning = coverage(scan);
  async function act(action: "resume" | "cancel") {
    setBusy(true);
    setError(null);
    try {
      await request(`/scans/${encodeURIComponent(scanId)}/${action}`, { method: "POST", body: "{}" });
      await onChanged();
    } catch (failure) { setError(errorMessage(failure)); }
    finally { setBusy(false); }
  }
  return (
    <div className="sheet-view">
      <div className="sheet-view-head">
        <h2 className="sheet-view-title">Scan #{number} · {scan.project}</h2>
        <div className="sheet-view-actions">
          {scan.state === "running" && <button type="button" className="button" disabled={busy} onClick={() => void act("cancel")}>Stop</button>}
          {resumable && <button type="button" className="button primary" disabled={busy} onClick={() => void act("resume")}>Resume</button>}
        </div>
      </div>
      <Facts items={[
        ["Status", <Status key="s" value={scan.paused ? "paused" : scan.state} />],
        ["Phase", scan.phase],
        ["Model", `${scan.provider ? `${providerLabel(scan.provider as ProviderRef, endpoints)} · ` : ""}${scan.model}`],
        ["Started", dateTime(scan.startedAt)],
        ...(scan.finishedAt ? [["Finished", dateTime(scan.finishedAt)] as [string, ReactNode]] : []),
        ["Files", `${scan.inventory.files} reviewed`],
        ["Folder", <code key="f" className="sheet-code">{scan.root}</code>],
      ]} />
      {warning && <p className="sheet-warning">{warning}</p>}
      <ErrorBanner message={error ?? scan.error ?? null} />
      <section className="sheet-section">
        <h3>Findings <span className="muted">{findings.length}</span></h3>
        {scan.state === "running" ? <p className="muted">Findings appear when the scan finishes.</p>
          : findings.length === 0 ? <p className="muted">No findings.</p>
          : <VirtualRows items={findings} itemKey={(finding) => finding.id} estimateSize={38}
              render={(finding) => <SheetRow severity={finding.severity} title={finding.title} meta={`${finding.file}:${finding.line}`} onClick={() => onOpen({ kind: "finding", key: `${scan.id}:${finding.id}` })} />} />}
      </section>
    </div>
  );
}

/* ── Pentest ───────────────────────────────────────────────────────────── */

function usePolled<T>(path: string, running: (value: T) => boolean) {
  const [value, setValue] = useState<T>();
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    let active = true;
    let timer: ReturnType<typeof setTimeout>;
    const load = async () => {
      try {
        const result = await request<T>(path);
        if (!active) return;
        setValue(result);
        if (running(result)) timer = setTimeout(load, 3000);
      } catch (failure) { if (active) setError(errorMessage(failure)); }
    };
    void load();
    return () => { active = false; clearTimeout(timer); };
    // running is a pure predicate; the path decides what to load.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [path]);
  return { value, error };
}

function PentestView({ pentestId, findings, onOpen }: { pentestId: string; findings: InboxFinding[]; onOpen: (entry: SheetEntry) => void }) {
  const { value, error } = usePolled<PentestResponse>(`/pentests/${encodeURIComponent(pentestId)}`, (result) => result.runs.some((run) => run.state === "running" || run.state === "queued"));
  if (error) return <SheetMessage>{error}</SheetMessage>;
  if (!value) return <Loading />;
  const { pentest, runs } = value;
  const own = findings.filter((finding): finding is PentestFindingRecord => isPentestFinding(finding) && finding.engagementId === pentest.id && finding.validation !== "rejected");
  return (
    <div className="sheet-view">
      <div className="sheet-view-head"><h2 className="sheet-view-title">{pentest.name}</h2></div>
      {pentest.description && <p className="sheet-text">{pentest.description}</p>}
      <Facts items={[
        ["Target", <code key="t" className="sheet-code">{pentest.targetUrl}</code>],
        ["Scope", pentest.scope.length ? pentest.scope.join(", ") : "The target's host"],
        ["Authorized by", `${pentest.authorization.authorizedBy}${pentest.authorization.reference ? ` (${pentest.authorization.reference})` : ""}`],
        ["Budget", `${pentest.budget.minutes} min · ${money(pentest.budget.usd)}`],
        ["Rules", `${pentest.rules.maxRequestsPerSecond} requests/s · ${pentest.rules.destructive ? "destructive tests allowed" : "non-destructive"}${pentest.rules.allowLocalTargets ? " · local targets allowed" : ""}`],
      ]} />
      <section className="sheet-section">
        <h3>Findings <span className="muted">{own.length}</span></h3>
        {own.length === 0 ? <p className="muted">{runs.length ? "No findings in the latest run." : "Not run yet."}</p>
          : <VirtualRows items={own} itemKey={(finding) => finding.key} estimateSize={38}
              render={(finding) => <SheetRow severity={finding.severity} title={finding.title} meta={finding.endpoint} onClick={() => onOpen({ kind: "finding", key: finding.key })} />} />}
      </section>
      <section className="sheet-section">
        <h3>Runs <span className="muted">{runs.length}</span></h3>
        {runs.length === 0 ? <p className="muted">No runs yet.</p> : runs.map((run) => (
          <button key={run.id} type="button" className="sheet-row" onClick={() => onOpen({ kind: "run", pentestId: pentest.id, runId: run.id })}>
            <RunStatus state={run.state} paused={run.paused} />
            <span className="sheet-row-title">{dateTime(run.startedAt)}</span>
            <span className="sheet-row-meta">{run.findings} finding{run.findings === 1 ? "" : "s"} · {runDuration(run.startedAt, run.finishedAt)}</span>
          </button>
        ))}
      </section>
    </div>
  );
}

function RunView({ pentestId, runId, findings, onOpen }: { pentestId: string; runId: string; findings: InboxFinding[]; onOpen: (entry: SheetEntry) => void }) {
  const { value, error } = usePolled<PentestRunResponse>(`/pentests/${encodeURIComponent(pentestId)}/runs/${encodeURIComponent(runId)}`, (result) => result.run.state === "running" || result.run.state === "queued");
  if (error) return <SheetMessage>{error}</SheetMessage>;
  if (!value) return <Loading />;
  const run: PentestRunDetail = value.run;
  const reported = (run.report?.findings ?? []).filter((finding) => finding.validation !== "rejected");
  const listed = new Set(findings.map((finding) => finding.key));
  return (
    <div className="sheet-view">
      <div className="sheet-view-head"><h2 className="sheet-view-title">Run of {dateTime(run.startedAt)}</h2></div>
      <Facts items={[
        ["Status", <RunStatus key="s" state={run.state} paused={run.paused} />],
        ["Phase", run.phase],
        ["Model", `${run.provider ? `${run.provider} · ` : ""}${run.model}`],
        ["Duration", runDuration(run.startedAt, run.finishedAt)],
        ...(run.costUnknown ? [["Cost", "Unknown: no published model price"] as [string, ReactNode]]
          : run.estimatedCostUsd !== undefined ? [["Cost", money(run.estimatedCostUsd)] as [string, ReactNode]] : []),
      ]} />
      <ErrorBanner message={run.error ?? null} />
      <section className="sheet-section">
        <h3>Findings <span className="muted">{reported.length}</span></h3>
        {run.state === "running" || run.state === "queued" ? <p className="muted">Findings appear when the run finishes.</p>
          : reported.length === 0 ? <p className="muted">No findings.</p>
          : <VirtualRows items={reported} itemKey={(finding) => finding.id} estimateSize={38} render={(finding) => {
            const key = `${pentestId}:${runId}:${finding.id}`;
            return <SheetRow severity={finding.severity} title={finding.title} meta={finding.endpoint} onClick={listed.has(key) ? () => onOpen({ kind: "finding", key }) : undefined} />;
          }} />}
      </section>
    </div>
  );
}

/* ── Shared pieces ─────────────────────────────────────────────────────── */

function Facts({ items }: { items: [string, ReactNode][] }) {
  return (
    <dl className="sheet-facts">
      {items.map(([label, value]) => (
        <div key={label} className="sheet-fact">
          <dt>{label}</dt>
          <dd>{value}</dd>
        </div>
      ))}
    </dl>
  );
}

function SheetRow({ severity, title, meta, onClick }: { severity: string; title: string; meta: string; onClick?: () => void }) {
  const content = (
    <>
      <span className={`chat-chip-dot severity-dot-${severity}`} aria-hidden="true" />
      <span className="sheet-row-title">{title}</span>
      <span className="sheet-row-meta">{meta}</span>
    </>
  );
  return onClick
    ? <button type="button" className="sheet-row" onClick={onClick}>{content}</button>
    : <div className="sheet-row sheet-row-static">{content}</div>;
}

function SheetMessage({ children }: { children: ReactNode }) {
  return <p className="sheet-empty sheet-message">{children}</p>;
}
