import { lazy, useSyncExternalStore, type ComponentType } from "react";

/**
 * After OpenHack updates, a tab opened before the update still points at the
 * old build's code-split files, which the server no longer has. Instead of
 * reloading on its own (which would drop anything the user is typing), the
 * tab keeps working with a plain fallback and offers a reload they choose.
 */
let stale = false;
const listeners = new Set<() => void>();

/** Records that this tab's build is out of date, which shows the update notice. */
export function markStale() {
  if (stale) return;
  stale = true;
  for (const listener of listeners) listener();
}

export function useStaleBuild(): boolean {
  return useSyncExternalStore(
    (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    () => stale,
  );
}

/**
 * A lazily loaded component that renders `Fallback` if its file can't be
 * loaded, so a stale tab degrades (for example to unhighlighted code) rather
 * than crashing the page.
 */
export function lazyWithFallback<P extends object>(
  load: () => Promise<{ default: ComponentType<P> }>,
  Fallback: ComponentType<P>,
) {
  return lazy(() =>
    load().catch(() => {
      markStale();
      return { default: Fallback };
    }),
  );
}
