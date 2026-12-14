import { Suspense } from "react";
import { CopyForAgent } from "./CopyForAgent";
import Markdown from "react-markdown";
import { lazyWithFallback } from "../stale-build";

// Plain, unhighlighted code if the highlighter's file can't load (a tab left open across an update).
const SyntaxTokens = lazyWithFallback(
  () => import("./SyntaxTokens"),
  ({ children }: { children: string; language?: string; inline?: boolean }) => <>{children}</>,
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
  return <div className="fd-snippet">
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

/**
 * The Judge, Advocate and Validator reviews behind a verdict. They are
 * supplementary detail, so the whole section is one accordion that stays
 * collapsed until the reader opens it.
 */
export function ValidationReason({ reason, file }: { reason: unknown; file: string }) {
  const text = asMarkdown(reason);
  const matches = [...text.matchAll(/^(Advocate|Validator|Judge): (validated|uncertain|rejected|missing) — /gm)];
  const structured = matches.map(match => match[1]).join(",") === "Advocate,Validator,Judge" && matches[0]?.index === 0;
  const body = structured
    ? matches.map((match, i) => {
        const role = match[1]!, verdict = match[2]!;
        const segment = text.slice(match.index! + match[0].length, matches[i + 1]?.index).trim();
        return <div key={role} className="fd-review">
          <h4>{role} <span className={`validation validation-${verdict}`}>{verdict}</span></h4>
          <FindingMarkdown file={file}>{segment}</FindingMarkdown>
        </div>;
      })
    : <FindingMarkdown file={file}>{text || "This finding has not yet been reviewed."}</FindingMarkdown>;
  return <details className="fd-validation">
    <summary>How this was validated</summary>
    <div className="fd-validation-body">{body}</div>
  </details>;
}
