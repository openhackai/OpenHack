import { id as idDictionary } from "./i18n-id";

export type Lang = "en" | "id";

export function detectLang(): Lang {
  const env = (typeof process !== "undefined" && (process.env.OPENHACK_LANG || process.env.LANG || process.env.LC_ALL || process.env.LC_MESSAGES)) || "";
  const lower = env.toLowerCase();
  if (lower === "id" || lower.startsWith("id_") || lower.startsWith("id-") || lower.startsWith("id.")) return "id";
  if (lower === "en" || lower.startsWith("en_") || lower.startsWith("en-") || lower.startsWith("en.")) return "en";
  try {
    if (typeof navigator !== "undefined" && navigator.language?.toLowerCase().startsWith("id")) return "id";
  } catch {
    // no navigator
  }
  return "en";
}

let current: Lang = detectLang();

export function getLang(): Lang {
  return current;
}

export function setLang(lang: Lang) {
  current = lang;
}

const dicts: Record<Lang, Record<string, string>> = { en: {}, id: idDictionary };

/** Translate a static UI/CLI string. Unknown strings pass through unchanged. */
export function t(text: string): string {
  const dict = dicts[current];
  if (!dict || !text) return text;
  return dict[text] ?? text;
}
