import { Button } from "./controls/Button";
import { RefreshCw } from "./nucleo-icons";
import { useStaleBuild } from "../stale-build";

/** Shown once this tab is out of date; reloading is the user's choice, so nothing they typed is lost. */
export function UpdateNotice() {
  const stale = useStaleBuild();
  if (!stale) return null;
  return (
    <div className="update-notice" role="status">
      <span>OpenHack was updated. Reload to use the latest version.</span>
      <Button className="button primary" onClick={() => window.location.reload()}>
        <RefreshCw size={12} />
        Reload
      </Button>
    </div>
  );
}
