import { useEffect, useState } from "react";
import { Button } from "./controls/Button";
import { RefreshCw, X } from "./nucleo-icons";
import { Spinner } from "./ui";
import { useStaleBuild } from "../stale-build";
import { installUpdate, loadUpdate, useUpdate } from "../update";

const dismissedKey = "openhack-update-dismissed";

/**
 * Bottom-right notice. It offers a new version of OpenHack with one button to install it, follows
 * the install, and separately tells a tab left open across an update to reload. Reloading and
 * updating are always the user's choice, so nothing they typed is lost.
 */
export function UpdateNotice() {
  const stale = useStaleBuild();
  const { view, target, error } = useUpdate();
  const [dismissed, setDismissed] = useState(() => {
    try { return sessionStorage.getItem(dismissedKey); }
    catch { return null; }
  });
  useEffect(() => {
    void loadUpdate();
    const timer = setInterval(() => void loadUpdate(), 60 * 60_000);
    return () => clearInterval(timer);
  }, []);

  if (target) {
    const percent = view?.state === "downloading" && view.progress !== undefined ? ` ${Math.round(view.progress * 100)}%` : "";
    const step = view?.state === "installing" ? "Installing" : view?.state === "restarting" ? "Restarting on" : "Downloading";
    return (
      <div className="update-notice" role="status">
        <Spinner size={12} />
        <span>{step} OpenHack {target}…{percent}</span>
      </div>
    );
  }
  if (stale) {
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
  const latest = view?.latest;
  if (!view?.available || !latest || dismissed === latest) return null;
  const dismiss = () => {
    setDismissed(latest);
    try { sessionStorage.setItem(dismissedKey, latest); }
    catch { /* Keep the dismissal in memory if storage is blocked or full. */ }
  };
  return (
    <div className="update-notice" role="status">
      <span className="update-notice-text">
        <span>OpenHack {latest} is available. You have {view.current}.</span>
        {error && <span className="update-notice-error">{error}</span>}
        {!view.canInstall && <span className="update-notice-how">{view.reason} Run <code>{view.command}</code> in a terminal.</span>}
      </span>
      {view.canInstall && (
        <Button className="button primary" onClick={() => void installUpdate()}>
          {error ? "Try again" : "Update"}
        </Button>
      )}
      <Button className="icon-button" aria-label="Not now" onClick={dismiss}>
        <X size={12} />
      </Button>
    </div>
  );
}
