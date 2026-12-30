import { Suspense } from "react";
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
const SKIP_ELEMENTS = new Set(["code", "pre", "script", "style", "suspense"]);
const CODE_COMPONENT_NAMES = new Set(["SourceCode", "SyntaxTokens", "CodeSnippet", "Suspense"]);
const LAZY = typeof Symbol !== "undefined" ? Symbol.for("react.lazy") : undefined;

export function translateElement(type: unknown, props: Record<string, unknown> | null | undefined): Record<string, unknown> {
  if (!props) return props ?? {};
  // Callers can opt out explicitly for untrusted/evidence content.
  if (props.translate === false || props["data-no-translate"] === "true") return props;
  const lang = getLang();
  if (lang === "en") return props;
  const tag = typeof type === "string" ? type.toLowerCase() : "";
  if (SKIP_ELEMENTS.has(tag)) return props;
  // React.lazy components expose their inner name only after resolution; treat them as opaque.
  if (typeof type === "object" && type !== null && LAZY !== undefined && (type as { $$typeof?: symbol }).$$typeof === LAZY) return props;
  const typeName = typeof type === "function"
    ? ((type as { displayName?: string; name?: string }).displayName || (type as { name?: string }).name || "")
    : "";
  // Never translate code/evidence content or snippets (findings, proofs, source).
  if (CODE_COMPONENT_NAMES.has(typeName) || (typeof type === "function" && ("language" in props || "source" in props))) return props;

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
