import { useEffect, useState } from "react";
import { Dialog, DialogTitle } from "./controls/Dialog";
import { X } from "./nucleo-icons";
import { navigate, type Page } from "../App";

/** Second key after G, per sidebar page (company/app components/v2/global/shortcuts.ts). */
export const NAV_SHORTCUT_LETTERS: Partial<Record<Page, string>> = {
  home: "H",
  dashboard: "D",
  scans: "S",
  findings: "F",
  pentests: "T",
  projects: "P",
};
const SEQUENCE_MS = 1500;
const HOLD_MS = 1000;
export const isMac = /Mac|iPod|iPhone|iPad/.test(navigator.platform);
export const MOD = isMac ? "⌘" : "Ctrl";

export function isTypingTarget(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  return target.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(target.tagName);
}
/** Open dialogs, menus and pickers own their keys. */
export function isInsideOverlay(target: EventTarget | null): boolean {
  return target instanceof Element && !!target.closest('[role="dialog"],[role="alertdialog"],[role="menu"],[role="listbox"]');
}

/**
 * App-wide keys, as in company/app: G + letter opens a sidebar page, ⌘ ,
 * opens Settings, ⌘K opens Find, / focuses the page's search, ⌘B toggles the sidebar (App), ? opens
 * this list, and holding ⌘ shows the hints beside the sidebar items.
 */
export function GlobalShortcuts({ onFind }: { onFind: () => void }) {
  const [helpOpen, setHelpOpen] = useState(false);

  useEffect(() => {
    let pendingSince = 0;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.defaultPrevented || event.isComposing || event.repeat) return;
      const typing = isTypingTarget(event.target);
      const overlay = isInsideOverlay(event.target);
      const mod = isMac ? event.metaKey : event.ctrlKey;
      if (mod && !event.altKey && !event.shiftKey && event.key.toLowerCase() === "k") {
        if (overlay) return;
        event.preventDefault();
        onFind();
        return;
      }
      if (mod && !event.altKey && !event.shiftKey && event.key === ",") {
        if (typing || overlay) return;
        event.preventDefault();
        navigate("settings");
        return;
      }
      const searches = event.key === "/" && !mod && !event.altKey && !overlay
        ? [...document.querySelectorAll<HTMLInputElement>("input[data-page-search]")].filter((input) => input.getClientRects().length) : [];
      // On a page with two searches (Trace), "/" in the first while it is empty moves on to the next.
      const current = searches.indexOf(event.target as HTMLInputElement);
      if (current >= 0 && !searches[current]!.value && searches[current + 1]) {
        event.preventDefault();
        searches[current + 1]!.focus();
        return;
      }
      if (event.metaKey || event.ctrlKey || event.altKey || typing || overlay) {
        pendingSince = 0;
        return;
      }
      // "/" focuses the page's own search field (Scans, Findings), as in company/app.
      if (event.key === "/") {
        const search = searches[0];
        pendingSince = 0;
        if (!search) return;
        event.preventDefault();
        search.focus();
        return;
      }
      if (event.key === "?") {
        event.preventDefault();
        setHelpOpen(true);
        pendingSince = 0;
        return;
      }
      const key = event.key.toLowerCase();
      if (pendingSince && Date.now() - pendingSince < SEQUENCE_MS) {
        pendingSince = 0;
        const page = (Object.keys(NAV_SHORTCUT_LETTERS) as Page[]).find((item) => NAV_SHORTCUT_LETTERS[item]!.toLowerCase() === key);
        if (page) {
          event.preventDefault();
          event.stopImmediatePropagation();
          navigate(page);
        }
        return;
      }
      pendingSince = key === "g" && !event.shiftKey ? Date.now() : 0;
    };
    // Capture phase, so a page's own single-letter keys never swallow the second key.
    window.addEventListener("keydown", onKeyDown, { capture: true });
    return () => window.removeEventListener("keydown", onKeyDown, { capture: true });
  }, [onFind]);

  // Hold ⌘ (Ctrl elsewhere) alone for a second: show the sidebar hints until it is released.
  useEffect(() => {
    const modKey = isMac ? "Meta" : "Control";
    let timer: ReturnType<typeof setTimeout> | undefined;
    const show = (visible: boolean) => {
      if (visible) document.documentElement.dataset.shortcutHints = "";
      else delete document.documentElement.dataset.shortcutHints;
    };
    const stop = () => { clearTimeout(timer); timer = undefined; show(false); };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === modKey && !event.repeat && !event.shiftKey && !event.altKey) {
        clearTimeout(timer);
        timer = setTimeout(() => show(true), HOLD_MS);
        return;
      }
      if (event.key !== modKey) stop();
    };
    const onKeyUp = (event: KeyboardEvent) => { if (event.key === modKey) stop(); };
    const onVisibility = () => { if (document.hidden) stop(); };
    window.addEventListener("keydown", onKeyDown);
    window.addEventListener("keyup", onKeyUp);
    window.addEventListener("blur", stop);
    window.addEventListener("pointerdown", stop);
    document.addEventListener("visibilitychange", onVisibility);
    return () => {
      stop();
      window.removeEventListener("keydown", onKeyDown);
      window.removeEventListener("keyup", onKeyUp);
      window.removeEventListener("blur", stop);
      window.removeEventListener("pointerdown", stop);
      document.removeEventListener("visibilitychange", onVisibility);
    };
  }, []);

  return <ShortcutsHelp open={helpOpen} onOpenChange={setHelpOpen} />;
}

/** Shortcut chips beside a sidebar item while ⌘ is held. */
export function ShortcutHint({ keys }: { keys: string[] }) {
  return (
    <span className="shortcut-hint" aria-hidden="true">
      {keys.map((key) => <kbd key={key}>{key}</kbd>)}
    </span>
  );
}

const SECTIONS: { title: string; rows: [string, string[]][] }[] = [
  {
    title: "Navigation",
    rows: [
      ["Go to OpenHack Assistant", ["G", "H"]],
      ["Go to Dashboard", ["G", "D"]],
      ["Go to Scans", ["G", "S"]],
      ["Go to Findings", ["G", "F"]],
      ["Go to Pentests", ["G", "T"]],
      ["Go to Projects", ["G", "P"]],
      ["Open Settings", [MOD, ","]],
    ],
  },
  {
    title: "General",
    rows: [
      ["Find anything", [MOD, "K"]],
      ["Search this page", ["/"]],
      ["Toggle the sidebar", [MOD, "B"]],
      ["Show keyboard shortcuts", ["?"]],
    ],
  },
  {
    title: "Findings",
    rows: [["Next or previous finding", ["↓", "↑"]]],
  },
  {
    title: "OpenHack Assistant",
    rows: [
      ["Send", ["Enter"]],
      ["New line", ["Shift", "Enter"]],
      ["Stop the answer", ["Esc"]],
    ],
  },
];

function ShortcutsHelp({ open, onOpenChange }: { open: boolean; onOpenChange: (open: boolean) => void }) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <div className="dialog-header">
        <DialogTitle>Keyboard shortcuts</DialogTitle>
        <button type="button" className="icon-button" aria-label="Close" onClick={() => onOpenChange(false)}>
          <X size={14} />
        </button>
      </div>
      <div className="shortcuts-help">
        {SECTIONS.map((section) => (
          <section key={section.title}>
            <h3>{section.title}</h3>
            {section.rows.map(([label, keys]) => (
              <div key={`${label}-${keys.join("")}`} className="shortcuts-row">
                <span>{label}</span>
                <ShortcutHint keys={keys} />
              </div>
            ))}
          </section>
        ))}
      </div>
    </Dialog>
  );
}
