import { getLang } from "./state";
import { tLang } from "../../../src/shared/i18n";

/** Translate a string for the active web UI language. */
export function lookupText(value: string): string {
  return tLang(getLang(), value);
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
  if (lang === "en") return props;
  const tag = typeof type === "string" ? type.toLowerCase() : "";
  if (SKIP_ELEMENTS.has(tag)) return props;

  let out: Record<string, unknown> | undefined;
  const set = (key: string, value: unknown) => {
    if (!out) out = { ...props };
    out[key] = value;
  };
  const tr = (value: string) => tLang(lang, value);
  for (const key of Object.keys(props)) {
    if (TRANSLATED_PROPS.has(key) && typeof props[key] === "string") {
      const next = tr(props[key] as string);
      if (next !== props[key]) set(key, next);
    }
  }
  const translateChild = (child: unknown): unknown => {
    if (typeof child === "string") return tr(child);
    if (Array.isArray(child)) return child.map(translateChild);
    return child;
  };
  if ("children" in props) {
    const next = translateChild(props.children);
    if (next !== props.children) set("children", next);
  }
  return out ?? props;
}
