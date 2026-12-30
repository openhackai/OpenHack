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

type Messages = Record<string, string>;
const dicts: Record<Lang, Messages> = { en: {}, id: idDictionary };

type Params = Record<string, string | number>;

/** Pattern rules for dynamic strings (interpolated template literals). */
const patterns: Array<{ re: RegExp; key: string }> = [
  { re: /^Saved\. Restart the dashboard for port (\d+)\.$/, key: "Saved. Restart the dashboard for port {port}." },
  { re: /^The dashboard runs on port (\d+)\.$/, key: "The dashboard runs on port {port}." },
  { re: /^Open :(\d+)$/, key: "Open :{port}" },
  { re: /^Updating to (.+)…$/, key: "Updating to {version}…" },
  { re: /^Version (.+) is available\.$/, key: "Version {version} is available." },
  { re: /^Update to (.+)$/, key: "Update to {version}" },
  { re: /^Scan started: (.+) · (.+) · (.+)$/, key: "Scan started: {name} · {id} · {path}" },
  { re: /^Resuming scan: (.+) · (.+) · (.+)$/, key: "Resuming scan: {name} · {id} · {path}" },
  { re: /^No project found at (.+)\.$/, key: "No project found at {path}." },
  { re: /^Scan not found: (.+)$/, key: "Scan not found: {id}" },
  { re: /^Nothing to resume: scan is already (.+)\.$/, key: "Nothing to resume: scan is already {state}." },
  { re: /^OpenHack (\S+) is up to date\.$/, key: "OpenHack {version} is up to date." },
  { re: /^OpenHack (\S+) is available\. You have (\S+)\.$/, key: "OpenHack {latest} is available. You have {current}." },
  { re: /^Downloading OpenHack (\S+)…$/, key: "Downloading OpenHack {version}…" },
  { re: /^Updated OpenHack (\S+) to (\S+)\.$/, key: "Updated OpenHack {from} to {to}." },
  { re: /^Restarted the dashboard: (.+)$/, key: "Restarted the dashboard: {url}" },
  { re: /^Dashboard: (.+) · (.+)$/, key: "Dashboard: {state} · {url}" },
  { re: /^Paused at the (.+) limit\. Resume continues it\.$/, key: "Paused at the {limit} limit. Resume continues it." },
  { re: /^(\d+) findings?$/, key: "{count} findings" },
  { re: /^(\d+) scans?$/, key: "{count} scans" },
  { re: /^(\d+) projects?$/, key: "{count} projects" },
  { re: /^(\d+) runs?$/, key: "{count} runs" },
  { re: /^(\d+) files?$/, key: "{count} files" },
  { re: /^(\d+) targets?$/, key: "{count} targets" },
  { re: /^(\d+) hosts?$/, key: "{count} hosts" },
  { re: /^(\d+) endpoints?$/, key: "{count} endpoints" },
  { re: /^(\d+) routes?$/, key: "{count} routes" },
  { re: /^(\d+) requests?$/, key: "{count} requests" },
  { re: /^(\d+) events?$/, key: "{count} events" },
  { re: /^(\d+) tools?$/, key: "{count} tools" },
  { re: /^(\d+) messages?$/, key: "{count} messages" },
  { re: /^(\d+) results?$/, key: "{count} results" },
  { re: /^(\d+) agents?$/, key: "{count} agents" },
  { re: /^(\d+) workers?$/, key: "{count} workers" },
  { re: /^(\d+)m (\d+)s$/, key: "{minutes}m {seconds}s" },
  { re: /^(\d+)h (\d+)m$/, key: "{hours}h {minutes}m" },
  { re: /^(\d+)m ago$/, key: "{count}m ago" },
  { re: /^(\d+)h ago$/, key: "{count}h ago" },
  { re: /^(\d+)d ago$/, key: "{count}d ago" },
  { re: /^No matches for “(.*)”\.$/, key: "No matches for “{query}”." },
  { re: /^No listed model matches “(.*)”\.$/, key: "No listed model matches “{query}”." },
  { re: /^No project matches “(.*)”$/, key: "No project matches “{query}”" },
  { re: /^No provider matches “(.*)”$/, key: "No provider matches “{query}”" },
  { re: /^No target matches “(.*)”$/, key: "No target matches “{query}”" },
];

function format(template: string, params: Params): string {
  return template.replace(/\{(\w+)\}/g, (_, name: string) => String(params[name] ?? `{${name}}`));
}

function lookup(dict: Messages, value: string): string | undefined {
  if (Object.hasOwn(dict, value)) return dict[value];
  const trimmed = value.trim();
  if (!trimmed || trimmed === value) return undefined;
  if (!Object.hasOwn(dict, trimmed)) return undefined;
  const translated = dict[trimmed];
  if (translated === undefined) return undefined;
  const start = value.indexOf(trimmed);
  return value.slice(0, start) + translated + value.slice(start + trimmed.length);
}

function matchPattern(dict: Messages, value: string): string | undefined {
  // Untrusted text (finding titles, impact, evidence) can be very large. Anchored
  // patterns above are linear, but a length cap keeps any future backtracking
  // pattern from freezing the UI on remote content.
  if (value.length > 512) return undefined;
  for (const p of patterns) {
    const m = value.match(p.re);
    if (!m) continue;
    if (!Object.hasOwn(dict, p.key)) continue;
    const template = dict[p.key];
    if (template === undefined) continue;
    // map positional captures to named params by order of appearance in key
    const names = [...p.key.matchAll(/\{(\w+)\}/g)].map(x => x[1]).filter((n): n is string => Boolean(n));
    const params: Params = {};
    names.forEach((name, i) => { params[name] = m[i + 1] ?? ""; });
    return format(template, params);
  }
  return undefined;
}

/** Translate a UI/CLI string. Supports exact match, trim-surrounding match, and dynamic patterns. */
export function t(text: string, params?: Params): string {
  const dict = dicts[current];
  if (!dict || !text) return text;
  if (params) {
    const template = Object.hasOwn(dict, text) ? (dict[text] ?? text) : text;
    return format(template, params);
  }
  return lookup(dict, text) ?? matchPattern(dict, text) ?? text;
}

/** Translate using an explicit lang (useful for tests). */
export function tLang(lang: Lang, text: string, params?: Params): string {
  const dict = dicts[lang];
  if (!dict || !text) return text;
  if (params) {
    const template = Object.hasOwn(dict, text) ? (dict[text] ?? text) : text;
    return format(template, params);
  }
  return lookup(dict, text) ?? matchPattern(dict, text) ?? text;
}

