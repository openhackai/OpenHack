import { useMemo, type ReactNode } from "react";
import { codeLanguage } from "../code-language";
import { common, createLowlight } from "lowlight";
import http from "highlight.js/lib/languages/http";

// Pentest evidence is mostly raw HTTP, which the common set does not include.
const highlighter = createLowlight({ ...common, http });
type HighlightNode = ReturnType<typeof highlighter.highlight>["children"][number];

/**
 * Highlighting runs on the main thread, so it is bounded. Auto-detection tries
 * every grammar and grows with the text (a 2,000-line HTTP response took
 * seconds and froze the page), so it only runs on short snippets over the
 * common grammars; larger blocks stay plain text.
 */
const AUTO_DETECT_LIMIT = 3000;
const HIGHLIGHT_LIMIT = 50_000;
const AUTO_SUBSET = ["javascript", "typescript", "python", "go", "java", "ruby", "php", "bash", "json", "yaml", "sql", "xml", "css", "http", "rust", "csharp"];

/** Cheap, exact sniffs for the shapes pentest evidence usually has. */
function sniff(text: string): string {
  const start = text.trimStart().slice(0, 200);
  // A script names its interpreter on its first line; that holds however long the script is.
  const shebang = /^#!(?:\S*\/)?(?:env\s+(?:-\S+\s+)*)?(\S+)/.exec(start)?.[1] ?? "";
  if (/^python/.test(shebang)) return "python";
  if (/^(ba|z|da)?sh$/.test(shebang)) return "bash";
  if (/^(node|deno|bun)$/.test(shebang)) return "javascript";
  if (/^ruby$/.test(shebang)) return "ruby";
  if (/^php$/.test(shebang)) return "php";
  if (/^(GET|POST|PUT|PATCH|DELETE|HEAD|OPTIONS) \S+ HTTP\/\d|^HTTP\/\d(\.\d)? \d{3}/.test(start)) return "http";
  if (/^[[{]/.test(start)) {
    try { JSON.parse(text); return "json"; } catch { /* not JSON */ }
  }
  return "";
}

function tokens(nodes: HighlightNode[]): ReactNode {
  return nodes.map((node, index) => {
    if (node.type === "text") return node.value;
    if (node.type !== "element") return null;
    const classes = node.properties.className;
    return <span key={index} className={Array.isArray(classes) ? classes.join(" ") : undefined}>{tokens(node.children)}</span>;
  });
}

export default function SyntaxTokens({ children, language = "", inline = false }: { children: string; language?: string; inline?: boolean }) {
  const content = useMemo(() => {
    if (children.length > HIGHLIGHT_LIMIT) return children;
    const grammar = codeLanguage(language) || (inline ? "" : sniff(children));
    if (grammar && highlighter.registered(grammar)) return tokens(highlighter.highlight(grammar, children).children);
    if (inline || children.length > AUTO_DETECT_LIMIT) return children;
    return tokens(highlighter.highlightAuto(children, { subset: AUTO_SUBSET.filter((name) => highlighter.registered(name)) }).children);
  }, [children, language, inline]);
  return <>{content}</>;
}
