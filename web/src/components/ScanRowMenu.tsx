import { Menu } from "@base-ui/react/menu";
import type { Report } from "../../../src/shared/contracts";
import { singleScanExportPath } from "../../../src/shared/scan-export";
import { ArrowRight, Copy, Dots, FileContent, RefreshCw } from "./nucleo-icons";
import { downloadExport } from "./ScanExportMenu";

/** A scan row's "…" menu (company/app Scans table): view it, run it again, copy its link, download it. */
export function ScanRowMenu({ scan, onRerun }: { scan: Report; onRerun: (scan: Report) => void }) {
  const link = `${window.location.origin}${window.location.pathname}#/scans/${encodeURIComponent(scan.id)}`;
  return (
    <Menu.Root>
      <Menu.Trigger
        className="row-menu-trigger"
        aria-label={`Actions for scan of ${scan.project}`}
        // The row opens the scan on click; the menu must not.
        onClick={(event) => event.stopPropagation()}
      >
        <Dots size={14} />
      </Menu.Trigger>
      <Menu.Portal>
        <Menu.Positioner className="select-positioner" side="bottom" align="end" sideOffset={6} collisionPadding={8}>
          <Menu.Popup className="sidebar-menu row-menu" onClick={(event) => event.stopPropagation()}>
            <Menu.Item className="sidebar-menu-item" onClick={() => { window.location.hash = `/scans/${encodeURIComponent(scan.id)}`; }}>
              View scan report
              <ArrowRight size={14} />
            </Menu.Item>
            <Menu.Item className="sidebar-menu-item" disabled={scan.state === "running"} onClick={() => onRerun(scan)}>
              Run scan again
              <RefreshCw size={14} />
            </Menu.Item>
            <Menu.Item className="sidebar-menu-item" onClick={() => void navigator.clipboard?.writeText(link).catch(() => {})}>
              Copy link
              <Copy size={14} />
            </Menu.Item>
            <Menu.Item className="sidebar-menu-item" onClick={() => downloadExport(singleScanExportPath(scan.id, "json"))}>
              Download JSON
              <FileContent size={14} />
            </Menu.Item>
            <Menu.Item className="sidebar-menu-item" onClick={() => downloadExport(singleScanExportPath(scan.id, "csv"))}>
              Download CSV
              <FileContent size={14} />
            </Menu.Item>
          </Menu.Popup>
        </Menu.Positioner>
      </Menu.Portal>
    </Menu.Root>
  );
}
