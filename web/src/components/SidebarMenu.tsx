import { Menu } from "@base-ui/react/menu";
import { Dots, File, Folder, GitHub, IconNavSettings, Monitor, Moon, Notes, Plug, Sun } from "./nucleo-icons";
import { MOD, ShortcutHint } from "./Shortcuts";

/** Settings sections (pages/SettingsPage.tsx), opened at ?section=. */
const SECTIONS = [
  { key: "provider", label: "Provider", Icon: Plug },
  { key: "instructions", label: "System instructions", Icon: Notes },
  { key: "workspace", label: "Workspace", Icon: Folder },
] as const;
const LINKS = [
  { href: "https://openhack.com/docs", label: "Docs", Icon: File },
  { href: "https://github.com/openhackai/OpenHack", label: "GitHub", Icon: GitHub },
] as const;

export type ThemeChoice = "system" | "light" | "dark";

const THEMES = [
  { value: "system", label: "System theme", Icon: Monitor },
  { value: "light", label: "Light theme", Icon: Sun },
  { value: "dark", label: "Dark theme", Icon: Moon },
] as const;

/**
 * Sidebar settings menu (company/app v2 account menu): a quiet row at the
 * bottom of the sidebar (a gear button on the collapsed rail): Docs and
 * GitHub, then the Settings tabs and the theme switch.
 */
export function SidebarMenu({
  rail,
  active,
  theme,
  onThemeChange,
}: {
  rail: boolean;
  /** The current page lives in this menu (Settings or OpenHack Pro). */
  active: boolean;
  theme: ThemeChoice;
  onThemeChange: (theme: ThemeChoice) => void;
}) {
  return (
    <Menu.Root>
      <Menu.Trigger
        className="sidebar-menu-trigger"
        aria-label="Settings menu"
        data-active={active ? "true" : undefined}
        title={rail ? "Settings" : undefined}
      >
        <IconNavSettings size={16} />
        <span className="sidebar-menu-label">Settings</span>
        <ShortcutHint keys={[MOD, ","]} />
        <span className="sidebar-menu-dots" aria-hidden="true">
          <Dots size={14} />
        </span>
      </Menu.Trigger>
      <Menu.Portal>
        <Menu.Positioner
          className="select-positioner"
          side={rail ? "right" : "top"}
          align={rail ? "end" : "start"}
          sideOffset={rail ? 12 : 8}
          collisionPadding={8}
        >
          <Menu.Popup className="sidebar-menu">
            {LINKS.map(({ href, label, Icon }) => (
              <Menu.LinkItem
                key={href}
                className="sidebar-menu-item"
                href={href}
                target="_blank"
                rel="noopener noreferrer"
                closeOnClick
              >
                {label}
                <Icon size={16} />
              </Menu.LinkItem>
            ))}
            <Menu.Separator className="sidebar-menu-divider" />
            {SECTIONS.map(({ key, label, Icon }) => (
              <Menu.Item
                key={key}
                className="sidebar-menu-item"
                onClick={() => {
                  window.location.hash = `/settings${key === "provider" ? "" : `/${key}`}`;
                }}
              >
                {label}
                <Icon size={16} />
              </Menu.Item>
            ))}
            <div className="sidebar-menu-theme">
              Theme
              <Menu.RadioGroup
                className="theme-segments"
                aria-label="Theme"
                value={theme}
                onValueChange={(value) => onThemeChange(value as ThemeChoice)}
              >
                {THEMES.map(({ value, label, Icon }) => (
                  <Menu.RadioItem
                    key={value}
                    value={value}
                    aria-label={label}
                    title={label}
                    className="theme-segment"
                  >
                    <Icon size={12} />
                  </Menu.RadioItem>
                ))}
              </Menu.RadioGroup>
            </div>
          </Menu.Popup>
        </Menu.Positioner>
      </Menu.Portal>
    </Menu.Root>
  );
}
