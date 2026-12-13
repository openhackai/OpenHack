import { useMemo, type ReactNode } from "react";
import { codeLanguage } from "../code-language";
import { common, createLowlight } from "lowlight";

const highlighter = createLowlight(common);
type HighlightNode = ReturnType<typeof highlighter.highlight>["children"][number];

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
    const grammar = codeLanguage(language);
    if (grammar && highlighter.registered(grammar)) return tokens(highlighter.highlight(grammar, children).children);
    return inline ? children : tokens(highlighter.highlightAuto(children).children);
  }, [children, language, inline]);
  return <>{content}</>;
}
