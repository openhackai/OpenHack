import { Menu } from "@base-ui/react/menu";
import { ChevronRight, File, GitHub, IconNavSettings, Monitor, Moon, Sun } from "./nucleo-icons";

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
 * Sidebar "More" menu (company/app v2 account menu): a quiet row at the bottom
 * of the sidebar (a dots button on the collapsed rail): Docs, GitHub, Settings,
 * and the theme switch.
 */
export function SidebarMenu({
  rail,
  active,
  theme,
  onThemeChange,
}: {
  rail: boolean;
  /** The current page lives in this menu (Settings). */
  active: boolean;
  theme: ThemeChoice;
  onThemeChange: (theme: ThemeChoice) => void;
}) {
  return (
    <Menu.Root>
      <Menu.Trigger
        className="sidebar-menu-trigger"
        aria-label="Settings"
        data-active={active ? "true" : undefined}
        title={rail ? "Settings" : undefined}
      >
        <IconNavSettings size={16} className="sidebar-menu-gear" aria-hidden="true" />
        <span className="sidebar-menu-label">Settings</span>
        <span className="sidebar-menu-dots" aria-hidden="true">
          <ChevronRight size={14} />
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
            <Menu.Item
              className="sidebar-menu-item"
              onClick={() => { window.location.hash = "/settings"; }}
            >
              Settings
              <IconNavSettings size={16} />
            </Menu.Item>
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
