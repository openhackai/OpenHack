import { Dialog } from "@base-ui/react/dialog";
import { useEffect, useState, type ReactNode } from "react";
import { FileContent, GitHub, Monitor, Moon, PanelLeftOpen, Search, Sun, X } from "./nucleo-icons";
import { OpenHackLogo } from "./ui";

export function Sidebar({ children, mobile, onFind }: { children: ReactNode; mobile: boolean; onFind: () => void }) {
  const sidebar = <aside className="sidebar" aria-label="Sidebar">{children}</aside>;
  return mobile ? <MobileNavigation onFind={onFind}>{sidebar}</MobileNavigation> : sidebar;
}

/** Reuse the desktop links and theme controls in a single scrollable drawer. */
function MobileNavigation({ children, onFind }: { children: ReactNode; onFind: () => void }) {
  const [open, setOpen] = useState(false);
  useEffect(() => {
    if (!open) return;
    const close = () => setOpen(false);
    window.addEventListener("hashchange", close);
    return () => window.removeEventListener("hashchange", close);
  }, [open]);
  return (
    <header className="mobile-bar">
      <Dialog.Root open={open} onOpenChange={setOpen}>
        <Dialog.Trigger aria-label="Open navigation menu">
          <PanelLeftOpen size={19} /> Menu
        </Dialog.Trigger>
        <Dialog.Portal>
          <Dialog.Backdrop className="dialog-backdrop" />
          <Dialog.Popup
            className="mobile-drawer"
            onClick={(event) => {
              // A link to the current page won't fire hashchange.
              if (event.target instanceof Element && event.target.closest("a")) setOpen(false);
            }}
          >
            <Dialog.Title className="sr-only">Navigation</Dialog.Title>
            {children}
          </Dialog.Popup>
        </Dialog.Portal>
      </Dialog.Root>
      <a href="#/" aria-label="OpenHack home"><OpenHackLogo size={16} /> OpenHack</a>
      <button type="button" onClick={onFind}><Search size={18} /> Find</button>
    </header>
  );
}

export function NavigationClose() {
  return <Dialog.Close className="icon-button" aria-label="Close navigation"><X size={18} /></Dialog.Close>;
}

const LINKS = [
  { href: "https://openhack.com/docs", label: "Docs", Icon: FileContent },
  { href: "https://github.com/openhackai/OpenHack", label: "GitHub", Icon: GitHub },
] as const;

export type ThemeChoice = "system" | "light" | "dark";

const THEMES = [
  { value: "system", label: "System theme", Icon: Monitor },
  { value: "light", label: "Light theme", Icon: Sun },
  { value: "dark", label: "Dark theme", Icon: Moon },
] as const;

/**
 * The bottom of the sidebar, shown in place: Docs, GitHub and the
 * theme switch. On the collapsed rail the links are icons and the theme switch
 * is one button that steps through the three themes.
 */
export function SidebarLinks({
  rail,
  theme,
  onThemeChange,
}: {
  rail: boolean;
  theme: ThemeChoice;
  onThemeChange: (theme: ThemeChoice) => void;
}) {
  const index = Math.max(0, THEMES.findIndex((item) => item.value === theme));
  const current = THEMES[index]!;
  const next = THEMES[(index + 1) % THEMES.length]!;
  return (
    <>
      {LINKS.map(({ href, label, Icon }) => (
        <a key={href} className="sidebar-link" href={href} target="_blank" rel="noopener noreferrer" aria-label={label} title={rail ? label : undefined}>
          <Icon size={16} />
          <span>{label}</span>
        </a>
      ))}
      {rail ? (
        <button
          type="button"
          className="sidebar-link sidebar-theme-step"
          aria-label={`${current.label}. Switch to ${next.label.toLowerCase()}`}
          title={`${current.label}. Click for ${next.label.toLowerCase()}`}
          onClick={() => onThemeChange(next.value)}
        >
          <current.Icon size={16} />
        </button>
      ) : (
        <div className="sidebar-theme">
          <div className="theme-segments" role="radiogroup" aria-label="Theme">
            {THEMES.map(({ value, label, Icon }) => (
              <button
                key={value}
                type="button"
                role="radio"
                aria-checked={theme === value}
                aria-label={label}
                title={label}
                className="theme-segment"
                data-checked={theme === value ? "" : undefined}
                onClick={() => onThemeChange(value)}
              >
                <Icon size={12} />
                <span>{value}</span>
              </button>
            ))}
          </div>
        </div>
      )}
    </>
  );
}
