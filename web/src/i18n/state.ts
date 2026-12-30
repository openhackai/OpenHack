export type Lang = "en" | "id";
export const LANGS: readonly Lang[] = ["en", "id"];
export const LANG_LABELS: Record<Lang, string> = { en: "English", id: "Bahasa Indonesia" };

/**
 * Explicit user choice, written by the settings UI (and nothing else). Hydration from the
 * workspace must not write this: otherwise a language set by the CLI or another browser gets
 * frozen on this device.
 */
const CHOICE_KEY = "openhack.langChoice";
/** Written by builds before this change; kept as an offline fallback only. */
const LEGACY_KEY = "openhack.lang";

function readStored(key: string): Lang | null {
  try {
    const value = window.localStorage.getItem(key);
    return value === "id" || value === "en" ? value : null;
  } catch {
    return null;
  }
}

function readInitial(): Lang {
  try {
    const choice = readStored(CHOICE_KEY);
    if (choice) return choice;
    const query = new URLSearchParams(window.location.search).get("lang");
    if (query === "id" || query === "en") return query;
    if (navigator.language.toLowerCase().startsWith("id")) return "id";
  } catch {
    // localStorage or URLSearchParams unavailable
  }
  return "en";
}

let current: Lang = typeof window === "undefined" ? "en" : readInitial();
const listeners = new Set<(lang: Lang) => void>();

export function getLang(): Lang {
  return current;
}

export function hasExplicitLang(): boolean {
  return readStored(CHOICE_KEY) !== null;
}

/** Explicit choice, or the pre-change value, for offline startup. */
export function getStoredLang(): Lang | null {
  return readStored(CHOICE_KEY) ?? readStored(LEGACY_KEY);
}

export function setLang(next: Lang, opts?: { reload?: boolean; persist?: boolean }) {
  if (current === next) return;
  current = next;
  try {
    if (opts?.persist !== false) {
      window.localStorage.setItem(CHOICE_KEY, next);
      window.localStorage.removeItem(LEGACY_KEY);
    }
  } catch {
    // storage disabled
  }
  for (const listener of listeners) listener(next);
  // The JSX runtime reads the global lang; reload so the full tree re-renders.
  if (opts?.reload !== false && typeof window !== "undefined") window.location.reload();
}

export function subscribeLang(listener: (lang: Lang) => void) {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}