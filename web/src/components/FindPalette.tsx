import { Dialog as BaseDialog } from "@base-ui/react/dialog";
import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import type { FindingRecord, Report } from "../../../src/shared/contracts";
import type { ChatSummary, ChatsResponse } from "../../../src/shared/chat";
import { request } from "../api";
import { routeHash, type Page } from "../App";
import { projectOptions } from "../project-options";
import type { ThemeChoice } from "./SidebarMenu";
import { Clock, File, GitHub, IconNavPentests, IconNavProjects, IconNavOverview, IconNavScans, IconNavSettings, IconNavShield, Monitor, Moon, Search, Sun, X } from "./nucleo-icons";
import { GoldGroundMark, GroundMark, Severity, relative } from "./ui";

interface Result {
  key: string;
  group: string;
  label: string;
  detail?: string;
  href?: string;
  run?: () => void;
  icon?: ReactNode;
  trailing?: ReactNode;
}

const PAGES: { page: Page; label: string; icon: ReactNode }[] = [
  { page: "home", label: "OpenHack Assistant", icon: <GoldGroundMark size={16} /> },
  { page: "dashboard", label: "Dashboard", icon: <IconNavOverview size={16} /> },
  { page: "scans", label: "Scans", icon: <IconNavScans size={16} /> },
  { page: "findings", label: "Findings", icon: <IconNavShield size={16} /> },
  { page: "pentests", label: "Pentests", icon: <IconNavPentests size={16} /> },
  { page: "projects", label: "Projects", icon: <IconNavProjects size={16} /> },
  { page: "pro", label: "OpenHack Pro", icon: <GroundMark size={16} /> },
  { page: "settings", label: "Settings", icon: <IconNavSettings size={16} /> },
];

/** Settings sections, each a deep link into the Settings page's tabs. */
const SETTINGS: { label: string; href: string; keywords: string; icon: ReactNode }[] = [
  { label: "Provider settings", href: routeHash("settings"), keywords: "provider model api key claude codex openai anthropic morph silk compute custom endpoint default", icon: <IconNavSettings size={16} /> },
  { label: "System instructions", href: routeHash("settings", "instructions"), keywords: "system instructions prompt heading", icon: <File size={16} /> },
  { label: "Limits", href: routeHash("settings", "limits"), keywords: "limits max agents workers spend budget cost pentest time request rate", icon: <IconNavSettings size={16} /> },
  { label: "Workspace settings", href: routeHash("settings", "workspace"), keywords: "workspace port home folder data location restart", icon: <IconNavSettings size={16} /> },
];
/** Theme actions, shown when they differ from the current choice. */
const THEMES: { value: ThemeChoice; label: string; icon: ReactNode }[] = [
  { value: "dark", label: "Switch to dark theme", icon: <Moon size={16} /> },
  { value: "light", label: "Switch to light theme", icon: <Sun size={16} /> },
  { value: "system", label: "Use system theme", icon: <Monitor size={16} /> },
];
const LIMIT = 8;

/**
 * Find (company/app command palette): one search over pages, projects, scans,
 * findings and Home chats. Opens with ⌘K or the sidebar Find button.
 */
export function FindPalette({
  open, onOpenChange, scans, findings, theme, onTheme, mobile,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  scans: Report[];
  findings: FindingRecord[];
  theme: ThemeChoice;
  onTheme: (theme: ThemeChoice) => void;
  mobile: boolean;
}) {
  const [query, setQuery] = useState("");
  const [active, setActive] = useState(0);
  const [chats, setChats] = useState<ChatSummary[]>([]);
  const inputRef = useRef<HTMLInputElement>(null);
  const listRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    setQuery("");
    setActive(0);
    void request<ChatsResponse>("/chats").then((result) => setChats(result.chats)).catch(() => {});
  }, [open]);

  const results = useMemo(() => {
    const needle = query.trim().toLowerCase();
    const match = (...values: (string | undefined)[]) => !needle || values.some((value) => value?.toLowerCase().includes(needle));
    const numbers = new Map([...scans].sort((a, b) => a.startedAt.localeCompare(b.startedAt) || a.id.localeCompare(b.id)).map((scan, index) => [scan.id, index + 1]));
    const out: Result[] = [];
    const add = (items: Result[]) => out.push(...items.slice(0, needle ? LIMIT : 4));
    add(PAGES.filter((item) => match(item.label)).map((item) => ({ key: `page:${item.page}`, group: "Pages", label: item.label, href: routeHash(item.page), icon: item.icon })));
    add(SETTINGS.filter((item) => match(item.label, item.keywords)).map((item) => ({
      key: `settings:${item.href}`, group: "Settings", label: item.label, href: item.href, icon: item.icon,
    })));
    add(THEMES.filter((item) => item.value !== theme && match(item.label, "theme appearance dark light system")).map((item) => ({
      key: `theme:${item.value}`, group: "Theme", label: item.label, icon: item.icon, run: () => onTheme(item.value),
    })));
    add(projectOptions(scans).filter((option) => match(option.label, option.value)).map((option) => ({
      key: `project:${option.value}`, group: "Projects", label: option.label, detail: option.value,
      href: `${routeHash("scans")}?project=${encodeURIComponent(option.value)}`, icon: <GitHub size={16} />,
    })));
    add(scans.filter((scan) => match(scan.project, scan.root, scan.model, `#${numbers.get(scan.id)}`, scan.id)).map((scan) => ({
      key: `scan:${scan.id}`, group: "Scans", label: `Scan #${numbers.get(scan.id)} · ${scan.project}`,
      detail: `${scan.model} · ${relative(scan.startedAt)}`, href: routeHash("scans", scan.id), icon: <IconNavScans size={16} />,
    })));
    add(findings.filter((finding) => finding.validation !== "rejected" && match(finding.title, finding.file, finding.cwe, finding.project)).map((finding) => ({
      key: `finding:${finding.key}`, group: "Findings", label: finding.title, detail: `${finding.project} · ${finding.file}:${finding.line}`,
      href: routeHash("findings", finding.key), icon: <IconNavShield size={16} />, trailing: <Severity value={finding.severity} />,
    })));
    add(chats.filter((chat) => match(chat.title)).map((chat) => ({
      key: `chat:${chat.id}`, group: "Chats", label: chat.title, detail: relative(chat.updatedAt), href: routeHash("home", chat.id), icon: <Clock size={16} />,
    })));
    return out;
  }, [query, scans, findings, chats, theme, onTheme]);

  const current = Math.min(active, Math.max(0, results.length - 1));
  useEffect(() => {
    listRef.current?.querySelector(`[data-index="${current}"]`)?.scrollIntoView({ block: "nearest" });
  }, [current]);

  function go(result?: Result) {
    if (!result) return;
    onOpenChange(false);
    if (result.run) result.run();
    else if (result.href) window.location.hash = result.href.slice(1);
  }

  let lastGroup = "";
  return (
    <BaseDialog.Root open={open} onOpenChange={onOpenChange}>
      <BaseDialog.Portal>
        <BaseDialog.Backdrop className="dialog-backdrop" />
        <BaseDialog.Viewport className="find-viewport">
          <BaseDialog.Popup className="find" initialFocus={inputRef}>
            <BaseDialog.Title className="sr-only">Find</BaseDialog.Title>
            <div className="find-input">
              <Search size={16} />
              <input
                ref={inputRef}
                type="search"
                role="combobox"
                aria-expanded="true"
                aria-controls="find-results"
                aria-activedescendant={results[current] ? `find-${current}` : undefined}
                aria-label="Find pages, settings, projects, scans, findings and chats"
                placeholder={mobile ? "Find in OpenHack" : "Find pages, settings, projects, scans, findings and chats"}
                value={query}
                onChange={(event) => { setQuery(event.target.value); setActive(0); }}
                onKeyDown={(event) => {
                  if (event.key === "ArrowDown") { event.preventDefault(); setActive(Math.min(results.length - 1, current + 1)); }
                  else if (event.key === "ArrowUp") { event.preventDefault(); setActive(Math.max(0, current - 1)); }
                  else if (event.key === "Enter") { event.preventDefault(); go(results[current]); }
                }}
              />
              <kbd>Esc</kbd>
              <BaseDialog.Close className="icon-button find-close" aria-label="Close Find">
                <X size={18} />
              </BaseDialog.Close>
            </div>
            <div id="find-results" role="listbox" aria-label="Results" className="find-results" ref={listRef}>
              {results.length === 0 && <p className="find-empty">No matches for “{query}”.</p>}
              {results.map((result, index) => {
                const header = result.group !== lastGroup;
                lastGroup = result.group;
                return (
                  <div key={result.key}>
                    {header && <div className="find-group">{result.group}</div>}
                    <div
                      id={`find-${index}`}
                      role="option"
                      aria-selected={index === current}
                      data-index={index}
                      className="find-row"
                      onMouseMove={() => setActive(index)}
                      onClick={() => go(result)}
                    >
                      {result.icon && <span className="find-icon">{result.icon}</span>}
                      <span className="find-text">
                        <span className="truncate">{result.label}</span>
                        {result.detail && <small className="truncate">{result.detail}</small>}
                      </span>
                      {result.trailing}
                    </div>
                  </div>
                );
              })}
            </div>
          </BaseDialog.Popup>
        </BaseDialog.Viewport>
      </BaseDialog.Portal>
    </BaseDialog.Root>
  );
}
