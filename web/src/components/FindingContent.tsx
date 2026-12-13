import { lazy, Suspense } from "react";
import { CopyForAgent } from "./CopyForAgent";
import Markdown from "react-markdown";

const SyntaxTokens = lazy(() => import("./SyntaxTokens"));

export function SourceCode({ children, language = "", inline = false }: { children: string; language?: string; inline?: boolean }) {
  const code = <code className="syntax"><Suspense fallback={children}>
    <SyntaxTokens language={language} inline={inline}>{children}</SyntaxTokens>
  </Suspense></code>;
  return inline ? <span className="fd-inline-code">{code}<CopyForAgent markdown={() => children} label="Copy" className="fd-inline-copy" /></span> : code;
}

export function CodeSnippet({ source, language, location, startLine, title }: {
  source: string; language?: string; location?: string; startLine?: number; title?: string;
}) {
  const lines = source.replace(/\n$/, "").split("\n");
  return <div className="fd-snippet">
    <div className="fd-snippet-head">
      {title && <strong>{title}</strong>}
      {location && <><span>Location</span><code>{location}</code></>}
      <CopyForAgent markdown={() => source} label="Copy" />
    </div>
    <div className="fd-code-scroll" tabIndex={0} aria-label={location ?? "Code snippet"}>
      <pre className={startLine === undefined ? "" : "fd-flagged-code"}>
        <span className="fd-line-numbers" aria-hidden="true">{lines.map((_, i) => (startLine ?? 1) + i).join("\n")}</span>
        <SourceCode language={language}>{source.replace(/\n$/, "")}</SourceCode>
      </pre>
    </div>
  </div>;
}

export function FindingMarkdown({ children, file = "" }: { children: string; file?: string }) {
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
  }}>{children}</Markdown></div>;
}

export function ValidationReason({ reason, file }: { reason: string; file: string }) {
  const matches = [...reason.matchAll(/^(Advocate|Validator|Judge): (validated|uncertain|rejected|missing) — /gm)];
  if (matches.map(match => match[1]).join(",") !== "Advocate,Validator,Judge" || matches[0]?.index !== 0) {
    return <FindingMarkdown file={file}>{reason || "This finding has not yet been reviewed."}</FindingMarkdown>;
  }
  const reviews = matches.map((match, i) => ({
    role: match[1], verdict: match[2], body: reason.slice(match.index + match[0].length, matches[i + 1]?.index).trim(),
  }));
  function review({ role, verdict, body }: typeof reviews[number]) {
    return <div key={role} className="fd-review">
      <h4>{role} <span className={`validation validation-${verdict}`}>{verdict}</span></h4>
      <FindingMarkdown file={file}>{body}</FindingMarkdown>
    </div>;
  }
  return <>{review(reviews[2]!)}<details className="fd-review-details">
    <summary>Independent reviews</summary>{reviews.slice(0, 2).map(review)}
  </details></>;
}
