import { createContext, memo, useContext, useMemo, type MouseEvent, type ReactNode } from "react";
import Markdown, { type Components } from "react-markdown";
import remarkGfm from "remark-gfm";
import type { Report } from "../../../src/shared/contracts";
import type { SheetEntry } from "./EntitySheet";
import { isPentestFinding, type InboxFinding } from "./FindingsInbox";
import { SourceCode } from "./FindingContent";
import { Globe, IconNavScans } from "./nucleo-icons";

/**
 * Home chat answers (company/app AssistantMarkdown): GitHub-flavored Markdown
 * with tables, and dashboard links turned into chips. The assistant cites
 * findings, scans and pentests with the `link` its tools return; a finding
 * chip shows its severity, title and project, and a plain click opens it in a
 * side sheet so the chat stays in place.
 */

export interface ChatLinks {
  findings: InboxFinding[];
  scans: Report[];
  pentests: { id: string; name: string; targetUrl: string }[];
  /** Open a cited item in the side sheet; modified clicks keep the link. */
  open?: (entry: SheetEntry) => void;
}
const LinksContext = createContext<ChatLinks & { scanNumbers: Map<string, number> }>({ findings: [], scans: [], pentests: [], scanNumbers: new Map() });

const decode = (value: string) => { try { return decodeURIComponent(value); } catch { return value; } };
const plainClick = (event: MouseEvent) => event.button === 0 && !event.metaKey && !event.ctrlKey && !event.shiftKey && !event.altKey;

function FindingChip({ findingKey, href, fallback }: { findingKey: string; href: string; fallback: ReactNode }) {
  const { findings, open } = useContext(LinksContext);
  const finding = findings.find((item) => item.key === findingKey);
  if (!finding) return <a className="chat-link" href={href}>{fallback}</a>;
  const where = isPentestFinding(finding) ? finding.engagementName : finding.project;
  return (
    <a
      className="chat-chip"
      href={href}
      aria-label={`${finding.title}, ${finding.severity} severity, ${where}`}
      onClick={(event) => { if (open && plainClick(event)) { event.preventDefault(); open({ kind: "finding", key: finding.key }); } }}
    >
      <span className={`chat-chip-dot severity-dot-${finding.severity}`} aria-hidden="true" />
      <span className="chat-chip-title">{finding.title}</span>
      <span className="chat-chip-meta">{where}</span>
    </a>
  );
}

function ScanChip({ scanId, href, fallback }: { scanId: string; href: string; fallback: ReactNode }) {
  const { scans, scanNumbers, open } = useContext(LinksContext);
  const scan = scans.find((item) => item.id === scanId);
  if (!scan) return <a className="chat-link" href={href}>{fallback}</a>;
  return (
    <a className="chat-chip" href={href} onClick={(event) => { if (open && plainClick(event)) { event.preventDefault(); open({ kind: "scan", id: scan.id }); } }}>
      <IconNavScans size={13} className="chat-chip-icon" />
      <span className="chat-chip-title">Scan #{scanNumbers.get(scan.id)}</span>
      <span className="chat-chip-meta">{scan.project}</span>
    </a>
  );
}

function PentestChip({ pentestId, href, fallback }: { pentestId: string; href: string; fallback: ReactNode }) {
  const { pentests, open } = useContext(LinksContext);
  const pentest = pentests.find((item) => item.id === pentestId);
  if (!pentest) return <a className="chat-link" href={href}>{fallback}</a>;
  return (
    <a className="chat-chip" href={href} onClick={(event) => { if (open && plainClick(event)) { event.preventDefault(); open({ kind: "pentest", id: pentest.id }); } }}>
      <Globe size={13} className="chat-chip-icon" />
      <span className="chat-chip-title">{pentest.name}</span>
      <span className="chat-chip-meta">Pentest</span>
    </a>
  );
}

function RunChip({ pentestId, runId, href, fallback }: { pentestId: string; runId: string; href: string; fallback: ReactNode }) {
  const { pentests, open } = useContext(LinksContext);
  const pentest = pentests.find((item) => item.id === pentestId);
  if (!pentest) return <a className="chat-link" href={href}>{fallback}</a>;
  return (
    <a className="chat-chip" href={href} onClick={(event) => { if (open && plainClick(event)) { event.preventDefault(); open({ kind: "run", pentestId, runId }); } }}>
      <Globe size={13} className="chat-chip-icon" />
      <span className="chat-chip-title">{fallback}</span>
      <span className="chat-chip-meta">{pentest.name} · run</span>
    </a>
  );
}

function Link({ href, children }: { href?: string; children?: ReactNode }) {
  if (!href) return <>{children}</>;
  if (href.startsWith("#/")) {
    const [path = ""] = href.slice(2).split("?");
    const [section, first, second, third] = path.split("/").map(decode);
    if (section === "findings" && first) return <FindingChip findingKey={first} href={href} fallback={children} />;
    if (section === "scans" && first && !second) return <ScanChip scanId={first} href={href} fallback={children} />;
    if (section === "pentests" && first && second === "runs" && third) return <RunChip pentestId={first} runId={third} href={href} fallback={children} />;
    if (section === "pentests" && first) return <PentestChip pentestId={first} href={href} fallback={children} />;
    return <a className="chat-link" href={href}>{children}</a>;
  }
  if (/^https?:\/\//i.test(href)) return <a className="chat-link" href={href} target="_blank" rel="noopener noreferrer">{children}</a>;
  // Anything else (javascript:, file:, relative paths) renders as text.
  return <>{children}</>;
}

const COMPONENTS: Components = {
  a: ({ href, children }) => <Link href={href}>{children}</Link>,
  h1: ({ children }) => <h3>{children}</h3>,
  h2: ({ children }) => <h3>{children}</h3>,
  h3: ({ children }) => <h4>{children}</h4>,
  h4: ({ children }) => <h4>{children}</h4>,
  img: ({ alt }) => <>{alt}</>,
  table: ({ children }) => <div className="chat-table"><table>{children}</table></div>,
  pre: ({ node }) => {
    const code = node?.children[0];
    if (code?.type !== "element") return null;
    const source = code.children.map((child) => (child.type === "text" ? child.value : "")).join("").replace(/\n$/, "");
    const classes = code.properties.className;
    const grammar = Array.isArray(classes) ? classes.find((name) => String(name).startsWith("language-")) : undefined;
    return <pre className="chat-code"><SourceCode language={grammar ? String(grammar).slice(9) : ""}>{source}</SourceCode></pre>;
  },
  code: ({ children }) => <code className="chat-inline-code">{children}</code>,
};

/** Memoized: the chat polls while answering, and old answers must not be re-parsed each second. */
export const ChatMarkdown = memo(function ChatMarkdown({ text, links }: { text: string; links: ChatLinks }) {
  const value = useMemo(() => ({
    ...links,
    scanNumbers: new Map([...links.scans].sort((a, b) => a.startedAt.localeCompare(b.startedAt) || a.id.localeCompare(b.id)).map((scan, index) => [scan.id, index + 1])),
  }), [links]);
  return (
    <LinksContext.Provider value={value}>
      <div className="chat-markdown">
        <Markdown remarkPlugins={[remarkGfm]} components={COMPONENTS}>{text}</Markdown>
      </div>
    </LinksContext.Provider>
  );
});
