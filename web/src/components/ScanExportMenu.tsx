import { Menu } from "@base-ui/react/menu";
import { scanExportPath, type ScanExportFilter, type ScanExportFormat } from "../../../src/shared/scan-export";
import { ChevronDown, FileContent } from "./nucleo-icons";

/** Starts a download from the local dashboard API; the response names the file. */
export function downloadExport(path: string) {
  const link = document.createElement("a");
  link.href = path;
  link.download = "";
  link.rel = "noopener";
  document.body.append(link);
  link.click();
  link.remove();
}

const formats: { format: ScanExportFormat; label: string }[] = [
  { format: "json", label: "JSON, scans and full findings" },
  { format: "csv", label: "CSV, one row per finding" },
];

/** The Scans page's Export menu: downloads the scans the current filters show. */
export function ScanExportMenu({ filter, count }: { filter: ScanExportFilter; count: number }) {
  return (
    <Menu.Root>
      <Menu.Trigger
        className="button"
        disabled={count === 0}
        aria-label={`Export ${count} scan${count === 1 ? "" : "s"}`}
      >
        <FileContent size={14} />
        Export
        <ChevronDown size={12} />
      </Menu.Trigger>
      <Menu.Portal>
        <Menu.Positioner className="select-positioner" side="bottom" align="end" sideOffset={6} collisionPadding={8}>
          <Menu.Popup className="sidebar-menu row-menu">
            {formats.map(({ format, label }) => (
              <Menu.Item key={format} className="sidebar-menu-item" onClick={() => downloadExport(scanExportPath(format, filter))}>
                {label}
              </Menu.Item>
            ))}
          </Menu.Popup>
        </Menu.Positioner>
      </Menu.Portal>
    </Menu.Root>
  );
}
