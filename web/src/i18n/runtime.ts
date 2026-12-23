import { id as idDictionary } from "./id";
import { getLang } from "./state";

const dictionaries: Record<string, Record<string, string>> = { id: idDictionary };

/** Exact-match lookup. Unknown strings (data, code, findings) are never altered. */
export function lookup(dict: Record<string, string>, value: string): string {
  if (value in dict) return dict[value] ?? value;
  const trimmed = value.trim();
  if (!trimmed || trimmed === value) return value;
  const translated = dict[trimmed];
  if (!translated) return value;
  const start = value.indexOf(trimmed);
  return value.slice(0, start) + translated + value.slice(start + trimmed.length);
}

const TRANSLATED_PROPS = new Set([
  "placeholder", "title", "aria-label", "alt", "label", "description", "hint",
  "heading", "caption", "emptyText", "confirmLabel", "cancelLabel", "subtitle",
  "buttonLabel", "helper",
]);
const SKIP_ELEMENTS = new Set(["code", "pre", "script", "style"]);

export function translateElement(type: unknown, props: Record<string, unknown> | null | undefined): Record<string, unknown> {
  if (!props) return props ?? {};
  const lang = getLang();
  const dict = dictionaries[lang] ?? {};
  if (!Object.keys(dict).length) return props;
  const tag = typeof type === "string" ? type.toLowerCase() : "";
  if (SKIP_ELEMENTS.has(tag)) return props;

  let out: Record<string, unknown> | undefined;
  const set = (key: string, value: unknown) => {
    if (!out) out = { ...props };
    out[key] = value;
  };
  for (const key of Object.keys(props)) {
    if (TRANSLATED_PROPS.has(key) && typeof props[key] === "string") {
      const next = lookup(dict, props[key] as string);
      if (next !== props[key]) set(key, next);
    }
  }
  const translateChild = (child: unknown): unknown => {
    if (typeof child === "string") return lookup(dict, child);
    if (Array.isArray(child)) return child.map(translateChild);
    return child;
  };
  if ("children" in props) {
    const next = translateChild(props.children);
    if (next !== props.children) set("children", next);
  }
  return out ?? props;
}
