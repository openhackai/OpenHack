import { Suspense } from "react";
import { CopyForAgent } from "./CopyForAgent";
import Markdown from "react-markdown";
import { lazyWithFallback } from "../stale-build";
import { providerLabel } from "../../../src/shared/providers";
import { parseReviews, type Review } from "../validation-reviews";
import { ProviderMark, useEndpoints } from "./provider-icons";
import { taskModel, useScan } from "./ScanProviders";

// Plain, unhighlighted code if the highlighter's file can't load (a tab left open across an update).
const SyntaxTokens = lazyWithFallback(
  () => import("./SyntaxTokens"),
  ({ children }: { children: string; language?: string; inline?: boolean }) => <code>{children}</code>,
);

export function SourceCode({ children, language = "", inline = false }: { children: string; language?: string; inline?: boolean }) {
  const code = <code className="syntax"><Suspense fallback={children}>
    <SyntaxTokens language={language} inline={inline}>{children}</SyntaxTokens>
  </Suspense></code>;
  return inline ? <span className="fd-inline-code">{code}<CopyForAgent markdown={() => children} label="Copy" className="fd-inline-copy" /></span> : code;
}

export function CodeSnippet({ source, language, location, startLine, title }: {
  source: unknown; language?: string; location?: string; startLine?: number; title?: string;
}) {
  const text = typeof source === "string" ? source : asText(source);
  const lines = text.replace(/\n$/, "").split("\n");
  // With nothing else in its header, Copy sits in the code box's corner rather than on a row of its own.
  return <div className={title || location ? "fd-snippet" : "fd-snippet is-bare"}>
    <div className="fd-snippet-head">
      {title && <strong>{title}</strong>}
      {location && <><span>Location</span><code>{location}</code></>}
      <CopyForAgent markdown={() => text} label="Copy" />
    </div>
    <div className="fd-code-scroll" tabIndex={0} aria-label={location ?? "Code snippet"}>
      <pre className={startLine === undefined ? "" : "fd-flagged-code"}>
        <span className="fd-line-numbers" aria-hidden="true">{lines.map((_, i) => (startLine ?? 1) + i).join("\n")}</span>
        <SourceCode language={language}>{text.replace(/\n$/, "")}</SourceCode>
      </pre>
    </div>
  </div>;
}

/**
 * A request or response section: the heading and Copy on one row. Engines often describe the
 * exchange in a sentence rather than quoting it, so a sentence reads as prose (its JSON as inline
 * code) and only a raw HTTP message gets the code view.
 */
export function Evidence({ heading, source }: { heading: string; source: unknown }) {
  const text = (typeof source === "string" ? source : asText(source)).replace(/\n$/, "");
  const raw = looksLikeHttp(text);
  return <section className="fd-section fd-evidence">
    <div className="fd-evidence-head">
      <h3>{heading}</h3>
      <CopyForAgent markdown={() => text} label="Copy" />
    </div>
    {raw
      ? <div className="fd-code-scroll" tabIndex={0} aria-label={heading}>
          <pre>
            <span className="fd-line-numbers" aria-hidden="true">{text.split("\n").map((_, i) => i + 1).join("\n")}</span>
            <SourceCode language="http">{text}</SourceCode>
          </pre>
        </div>
      : <FindingMarkdown>{inlineJson(text.trim())}</FindingMarkdown>}
  </section>;
}

/**
 * Wrap each outermost {...} in a sentence (nested braces included) as inline code. Every character
 * of the evidence is shown as the target received it: backticks outside the code are escaped, and
 * each code span is fenced with more backticks than it contains.
 */
export function inlineJson(text: string): string {
  let out = "", depth = 0, start = 0;
  const prose = (part: string) => part.replace(/`/g, "\\`");
  const code = (part: string) => {
    const fence = "`".repeat(Math.max(0, ...(part.match(/`+/g) ?? []).map((run) => run.length)) + 1);
    const pad = part.startsWith("`") || part.endsWith("`") ? " " : "";
    return fence + pad + part + pad + fence;
  };
  for (let i = 0; i < text.length; i++) {
    if (text[i] === "{") { if (depth++ === 0) { out += prose(text.slice(start, i)); start = i; } }
    else if (text[i] === "}" && depth > 0 && --depth === 0) { out += code(text.slice(start, i + 1)); start = i + 1; }
  }
  return out + prose(text.slice(start));
}

/** A raw HTTP message: a request line, a status line, or header lines. */
function looksLikeHttp(text: string): boolean {
  const first = text.trimStart().split("\n", 1)[0] ?? "";
  return /^(GET|POST|PUT|PATCH|DELETE|HEAD|OPTIONS|CONNECT|TRACE) \S+/.test(first)
    || /^HTTP\/\d/.test(first)
    || /^curl\s/.test(first)
    || /^[A-Za-z-]+: .+\n[A-Za-z-]+: /m.test(text);
}

/** Coerce any value to plain text for a code block, never throwing. */
function asText(value: unknown): string {
  if (typeof value === "string") return value;
  if (value == null) return "";
  if (Array.isArray(value)) return value.map(asText).join("\n");
  if (typeof value === "object") {
    try { return JSON.stringify(value, null, 2); } catch { return String(value); }
  }
  return String(value);
}

/**
 * Coerce finding content to markdown text. Engine fields are usually strings,
 * but a field can arrive as a list of steps or another JSON value; react-markdown
 * throws on a non-string child, which would blank the page. An array becomes a
 * bulleted list; anything else is stringified.
 */
export function asMarkdown(value: unknown): string {
  if (typeof value === "string") return value;
  if (value == null) return "";
  if (Array.isArray(value)) {
    return value
      .map((item) => (typeof item === "string" ? item : asMarkdown(item)))
      .map((line) => line.trim())
      .filter(Boolean)
      .map((line) => (/^\s*([-*+]|\d+[.)])\s/.test(line) ? line : `- ${line}`))
      .join("\n");
  }
  if (typeof value === "object") {
    try { return "```json\n" + JSON.stringify(value, null, 2) + "\n```"; } catch { return String(value); }
  }
  return String(value);
}

export function FindingMarkdown({ children, file = "" }: { children: unknown; file?: string }) {
  const text = asMarkdown(children);
  return <div className="fd-prose"><Markdown components={{
    img: ({ alt }) => <>{alt}</>,
    pre: ({ node }) => {
      const code = node?.children[0];
      if (code?.type !== "element") return null;
      const source = code.children.map(child => child.type === "text" ? child.value : "").join("").replace(/\n$/, "");
      const classes = code.properties.className;
      const grammar = Array.isArray(classes) ? classes.find(c => String(c).startsWith("language-")) : undefined;
      return <CodeSnippet source={source} language={grammar ? String(grammar).slice(9) : file} />;
    },
    code: ({ children, className }) => {
      const source = String(children);
      const language = className?.match(/^language-(.+)$/)?.[1];
      return <SourceCode language={language ?? file} inline={!language && !source.endsWith("\n")}>{source}</SourceCode>;
    },
  }}>{text}</Markdown></div>;
}

const REVIEWERS = {
  advocate: { name: "Advocate", job: "Makes the case for it" },
  validator: { name: "Validator", job: "Tries to disprove it" },
  judge: { name: "Judge", job: "Makes the final call" },
} as const;

/**
 * The Advocate, Validator and Judge reviews behind a verdict. They are
 * supplementary detail, so the whole section is one accordion that stays
 * collapsed until the reader opens it. When the scan used several models, each
 * review names the one that wrote it.
 */
export function ValidationReason({ reason, file, scanId, findingId }: { reason: unknown; file: string; scanId: string; findingId: string }) {
  const scan = useScan(scanId);
  const endpoints = useEndpoints();
  const text = asMarkdown(reason);
  const parsed = parseReviews(text);
  const modelFor = (role: Review["role"]) => {
    if (!scan || !(scan.fallbackUsed || Object.values(scan.roleModels ?? {}).some(Boolean))) return null;
    const task = scan.execution?.tasks.find((item) => item.role === role && item.candidate === findingId);
    return task ? taskModel(scan, task) : null;
  };
  const body = parsed
    ? <div className="fd-reviews">
        {parsed.reviews.map(({ role, verdict, lead, rest }) => {
          const choice = modelFor(role);
          return <div key={role} className="fd-review">
            <div className="fd-reviewer">
              <h4>{REVIEWERS[role].name} <span className={`validation validation-${verdict}`}>{verdict}</span></h4>
              <span>{REVIEWERS[role].job}</span>
              {choice && <span className="fd-reviewer-model" title={`${providerLabel(choice.provider, endpoints)} · ${choice.model}`}>
                <ProviderMark provider={choice.provider} size={14} aria-hidden="true" />
                <span className="truncate">{choice.model}</span>
              </span>}
            </div>
            <div className="fd-review-text">
              <div className="fd-review-lead"><FindingMarkdown file={file}>{lead}</FindingMarkdown></div>
              {rest && <FindingMarkdown file={file}>{rest}</FindingMarkdown>}
              {role === "judge" && parsed.withheld && <p className="fd-review-withheld">Not confirmed: {parsed.withheld}</p>}
            </div>
          </div>;
        })}
      </div>
    : <FindingMarkdown file={file}>{text || "This finding has not yet been reviewed."}</FindingMarkdown>;
  return <details className="fd-validation fd-plain-code">
    <summary>How this was validated</summary>
    <div className="fd-validation-body">{body}</div>
  </details>;
}
