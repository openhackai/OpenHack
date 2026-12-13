import type { ReactNode } from "react";

/**
 * Small Markdown renderer for chat answers: headings, paragraphs, nested
 * lists, fenced code, quotes, inline code, bold, italic and http(s) links.
 * Builds React elements only (never HTML strings), so model output cannot
 * inject markup.
 */
export function Markdown({ text }: { text: string }) {
  return <div className="markdown">{blocks(text.replace(/\r\n?/g, "\n").split("\n"))}</div>;
}

type ListItem = { indent: number; ordered: boolean; text: string };

function blocks(lines: string[]): ReactNode[] {
  const out: ReactNode[] = [];
  let i = 0;
  while (i < lines.length) {
    const line = lines[i]!;
    const fence = line.match(/^\s*```\s*([\w+-]*)/);
    if (fence) {
      const code: string[] = [];
      i++;
      while (i < lines.length && !/^\s*```/.test(lines[i]!)) code.push(lines[i++]!);
      i++;
      out.push(<pre key={out.length} className="code-block"><code>{code.join("\n")}</code></pre>);
      continue;
    }
    if (!line.trim()) { i++; continue; }
    const heading = line.match(/^\s*(#{1,6})\s+(.*)$/);
    if (heading) {
      const level = Math.min(heading[1]!.length + 2, 6);
      const Tag = `h${level}` as "h3";
      out.push(<Tag key={out.length}>{inline(heading[2]!)}</Tag>);
      i++;
      continue;
    }
    if (/^\s*(---|\*\*\*|___)\s*$/.test(line)) { out.push(<hr key={out.length} />); i++; continue; }
    if (/^\s*>/.test(line)) {
      const quote: string[] = [];
      while (i < lines.length && /^\s*>/.test(lines[i]!)) quote.push(lines[i++]!.replace(/^\s*>\s?/, ""));
      out.push(<blockquote key={out.length}>{blocks(quote)}</blockquote>);
      continue;
    }
    if (listItem(line)) {
      const items: ListItem[] = [];
      while (i < lines.length) {
        const item = listItem(lines[i]!);
        if (item) { items.push(item); i++; continue; }
        // A wrapped continuation line belongs to the previous item.
        if (lines[i]!.trim() && /^\s{2,}\S/.test(lines[i]!) && items.length) { items[items.length - 1]!.text += ` ${lines[i]!.trim()}`; i++; continue; }
        break;
      }
      out.push(<List key={out.length} items={items} />);
      continue;
    }
    const paragraph: string[] = [];
    while (i < lines.length && lines[i]!.trim() && !/^\s*(```|#{1,6}\s|>)/.test(lines[i]!) && !listItem(lines[i]!)) paragraph.push(lines[i++]!.trim());
    // Guard against a line that no handler and the paragraph loop both reject:
    // consume it as its own paragraph so `i` always advances.
    if (!paragraph.length) { paragraph.push(line.trim()); i++; }
    out.push(<p key={out.length}>{inline(paragraph.join(" "))}</p>);
  }
  return out;
}

function listItem(line: string): ListItem | null {
  const match = line.match(/^(\s*)([-*+]|\d+[.)])\s+(.*)$/);
  return match ? { indent: match[1]!.replace(/\t/g, "  ").length, ordered: /\d/.test(match[2]!), text: match[3]! } : null;
}

/** Items indented deeper than the first one nest under the item before them. */
function List({ items }: { items: ListItem[] }) {
  const base = items[0]!.indent;
  const groups: { item: ListItem; children: ListItem[] }[] = [];
  for (const item of items) {
    if (item.indent > base && groups.length) groups[groups.length - 1]!.children.push(item);
    else groups.push({ item, children: [] });
  }
  const Tag = items[0]!.ordered ? "ol" : "ul";
  return (
    <Tag>
      {groups.map(({ item, children }, index) => (
        <li key={index}>
          {inline(item.text)}
          {children.length > 0 && <List items={children} />}
        </li>
      ))}
    </Tag>
  );
}

const INLINE = /(`[^`]+`)|(\*\*[^*]+\*\*|__[^_]+__)|(\*[^*\s][^*]*\*|_[^_\s][^_]*_)|(\[[^\]]+\]\((https?:\/\/[^\s)]+)\))/g;

function inline(text: string): ReactNode[] {
  const out: ReactNode[] = [];
  let last = 0;
  for (const match of text.matchAll(INLINE)) {
    const at = match.index ?? 0;
    if (at > last) out.push(text.slice(last, at));
    const [token] = match;
    if (match[1]) out.push(<code key={at}>{token.slice(1, -1)}</code>);
    else if (match[2]) out.push(<strong key={at}>{inline(token.slice(2, -2))}</strong>);
    else if (match[3]) out.push(<em key={at}>{inline(token.slice(1, -1))}</em>);
    else if (match[4]) {
      const label = token.slice(1, token.indexOf("]("));
      out.push(<a key={at} href={match[5]} target="_blank" rel="noopener noreferrer">{label}</a>);
    }
    last = at + token.length;
  }
  if (last < text.length) out.push(text.slice(last));
  return out;
}
