import { useCallback, useSyncExternalStore } from "react";

/**
 * Hash routes carry their own query string ("#/scans?project=/src&status=failed"),
 * so filters survive a refresh and can be shared, like company/app's search params.
 */
export function hashParts(hash = window.location.hash) {
  const raw = hash.replace(/^#\/?/, "");
  const at = raw.indexOf("?");
  return {
    path: at === -1 ? raw : raw.slice(0, at),
    params: new URLSearchParams(at === -1 ? "" : raw.slice(at + 1)),
  };
}

/** Changes the route without adding a history entry (selection, filters). */
export function replaceRoute(hash: string) {
  if (window.location.hash === hash) return;
  window.history.replaceState(null, "", hash);
  window.dispatchEvent(new HashChangeEvent("hashchange"));
}

/** "?a=1" for the current route's query, or "" (to keep filters on links within a page). */
export function currentQuery(): string {
  const query = hashParts().params.toString();
  return query ? `?${query}` : "";
}

function subscribe(onChange: () => void) {
  window.addEventListener("hashchange", onChange);
  return () => window.removeEventListener("hashchange", onChange);
}

/** Writes several URL filters at once; a value equal to its default (or empty) is removed. */
export function setUrlParams(values: Record<string, string | null>) {
  const { path, params } = hashParts();
  for (const [key, value] of Object.entries(values)) {
    if (value === null || value === "") params.delete(key);
    else params.set(key, value);
  }
  const query = params.toString();
  replaceRoute(`#/${path}${query ? `?${query}` : ""}`);
}

/** A string filter kept in the route's query; the default is left out of the URL. */
export function useUrlState(key: string, fallback: string): [string, (value: string) => void] {
  const value = useSyncExternalStore(subscribe, () => hashParts().params.get(key) ?? fallback);
  const set = useCallback(
    (next: string) => setUrlParams({ [key]: next === fallback ? null : next }),
    [key, fallback],
  );
  return [value, set];
}
