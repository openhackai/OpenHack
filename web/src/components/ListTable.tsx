import type { scanPage } from "../scan-pagination";
import { SCANS_PER_PAGE } from "../scan-pagination";
import { Button } from "./controls/Button";

const SEVERITIES = ["critical", "high", "medium", "low"] as const;
type Severity = (typeof SEVERITIES)[number];

/** A row's findings in the Scans, Projects and Pentests tables: its two worst severities by name, the rest as "+N". */
export function SeverityCounts({ open, empty }: { open: Record<Severity, number>; empty: string }) {
  const counts = SEVERITIES.filter((severity) => open[severity]).map((severity) => ({ severity, count: open[severity] }));
  if (!counts.length) return <span className="muted">{empty}</span>;
  const rest = counts.slice(2);
  return (
    <span className="severity-summary">
      {counts.slice(0, 2).map(({ severity, count }) => (
        <span key={severity}>
          <i className={`severity-square ${severity}`} />
          {count} {severity.charAt(0).toUpperCase() + severity.slice(1)}
        </span>
      ))}
      {rest.length > 0 && (
        <span className="muted" title={rest.map(({ severity, count }) => `${count} ${severity}`).join(", ")}>
          +{rest.reduce((sum, item) => sum + item.count, 0)}
        </span>
      )}
    </span>
  );
}

/** The bar under those tables: how many rows there are, and the pages when they do not fit on one. */
export function TableFooter({ noun, total, paged, onPage }: {
  noun: string;
  total: number;
  paged: Pick<ReturnType<typeof scanPage>, "page" | "pages" | "from" | "to">;
  onPage: (page: number) => void;
}) {
  const { page, pages, from, to } = paged;
  return (
    <footer className="table-footer">
      <span>{total} {noun}{total === 1 ? "" : "s"}{total > SCANS_PER_PAGE ? ` · ${from}–${to} shown` : ""}</span>
      {pages > 1 && <nav className="table-pagination" aria-label={`${noun.charAt(0).toUpperCase()}${noun.slice(1)} pages`}>
        <Button className="button" disabled={page === 1} onClick={() => onPage(page - 1)}>Previous</Button>
        <span>Page {page} of {pages}</span>
        <Button className="button" disabled={page === pages} onClick={() => onPage(page + 1)}>Next</Button>
      </nav>}
    </footer>
  );
}
