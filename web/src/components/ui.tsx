import { Input } from "./controls/Input";
import { Search, ShieldCheck, TriangleWarning } from "./nucleo-icons";
import { useId, type ReactNode } from "react";

/** Official OpenHack mark (company/app components/v2/icons.tsx#IconOpenHackMark). */
export function GroundMark({ size = 14 }: { size?: number }) {
  return (
    <svg
      viewBox="-14 -6.5 193 193"
      width={size}
      height={size}
      fill="currentColor"
      aria-hidden="true"
      className="ground-mark"
    >
      <path d="M1 108V90.25H73.75V0.999988H91.5V90.25H164.25V108H1ZM46 179.25V161.5H119.25V179.25H46ZM23.5 143.5V125.75H141.75V143.5H23.5Z" />
    </svg>
  );
}

/** The OpenHack mark in gold, for OpenHack Assistant. */
export function GoldGroundMark({ size = 14 }: { size?: number }) {
  const gradient = useId();
  return (
    <svg viewBox="-14 -6.5 193 193" width={size} height={size} aria-hidden="true" className="ground-mark">
      <defs>
        <linearGradient id={gradient} x1="0" y1="0" x2="1" y2="1">
          <stop offset="0%" stopColor="#ffe29a" />
          <stop offset="50%" stopColor="#e8b04a" />
          <stop offset="100%" stopColor="#b9801f" />
        </linearGradient>
      </defs>
      <path fill={`url(#${gradient})`} d="M1 108V90.25H73.75V0.999988H91.5V90.25H164.25V108H1ZM46 179.25V161.5H119.25V179.25H46ZM23.5 143.5V125.75H141.75V143.5H23.5Z" />
    </svg>
  );
}

/** OpenHack logo (brand asset "OpenHack logo - dark svg"), cropped to the mark, in currentColor. */
export function OpenHackLogo({ size = 18 }: { size?: number }) {
  return (
    <svg viewBox="198 198 800 800" width={size} height={size} fill="currentColor" aria-hidden="true" className="openhack-logo">
      <path d="M234.458 678.512V599.386H558.765V201.524H637.892V599.386H962.199V678.512H234.458ZM435.06 996.133V917.006H761.597V996.133H435.06ZM334.759 836.765V757.639H861.898V836.765H334.759Z" />
    </svg>
  );
}

/** The one loading spinner (company/app components/ui/button-label.tsx): a faint ring with a turning arc. */
export function Spinner({ size = 14, className = "" }: { size?: number; className?: string }) {
  return (
    <svg viewBox="0 0 16 16" width={size} height={size} fill="none" aria-hidden="true" className={`spinner ${className}`}>
      <circle cx="8" cy="8" r="6.25" stroke="currentColor" strokeOpacity="0.25" strokeWidth="1.5" />
      <path d="M8 1.75a6.25 6.25 0 0 1 6.25 6.25" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" />
    </svg>
  );
}

/** Scan/finding state as text only: running shimmers amber, failed is red. */
export function Status({ value }: { value: string }) {
  const label =
    (
      {
        complete: "Completed",
        running: "Scanning",
        waiting: "Waiting for provider",
        partial: "Partial",
        paused: "Paused",
        open: "Open",
        cancelled: "Cancelled",
        failed: "Failed",
        resolved: "Resolved",
        dismissed: "Dismissed",
      } as Record<string, string>
    )[value] || value;
  return <span className={`status status-${value}`}>{label}</span>;
}

export function Severity({ value }: { value: string }) {
  return (
    <span className={`severity severity-${value}`}>
      {value.charAt(0).toUpperCase() + value.slice(1)}
    </span>
  );
}

export function SearchField({
  value,
  onChange,
  placeholder,
}: {
  value: string;
  onChange: (value: string) => void;
  placeholder: string;
}) {
  return (
    <label className="search">
      <Search size={14} />
      <Input
        type="search"
        data-page-search=""
        aria-label={placeholder}
        aria-keyshortcuts="/"
        placeholder={placeholder}
        value={value}
        onChange={(event) => onChange(event.target.value)}
        onKeyDown={(event) => {
          if (event.key === "Escape") event.currentTarget.blur();
        }}
      />
      {!value && <kbd aria-hidden="true">/</kbd>}
    </label>
  );
}

export function EmptyState({
  title,
  children,
  action,
  noResults = false,
}: {
  title: string;
  /** A search or filter found nothing, as opposed to there being nothing yet. */
  noResults?: boolean;
  children: ReactNode;
  action?: ReactNode;
}) {
  return (
    <div className="empty-state">
      {noResults ? <TriangleWarning size={25} strokeWidth={1.3} /> : <ShieldCheck size={25} strokeWidth={1.3} />}
      <h2>{title}</h2>
      <div className="empty-copy">{children}</div>
      {action}
    </div>
  );
}

export function ErrorBanner({
  message,
  id,
}: {
  message: string | null;
  id?: string;
}) {
  return message ? (
    <div id={id} className="error-banner" role="alert">
      {message}
    </div>
  ) : null;
}

export function Loading() {
  return (
    <div className="loading" role="status">
      <Spinner /> Loading…
    </div>
  );
}

export function dateTime(value: string): string {
  const date = new Date(value);
  if (!Number.isFinite(date.getTime())) return "Unknown";
  return new Intl.DateTimeFormat(undefined, {
    dateStyle: "medium",
    timeStyle: "short",
  }).format(date);
}
export function duration(start: string, end?: string): string {
  const seconds = Math.max(
    0,
    Math.floor(
      ((end ? new Date(end).getTime() : Date.now()) -
        new Date(start).getTime()) /
        1000,
    ),
  );
  if (!Number.isFinite(seconds)) return "Unknown";
  if (seconds >= 3600) return `${Math.floor(seconds / 3600)}h ${Math.floor((seconds % 3600) / 60)}m`;
  return seconds < 60
    ? `${seconds}s`
    : `${Math.floor(seconds / 60)}m ${seconds % 60}s`;
}

export function relative(value: string): string {
  const time = new Date(value).getTime();
  if (!Number.isFinite(time)) return "Unknown";
  const seconds = Math.max(0, Math.round((Date.now() - time) / 1000));
  if (seconds < 60) return "just now";
  const minutes = Math.round(seconds / 60);
  if (minutes < 60) return `${minutes}m ago`;
  const hours = Math.round(minutes / 60);
  if (hours < 24) return `${hours}h ago`;
  const days = Math.round(hours / 24);
  if (days < 30) return `${days}d ago`;
  return new Intl.DateTimeFormat(undefined, { dateStyle: "medium" }).format(
    time,
  );
}
