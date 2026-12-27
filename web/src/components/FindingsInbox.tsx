import { Button } from "./controls/Button";
import { Select } from "./controls/Select";
import { Textarea } from "./controls/Textarea";
import { Tooltip } from "./controls/Tooltip";
import { Input } from "./controls/Input";
import {
  useEffect,
  useMemo,
  useRef,
  useState,
  type FormEvent,
  type ReactNode,
} from "react";
import { useVirtualizer } from "@tanstack/react-virtual";
import { useRequestGate } from "../use-request-gate";
import {
  ArrowLeft,
  ArrowUpRight,
  Check,
  ChevronDown,
  ChevronRight,
  Circle,
  CircleSlash,
  Search,
} from "./nucleo-icons";
import type {
  FindingRecord,
  Status as FindingStatus,
} from "../../../src/shared/contracts";
import type { PentestFindingRecord } from "../../../src/shared/pentest";
import { NotConfirmedDetail, PentestFindingDetail, leftOutReason } from "./PentestFindingDetail";
import { SourceLocation } from "./SourceLocation";
import { ProjectIcon } from "./ProjectIcon";
import { Globe } from "./nucleo-icons";
import { replaceRoute } from "../App";
import { currentQuery, useUrlState } from "../url-state";
import { errorMessage, request } from "../api";
import { EmptyState, ErrorBanner, Loading, Severity, dateTime } from "./ui";
import { CopyForAgent } from "./CopyForAgent";
import { FindingMarkdown, CodeSnippet, ValidationReason } from "./FindingContent";
import { findingMarkdown } from "../agent-markdown";
import "../pages/findings.css";
/** A file name per proof-of-concept language, so the snippet is highlighted as that language. */
const POC_FILE: Record<string, string> = { bash: "poc.sh", python: "poc.py", javascript: "poc.js", http: "poc.http" };

const SEVERITY_RANK: Record<string, number> = {
  critical: 0,
  high: 1,
  medium: 2,
  low: 3,
};
const rank = (severity: string) => SEVERITY_RANK[severity] ?? 4;
export type OpenClosed = "open" | "closed" | "all" | "unconfirmed";
/** The inbox lists code findings and pentest findings side by side. */
export type InboxFinding = FindingRecord | PentestFindingRecord;
export const isPentestFinding = (finding: InboxFinding): finding is PentestFindingRecord =>
  "source" in finding && finding.source === "pentest";
interface Group {
  key: string;
  label: string;
  /** Folder path for a project, target URL for a pentest. */
  root: string;
  pentest: boolean;
  rows: InboxFinding[];
}
/** A flattened list entry: a group header, or a finding row under it. */
type InboxItem =
  | { type: "header"; group: Group; closed: boolean }
  | { type: "row"; finding: InboxFinding; group: Group };
/** Where a finding was found: its file and line, or the endpoint the pentest exercised. */
const locationOf = (finding: InboxFinding) =>
  isPentestFinding(finding) ? finding.endpoint : `${finding.file}:${finding.line}`;

const NARROW_QUERY = "(max-width: 760px)";
function useNarrow() {
  const [narrow, setNarrow] = useState(
    () => window.matchMedia?.(NARROW_QUERY).matches ?? false,
  );
  useEffect(() => {
    const media = window.matchMedia?.(NARROW_QUERY);
    if (!media) return;
    const change = () => setNarrow(media.matches);
    media.addEventListener("change", change);
    return () => media.removeEventListener("change", change);
  }, []);
  return narrow;
}

/** Selects a finding without adding a history entry (keyboard + auto-select). */
function foundAt(finding: InboxFinding): string | undefined {
  if (isPentestFinding(finding)) return dateTime(finding.foundAt);
  const stamp = Number(finding.scanId.split("-")[0]);
  return Number.isFinite(stamp) && stamp > 0
    ? dateTime(new Date(stamp).toISOString())
    : undefined;
}

export type GroupBy = "project" | "severity";

/**
 * Two-pane findings inbox (company/app vulnerabilities inbox): searchable,
 * grouped list on the left, the selected finding on the right. Used by the
 * Findings page (grouped by project) and scan detail (grouped by severity).
 */
export function FindingsInbox({
  findings: confirmed,
  notConfirmed,
  selectedId,
  hrefFor,
  listHref,
  groupBy,
  searchPlaceholder = "Find a finding…",
  onSaved,
  loadMissing = false,
  showScanLink = true,
  backLabel = "Findings",
  emptyDetail,
  emptyListText,
  listHeader,
  detailHeader,
}: {
  findings: InboxFinding[];
  /** What a pentest run reported but left out. Listed only under its own filter, never among the findings. */
  notConfirmed?: PentestFindingRecord[];
  selectedId?: string;
  hrefFor: (key: string) => string;
  listHref: string;
  groupBy: GroupBy;
  searchPlaceholder?: string;
  onSaved: (finding: InboxFinding) => Promise<void>;
  /** Fetch a selected finding that is not in `findings` (older scans). */
  loadMissing?: boolean;
  showScanLink?: boolean;
  backLabel?: string;
  /** Detail pane when there are no findings at all (e.g. a clean scan). */
  emptyDetail?: ReactNode;
  emptyListText?: string;
  /** Pinned above the search field (e.g. the Findings page project filter). */
  listHeader?: ReactNode;
  /** Bar above the detail pane (company/app v2 inbox); shown above the list when narrow. */
  detailHeader?: ReactNode;
}) {
  const narrow = useNarrow();
  // Search and filters live in the URL, so a refresh keeps the same list.
  const [query, setQuery] = useUrlState("search", "");
  const [severity, setSeverity] = useUrlState("severity", "all");
  const [stateParam, setOpenClosed] = useUrlState("state", "all");
  const leftOut = !!notConfirmed?.length && stateParam === "unconfirmed";
  const openClosed = (leftOut || ["open", "closed", "all"].includes(stateParam) ? stateParam : "all") as OpenClosed;
  const findings: InboxFinding[] = leftOut ? notConfirmed! : confirmed;
  // Off by default: uncertain findings are still worth a look.
  const [validatedParam, setValidatedParam] = useUrlState("validated", "");
  const validatedOnly = validatedParam === "1" && !leftOut;
  const [collapsed, setCollapsed] = useState<Record<string, boolean>>({});
  const [historical, setHistorical] = useState<InboxFinding>();
  const [detailError, setDetailError] = useState<string | null>(null);
  const [detailLoading, setDetailLoading] = useState(false);
  const searchRef = useRef<HTMLInputElement>(null);
  const listRef = useRef<HTMLDivElement>(null);
  const fromLeftOut = notConfirmed?.find((finding) => finding.key === selectedId);
  const fromList = confirmed.find((finding) => finding.key === selectedId) ?? fromLeftOut;
  const hasListedFinding = !!fromList;
  useEffect(() => {
    setHistorical(undefined);
    setDetailError(null);
    setDetailLoading(false);
    // Older code-scan findings load on demand; pentest findings are always listed.
    if (!selectedId || hasListedFinding || !loadMissing || selectedId.split(":").length !== 2) return;
    const controller = new AbortController();
    setDetailLoading(true);
    void request<{ finding: FindingRecord }>(
      `/findings/${encodeURIComponent(selectedId)}`,
      { signal: controller.signal },
    )
      .then((result) => {
        if (!controller.signal.aborted) setHistorical(result.finding);
      })
      .catch((error) => {
        if (!controller.signal.aborted) setDetailError(errorMessage(error));
      })
      .finally(() => {
        if (!controller.signal.aborted) setDetailLoading(false);
      });
    return () => controller.abort();
  }, [selectedId, hasListedFinding, loadMissing]);
  const selected =
    fromList || (historical?.key === selectedId ? historical : undefined);

  const groups = useMemo<Group[]>(() => {
    const needle = query.trim().toLowerCase();
    const byKey = new Map<string, Group>();
    for (const finding of findings) {
      if (severity !== "all" && finding.severity !== severity) continue;
      if (validatedOnly && finding.validation !== "validated") continue;
      const closed = finding.status !== "open";
      if (openClosed === "open" && closed) continue;
      if (openClosed === "closed" && !closed) continue;
      const pentest = isPentestFinding(finding);
      const place = pentest ? finding.engagementName : finding.project;
      if (
        needle &&
        !`${finding.title} ${locationOf(finding)} ${place} ${finding.cwe}`
          .toLowerCase()
          .includes(needle)
      )
        continue;
      const key =
        groupBy === "project"
          ? pentest ? `pentest:${finding.engagementId}` : finding.root
          : finding.severity;
      const group = byKey.get(key) ?? {
        key,
        label:
          groupBy === "project"
            ? place
            : finding.severity.charAt(0).toUpperCase() +
              finding.severity.slice(1),
        root: pentest ? finding.targetUrl : finding.root,
        pentest,
        rows: [],
      };
      group.rows.push(finding);
      byKey.set(key, group);
    }
    const list = [...byKey.values()];
    for (const group of list)
      group.rows.sort((a, b) => rank(a.severity) - rank(b.severity));
    return list.sort(
      (a, b) =>
        rank(a.rows[0]!.severity) - rank(b.rows[0]!.severity) ||
        b.rows.length - a.rows.length ||
        a.label.localeCompare(b.label),
    );
  }, [findings, severity, validatedOnly, openClosed, query, groupBy]);

  const collapsedSig = JSON.stringify(collapsed);
  const isCollapsed = (group: Group) =>
    !!collapsed[group.key] && !group.rows.some((row) => row.key === selectedId);
  const visibleRows = useMemo(
    () => groups.flatMap((group) => (isCollapsed(group) ? [] : group.rows)),
    // isCollapsed depends on collapsed + selectedId; groups covers the rest.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [groups, collapsedSig, selectedId],
  );
  // One flat list of header + row items, so the long list can be virtualized
  // while keeping groups, collapse/expand and keyboard nav intact.
  const items = useMemo<InboxItem[]>(() => {
    const out: InboxItem[] = [];
    for (const group of groups) {
      const closed = isCollapsed(group);
      out.push({ type: "header", group, closed });
      if (!closed) for (const finding of group.rows) out.push({ type: "row", finding, group });
    }
    return out;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [groups, collapsedSig, selectedId]);
  const visibleCount = groups.reduce((sum, g) => sum + g.rows.length, 0);
  const firstKey = visibleRows[0]?.key;

  // Virtualize the flat item list: only rows near the viewport are in the DOM.
  const rowVirtualizer = useVirtualizer({
    count: items.length,
    getScrollElement: () => listRef.current,
    estimateSize: (index) => (items[index]!.type === "header" ? 36 : 58),
    overscan: 10,
    getItemKey: (index) => {
      const item = items[index]!;
      return item.type === "header" ? `h:${item.group.key}` : `r:${item.finding.key}`;
    },
  });
  // Scroll the selected row into view through the virtualizer (it may be unmounted).
  useEffect(() => {
    if (!selectedId) return;
    const index = items.findIndex((item) => item.type === "row" && item.finding.key === selectedId);
    if (index >= 0) rowVirtualizer.scrollToIndex(index, { align: "auto" });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selectedId, items]);

  // Auto-select the first visible finding on wide screens.
  useEffect(() => {
    if (!selectedId && !narrow && firstKey) replaceRoute(hrefFor(firstKey));
    // hrefFor is recreated by callers each render; the route is what matters.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selectedId, narrow, firstKey]);

  // A link names the finding to open, so the list shown is the one that holds it.
  const wrongList = !!fromList && !!notConfirmed?.length && !!fromLeftOut !== leftOut;
  useEffect(() => {
    if (wrongList) setOpenClosed(fromLeftOut ? "unconfirmed" : "all");
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [wrongList, selectedId]);
  function changeState(next: OpenClosed) {
    setOpenClosed(next);
    // "Not confirmed" is another list: let go of the open finding, and the first one there is selected.
    if (selectedId && (next === "unconfirmed") !== leftOut) replaceRoute(`${listHref.split("?")[0]}${currentQuery()}`);
  }

  // ↑/↓ moves the selection (`/` focuses the search, app-wide in Shortcuts).
  const keyState = useRef({ visibleRows, selectedId, hrefFor });
  keyState.current = { visibleRows, selectedId, hrefFor };
  useEffect(() => {
    function onKey(event: KeyboardEvent) {
      if (event.metaKey || event.ctrlKey || event.altKey) return;
      const target = event.target as HTMLElement | null;
      const typing =
        !!target?.closest(
          "input, textarea, select, [contenteditable], [role='listbox'], [role='option'], [role='combobox'], [role='dialog']",
        ) || !!target?.isContentEditable;
      if (typing || (event.key !== "ArrowDown" && event.key !== "ArrowUp"))
        return;
      const {
        visibleRows: rows,
        selectedId: current,
        hrefFor: href,
      } = keyState.current;
      if (!rows.length) return;
      event.preventDefault();
      const index = rows.findIndex((row) => row.key === current);
      const next =
        index === -1
          ? 0
          : Math.min(
              rows.length - 1,
              Math.max(0, index + (event.key === "ArrowDown" ? 1 : -1)),
            );
      replaceRoute(href(rows[next]!.key));
    }
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  let detail: ReactNode;
  if (detailLoading) detail = <Loading />;
  else if (fromLeftOut) detail = <NotConfirmedDetail key={fromLeftOut.key} finding={fromLeftOut} />;
  else if (selectedId && selected && isPentestFinding(selected))
    detail = (
      <PentestFindingDetail
        key={selected.key}
        finding={selected}
        onSaved={async (finding) => {
          setHistorical(finding);
          await onSaved(finding);
        }}
      />
    );
  else if (selectedId && selected && !isPentestFinding(selected))
    detail = (
      <FindingDetail
        key={selected.key}
        finding={selected}
        showScanLink={showScanLink}
        onSaved={async (finding) => {
          setHistorical(finding);
          await onSaved(finding);
        }}
      />
    );
  else if (selectedId)
    detail = (
      <div className="inbox-detail-empty">
        <ErrorBanner message={detailError} />
        <EmptyState title="Finding not found">
          <a href={listHref}>Back to the list.</a>
        </EmptyState>
      </div>
    );
  else if (!findings.length && emptyDetail) detail = emptyDetail;
  else
    detail = (
      <div className="inbox-detail-empty">
        <EmptyState title="No finding selected">
          Pick a finding from the list to see its details.
        </EmptyState>
      </div>
    );

  return (
    <div
      className="findings-inbox"
      data-selected={selectedId ? "true" : "false"}
    >
      <aside className="inbox-list" aria-label="Findings">
        {narrow && detailHeader}
        {listHeader}
        <label className="inbox-search">
          <Search size={14} />
          <Input
            ref={searchRef}
            type="search"
            data-page-search=""
            aria-keyshortcuts="/"
            aria-label={searchPlaceholder}
            placeholder={searchPlaceholder}
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === "Escape") event.currentTarget.blur();
            }}
          />
          {!query && <kbd aria-hidden="true">/</kbd>}
        </label>
        <div className="inbox-filters">
          <div className="inbox-tabs" role="group" aria-label="Status">
            {(notConfirmed?.length ? ["open", "closed", "unconfirmed"] as const : ["open", "closed"] as const).map((value) => (
              <button
                key={value}
                type="button"
                aria-pressed={openClosed === value}
                onClick={() => changeState(openClosed === value ? "all" : value)}
              >
                {value === "open" ? "Open" : value === "closed" ? "Closed" : "Not confirmed"}
              </button>
            ))}
          </div>
          <div className="inbox-filters-end">
            <Select
              className="inbox-severity"
              aria-label="Filter severity"
              value={severity}
              onValueChange={setSeverity}
              options={[
                { value: "all", label: "Severity" },
                { value: "critical", label: "Critical" },
                { value: "high", label: "High" },
                { value: "medium", label: "Medium" },
                { value: "low", label: "Low" },
              ]}
            />
            {!leftOut && <button type="button" className="inbox-validated" aria-pressed={validatedOnly}
              aria-label="Show only validated findings" onClick={() => setValidatedParam(validatedOnly ? "" : "1")}>Validated</button>}
          </div>
        </div>
        <div className="inbox-groups" ref={listRef}>
          {findings.length === 0 && emptyListText ? (
            <p className="inbox-empty-text">{emptyListText}</p>
          ) : groups.length === 0 ? (
            <EmptyState title="No matching findings" noResults={findings.length > 0 && (validatedOnly || openClosed !== "open" || Boolean(query) || severity !== "all")}>
              {validatedOnly && !query && severity === "all"
                ? "No validated findings here. Turn off Validated to see uncertain ones."
                : openClosed === "open" && !query && severity === "all"
                ? "Nothing is open. Resolved and dismissed findings are under Closed."
                : "Try another search or filter."}
            </EmptyState>
          ) : (
            <div className="inbox-virtual" style={{ height: rowVirtualizer.getTotalSize() }}>
              {rowVirtualizer.getVirtualItems().map((virtual) => {
                const item = items[virtual.index]!;
                return (
                  <div
                    key={virtual.key}
                    ref={rowVirtualizer.measureElement}
                    data-index={virtual.index}
                    className="inbox-virtual-item"
                    style={{ transform: `translateY(${virtual.start}px)` }}
                  >
                    {item.type === "header" ? (
                      <button
                        type="button"
                        className="inbox-group-header"
                        aria-expanded={!item.closed}
                        aria-label={item.group.label}
                        onClick={() =>
                          setCollapsed((prev) => ({
                            ...prev,
                            [item.group.key]: !item.closed,
                          }))
                        }
                      >
                        <span className="inbox-group-label">
                          {item.closed ? <ChevronRight size={12} /> : <ChevronDown size={12} />}
                          {groupBy === "severity" ? (
                            <Severity value={item.group.key} />
                          ) : (
                            <Tooltip content={item.group.root || item.group.label}>
                              <span className="inbox-project-chip">
                                {item.group.pentest ? <Globe size={12} /> : <ProjectIcon root={item.group.root} size={12} />}
                                <span className="truncate">{item.group.label}</span>
                              </span>
                            </Tooltip>
                          )}
                        </span>
                        <span className="inbox-count">{item.group.rows.length}</span>
                      </button>
                    ) : (
                      <FindingRow
                        finding={item.finding}
                        href={hrefFor(item.finding.key)}
                        showSeverity={groupBy !== "severity"}
                        selected={item.finding.key === selectedId}
                        outcome={leftOut && isPentestFinding(item.finding) ? leftOutReason(item.finding) : undefined}
                      />
                    )}
                  </div>
                );
              })}
            </div>
          )}
        </div>
        <footer className="inbox-footer">
          <span className="inbox-keys">
            <kbd>↑</kbd>
            <kbd>↓</kbd>
            to navigate
          </span>
          <span>
            {visibleCount} · Grouped by {groupBy}
          </span>
        </footer>
      </aside>
      <div className="inbox-detail">
        {!narrow && detailHeader}
        {narrow && selectedId && (
          <div className="inbox-back">
            <a
              className="icon-button"
              aria-label={`Back to ${backLabel}`}
              href={listHref}
            >
              <ArrowLeft size={15} />
            </a>
            <span>{backLabel}</span>
          </div>
        )}
        {detail}
      </div>
    </div>
  );
}

function StatusIcon({ status }: { status: string }) {
  if (status === "resolved")
    return <Check size={14} className="row-status row-resolved" />;
  if (status === "dismissed")
    return <CircleSlash size={14} className="row-status" />;
  return <Circle size={14} className="row-status" />;
}

function FindingRow({
  finding,
  selected,
  href,
  showSeverity,
  outcome,
}: {
  finding: InboxFinding;
  selected: boolean;
  href: string;
  showSeverity: boolean;
  /** Why it was left out, in place of where it was found. */
  outcome?: string;
}) {
  return (
    <a
      href={href}
      className="inbox-row"
      data-key={finding.key}
      data-closed={finding.status !== "open" ? "true" : undefined}
      aria-current={selected ? "true" : undefined}
    >
      <span className="inbox-row-icon">
        <StatusIcon status={finding.status} />
      </span>
      <span className="inbox-row-body">
        <span className="inbox-row-title">{finding.title}</span>
        <span className="inbox-row-meta">
          <span className={`truncate${outcome ? " inbox-row-outcome" : ""}`}>
            {outcome ?? `${locationOf(finding)} · ${finding.cwe}`}
          </span>
          {showSeverity && <Severity value={finding.severity} />}
          {finding.validation === "rejected" && !outcome && (
            <span className="validation">Rejected</span>
          )}
        </span>
      </span>
    </a>
  );
}

export function FindingDetail({
  finding,
  onSaved,
  showScanLink = true,
}: {
  finding: FindingRecord;
  onSaved: (finding: FindingRecord) => Promise<void>;
  showScanLink?: boolean;
}) {
  const action = useRequestGate();
  const revision = useRef(0);
  const dirty = useRef(false);
  const [status, setStatus] = useState<FindingStatus>(finding.status);
  const [note, setNote] = useState(finding.note);
  const [busy, setBusy] = useState(false);
  const [saved, setSaved] = useState(false);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    // Polling follows external triage changes only while this form is untouched.
    if (!dirty.current) {
      setStatus(finding.status);
      setNote(finding.note);
    }
  }, [finding.status, finding.note]);
  const changed = status !== finding.status || note !== finding.note;
  async function save(event: FormEvent) {
    event.preventDefault();
    if (busy) return;
    if (note.length > 10000) {
      setError("Notes must be 10,000 characters or fewer.");
      return;
    }
    const signal = action.begin();
    if (!signal) return;
    const submittedRevision = revision.current;
    setBusy(true);
    setError(null);
    setSaved(false);
    try {
      const result = await request<{ finding: FindingRecord }>(
        `/findings/${encodeURIComponent(finding.key)}`,
        {
          method: "PATCH",
          signal,
          body: JSON.stringify({ status, note }),
        },
      );
      if (!action.owns(signal)) return;
      await onSaved(result.finding);
      if (action.owns(signal) && revision.current === submittedRevision) {
        dirty.current = false;
        setStatus(result.finding.status);
        setNote(result.finding.note);
        setSaved(true);
      }
    } catch (failure) {
      if (action.owns(signal)) setError(errorMessage(failure));
    } finally {
      if (action.owns(signal)) setBusy(false);
      action.finish(signal);
    }
  }
  const found = foundAt(finding);
  const location = `${finding.file}:${finding.line}${finding.endLine !== finding.line ? `–${finding.endLine}` : ""}`;
  return (
    <form noValidate className="inbox-detail-scroll" onSubmit={save}>
      <div className="finding-detail">
        <header className="fd-header">
          <h2 className="fd-title">{finding.title}</h2>
          <div className="fd-actions">
            {changed && (
              <Button className="button primary" type="submit" disabled={busy}>
                {busy ? "Saving…" : "Save changes"}
              </Button>
            )}
            <CopyForAgent
              markdown={() => findingMarkdown(finding, finding.root)}
            />
            {showScanLink && (
              <a
                href={`#/scans/${encodeURIComponent(finding.scanId)}`}
                className="button"
              >
                View scan
                <ArrowUpRight size={13} />
              </a>
            )}
          </div>
        </header>
        <div className="fd-chips">
          <Severity value={finding.severity} />
          <span className="fd-chip">{finding.cwe}</span>
          <SourceLocation findingKey={finding.key} location={location} />
        </div>
        <div className="fd-meta">
          <div className="fd-meta-item">
            <span className="fd-meta-label">Status</span>
            <Select
              className="fd-status"
              value={status}
              aria-label="Finding status"
              onValueChange={(value) => {
                revision.current++;
                dirty.current = true;
                setStatus(value as FindingStatus);
                setSaved(false);
              }}
              options={[
                { value: "open", label: "Open" },
                { value: "resolved", label: "Resolved" },
                { value: "dismissed", label: "Dismissed" },
              ]}
            />
          </div>
          <div className="fd-meta-item">
            <span className="fd-meta-label">Severity</span>
            <Severity value={finding.severity} />
          </div>
          <div className="fd-meta-item">
            <span className="fd-meta-label">Project</span>
            <Tooltip content={finding.root || finding.project}>
              <span className="fd-meta-value truncate">{finding.project}</span>
            </Tooltip>
          </div>
          <div className="fd-meta-item">
            <span className="fd-meta-label">Validation</span>
            <span className={`validation validation-${finding.validation}`}>
              {finding.validation}
            </span>
          </div>
          {found && <span className="fd-found">Found {found}</span>}
        </div>
        <section className="fd-section fd-plain-code">
          <h3>Description</h3>
          <FindingMarkdown file={finding.file}>{finding.summary}</FindingMarkdown>
        </section>
        <section className="fd-section fd-plain-code">
          <h3>Impact</h3>
          <FindingMarkdown file={finding.file}>{finding.impact}</FindingMarkdown>
        </section>
        <section className="fd-section">
          <h3>Evidence</h3>
          <CodeSnippet
            title="Vulnerable code"
            location={location}
            language={finding.file}
            source={finding.evidence}
            startLine={
              finding.evidence.trimEnd().split("\n").length ===
              finding.endLine - finding.line + 1
                ? finding.line
                : undefined
            }
          />
        </section>
        <section className="fd-section">
          <h3>Data flow</h3>
          <FindingMarkdown file={finding.file}>{finding.dataFlow}</FindingMarkdown>
        </section>
        {finding.poc && (
          <section className="fd-section">
            <h3>Proof of concept</h3>
            {finding.poc.status === "written" && finding.poc.script ? (
              <>
                <FindingMarkdown file={finding.file}>{`Written by the model from this code. Read it before you run it.${finding.poc.warnings?.length ? `\n\n**Check first:**\n${finding.poc.warnings.map(warning => `- ${warning}`).join("\n")}` : ""}`}</FindingMarkdown>
                {finding.poc.prerequisites && <FindingMarkdown file={finding.file}>{`**Before you run it:** ${finding.poc.prerequisites}`}</FindingMarkdown>}
                <CodeSnippet source={finding.poc.script} language={POC_FILE[finding.poc.language ?? "bash"]} />
                {finding.poc.expected && <FindingMarkdown file={finding.file}>{`**Expected result:** ${finding.poc.expected}`}</FindingMarkdown>}
              </>
            ) : (
              <FindingMarkdown file={finding.file}>{`None was written: ${finding.poc.reason ?? "the model did not return one."}`}</FindingMarkdown>
            )}
          </section>
        )}
        <section className="fd-section">
          <h3>Recommended fix</h3>
          <FindingMarkdown file={finding.file}>{finding.remediation}</FindingMarkdown>
        </section>
        <section className="fd-section">
          <ValidationReason reason={finding.validationReason} file={finding.file} scanId={finding.scanId} findingId={finding.id} />
        </section>
        <section className="fd-section fd-triage">
          <h3>Notes</h3>
          <Textarea
            value={note}
            maxLength={10000}
            rows={5}
            aria-label="Notes"
            onChange={(event) => {
              revision.current++;
              dirty.current = true;
              setNote(event.target.value);
              setSaved(false);
            }}
            placeholder="Add context or a follow-up…"
          />
          <ErrorBanner message={error} />
          <div className="fd-triage-actions">
            <Button className="button primary" type="submit" disabled={busy}>
              {busy ? "Saving…" : "Save changes"}
            </Button>
            {saved && (
              <span className="success-text" role="status">
                Changes saved.
              </span>
            )}
          </div>
          <p className="helper">
            Status and notes apply to matching findings in future scans.
            Resolved is a manual assessment.
          </p>
        </section>
      </div>
    </form>
  );
}
