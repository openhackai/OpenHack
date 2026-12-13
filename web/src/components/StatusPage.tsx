import type { ReactNode } from "react";
import { OpenHackLogo } from "./ui";

/**
 * Full-page 404 and error states, matching the company/app app/not-found.tsx and
 * components/error-state-page.tsx designs: a centered column under an OpenHack
 * header, over a faint dot grid that fades out toward the edges.
 */
function StatusShell({ dotGrid = true, compact = false, children }: { dotGrid?: boolean; compact?: boolean; children: ReactNode }) {
  return (
    <div className={compact ? "status-page status-page-compact" : "status-page"}>
      {!compact && (
        <header className="status-header">
          <a href="#/" className="status-brand" aria-label="OpenHack home">
            <OpenHackLogo size={16} />
            <span>OpenHack</span>
          </a>
        </header>
      )}
      <main className="status-main">
        {dotGrid && (
          <>
            <div aria-hidden="true" className="status-dots" />
            <div aria-hidden="true" className="status-dots-fade" />
          </>
        )}
        <div className="status-content">{children}</div>
      </main>
    </div>
  );
}

function BackButton() {
  return (
    <button
      type="button"
      className="status-button status-button-secondary"
      onClick={() => { if (window.history.length > 1) window.history.back(); else window.location.hash = "#/"; }}
    >
      <svg width="14" height="14" viewBox="0 0 18 18" fill="none" stroke="currentColor" strokeWidth={1.5} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
        <line x1="2.75" y1="9" x2="15.25" y2="9" />
        <polyline points="7 13.25 2.75 9 7 4.75" />
      </svg>
      Go back
    </button>
  );
}

/** The app-wide 404. */
export function NotFoundPage() {
  return (
    <StatusShell>
      <p aria-hidden="true" className="status-404">404</p>
      <h1 className="status-title">This page doesn't exist</h1>
      <p className="status-subtitle">The link may be mistyped, or the page was moved or deleted.</p>
      <div className="status-actions">
        <a href="#/" className="status-button status-button-primary">Go to dashboard</a>
        <BackButton />
      </div>
    </StatusShell>
  );
}

/** The app-wide error state (used by the error boundary). */
export function ErrorStatePage({ onRetry, detail, dotGrid = true, compact = false }: { onRetry: () => void; detail?: string; dotGrid?: boolean; compact?: boolean }) {
  return (
    <StatusShell dotGrid={dotGrid} compact={compact}>
      <h1 className="status-title">Something went wrong</h1>
      <p className="status-subtitle">An unexpected error occurred while loading this page.</p>
      <div className="status-actions">
        <button type="button" className="status-button status-button-primary" onClick={onRetry}>Try again</button>
        <BackButton />
      </div>
      {detail && <pre className="status-detail">{detail}</pre>}
    </StatusShell>
  );
}
