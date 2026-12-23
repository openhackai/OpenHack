export type Lang = "en" | "id";
export const LANGS: readonly Lang[] = ["en", "id"];
export const LANG_LABELS: Record<Lang, string> = { en: "English", id: "Bahasa Indonesia" };
const STORAGE_KEY = "openhack.lang";

function readInitial(): Lang {
  try {
    const saved = window.localStorage.getItem(STORAGE_KEY);
    if (saved === "id" || saved === "en") return saved;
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

export function setLang(next: Lang, opts?: { reload?: boolean }) {
  if (current === next) return;
  current = next;
  try {
    window.localStorage.setItem(STORAGE_KEY, next);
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
