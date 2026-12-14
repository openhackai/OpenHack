import { Dialog as BaseDialog } from "@base-ui/react/dialog";
import { useCallback, useEffect, useLayoutEffect, useRef, useState, type ReactNode, type RefObject } from "react";
import type { Report, SettingsResponse } from "../../../src/shared/contracts";
import type { Chat, ChatResponse, ChatSummary, ChatsResponse } from "../../../src/shared/chat";
import { providerLabel, type ProviderRef } from "../../../src/shared/providers";
import { errorMessage, request } from "../api";
import { navigate, routeHash } from "../App";
import { Select } from "../components/controls/Select";
import { Markdown } from "../components/Markdown";
import { ArrowUp, ChevronRight, Clock, Compose, File, GitHub, Plug, Square, Trash, X } from "../components/nucleo-icons";
import { GroundMark, relative, Spinner } from "../components/ui";
import { ProviderIcon } from "../components/provider-icons";
import { projectOptions } from "../project-options";
import { currentQuery, useUrlState } from "../url-state";
import "./home.css";

const SUGGESTIONS = [
  "Summarize my security posture",
  "What are my critical findings right now?",
  "What should I fix first, and why?",
  "Which findings are still unvalidated?",
];

/** Base providers in composer order; custom endpoints are appended at runtime. */
const BASE_ORDER: ProviderRef[] = ["claude-code", "codex", "anthropic", "openai", "morph"];

/**
 * Home (company/app v2 Home): ask about locally scanned projects. Answers use
 * the providers already set up for scans (Claude Code, Codex, or an API key)
 * and read the chosen project's source with the scan harness's read-only tools.
 * Chats are saved locally; "#/chat/<id>" is the open chat.
 */
export function HomePage({ scans, chatId, loading }: { scans: Report[]; chatId?: string; loading: boolean }) {
  const [project, setProject] = useUrlState("project", "all");
  const [modelParam, setModel] = useUrlState("model", "");
  const [settings, setSettings] = useState<SettingsResponse["settings"]>();
  const [sessions, setSessions] = useState<ChatSummary[]>();
  const [chat, setChat] = useState<Chat>();
  const [input, setInput] = useState("");
  const [sending, setSending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const inputRef = useRef<HTMLTextAreaElement>(null);

  useEffect(() => {
    const controller = new AbortController();
    void request<SettingsResponse>("/settings", { signal: controller.signal })
      .then((result) => setSettings(result.settings))
      .catch((failure) => { if (!controller.signal.aborted) setError(errorMessage(failure)); });
    return () => controller.abort();
  }, []);

  const refreshSessions = useCallback(() => {
    void request<ChatsResponse>("/chats").then((result) => setSessions(result.chats)).catch(() => {});
  }, []);
  useEffect(refreshSessions, [refreshSessions]);

  // The open chat: load it, and poll while an answer is on its way.
  const pending = chat?.messages.some((message) => message.state === "pending") ?? false;
  useEffect(() => {
    if (!chatId) { setChat(undefined); return; }
    let active = true;
    let timer: ReturnType<typeof setTimeout>;
    const load = async () => {
      try {
        const result = await request<ChatResponse>(`/chats/${encodeURIComponent(chatId)}`);
        if (!active) return;
        setChat(result.chat);
        if (result.chat.messages.some((message) => message.state === "pending")) timer = setTimeout(load, 1000);
        else refreshSessions();
      } catch (failure) {
        if (!active) return;
        setError(errorMessage(failure));
        navigate("home");
      }
    };
    void load();
    return () => { active = false; clearTimeout(timer); };
    // Re-poll after sending (pending flips back on).
  }, [chatId, pending, refreshSessions]);

  // Projects scanned at least once (or scanning now), and the providers that are ready.
  const projects = projectOptions(scans);
  const root = projects.some((option) => option.value === project) ? project : "all";
  const order: ProviderRef[] = [...BASE_ORDER, ...(settings?.customEndpoints ?? []).map((e) => `custom:${e.id}` as ProviderRef)];
  const ready = order.filter((ref) => settings?.providers.find((p) => p.id === ref)?.ready);
  // The remembered pick, else the saved default, else the first ready provider.
  const provider = (ready.includes(modelParam as ProviderRef) ? (modelParam as ProviderRef)
    : ready.includes(settings?.provider as ProviderRef) ? (settings!.provider as ProviderRef)
    : ready[0]) as ProviderRef | undefined;

  // The open chat is still loading when the URL names a chat the loaded data
  // doesn't match yet. Sending during that gap would reach the previous chat.
  const loadingChat = !!chatId && chat?.id !== chatId;

  async function ask(text = input) {
    const message = text.trim();
    if (!message || sending || pending || loadingChat) return;
    if (!provider) { setError("Connect a provider in Settings to ask OpenHack."); return; }
    // Bind this send to the chat open right now; a switch mid-request must not
    // let the answer land in, or replace, a different conversation.
    const targetId = chat?.id ?? null;
    setSending(true);
    setError(null);
    try {
      const body = JSON.stringify({ message, provider, root: root === "all" ? null : root });
      const result = targetId
        ? await request<ChatResponse>(`/chats/${encodeURIComponent(targetId)}/messages`, { method: "POST", body })
        : await request<ChatResponse>("/chats", { method: "POST", body });
      setInput("");
      refreshSessions();
      if (!targetId) {
        // The new chat keeps the chosen project and model in its URL.
        setChat(result.chat);
        window.location.hash = `${routeHash("home", result.chat.id)}${currentQuery()}`.slice(1);
      } else if (result.chat.id === targetId && (!chatId || chatId === targetId)) {
        // Only apply the answer if we're still on the chat we sent to.
        setChat(result.chat);
      }
    } catch (failure) {
      setError(errorMessage(failure));
    } finally {
      setSending(false);
    }
  }

  async function stop() {
    if (!chat) return;
    try { setChat((await request<ChatResponse>(`/chats/${encodeURIComponent(chat.id)}/stop`, { method: "POST", body: "{}" })).chat); }
    catch (failure) { setError(errorMessage(failure)); }
  }

  async function remove(id: string) {
    setSessions((current) => current?.filter((session) => session.id !== id));
    try { await request(`/chats/${encodeURIComponent(id)}`, { method: "DELETE", body: "{}" }); }
    catch (failure) { setError(errorMessage(failure)); refreshSessions(); }
    if (id === chatId) navigate("home");
  }

  const composer = (variant: "home" | "chat") => (
    <Composer
      inputRef={inputRef}
      variant={variant}
      value={input}
      onChange={setInput}
      onSubmit={() => void ask()}
      onStop={() => void stop()}
      busy={pending}
      sending={sending || loadingChat}
      projects={projects}
      project={root}
      onProjectChange={setProject}
      providers={ready}
      provider={provider}
      onProviderChange={setModel}
      customEndpoints={settings?.customEndpoints}
    />
  );
  const history = (
    <ChatHistory sessions={sessions} currentId={chatId} onOpen={refreshSessions} onDelete={(id) => void remove(id)} />
  );

  if (chatId) {
    return (
      <section className="page home-chat">
        <header className="home-chat-header">
          <h1 className="truncate">{chat?.title ?? ""}</h1>
          <div className="actions">
            {history}
            <a className="button home-header-button" href={`${routeHash("home")}${currentQuery()}`}>
              <Compose size={14} />
              New chat
            </a>
          </div>
        </header>
        <Transcript chat={chat} />
        <div className="home-chat-composer">
          {error && <p className="home-error" role="alert">{error}</p>}
          {composer("chat")}
        </div>
      </section>
    );
  }

  if (!loading && !scans.length) return <Welcome history={history} />;

  return (
    <section className="page home-page">
      <div className="home-brand" aria-label="OpenHack">
        <GroundMark size={16} />
        <span>OpenHack</span>
      </div>
      <div className="home-history">{history}</div>
      <div className="home-center">
        {/* Nothing until scans load: a first run shows the welcome instead. */}
        {loading ? null : (
          <>
            <div className="home-heading">
              <h1>What should we secure today?</h1>
              <p>Ask about scans and findings across your local projects.</p>
            </div>
            {composer("home")}
            {error && <p className="home-error" role="alert">{error}</p>}
            {settings && !ready.length && (
              <p className="home-note">
                No provider is ready. <a href="#/settings">Connect one in Settings</a> to ask OpenHack.
              </p>
            )}
            <div className="home-suggestions" aria-label="Suggested questions">
              {SUGGESTIONS.map((suggestion) => (
                <button key={suggestion} type="button" disabled={sending || !provider} onClick={() => void ask(suggestion)}>
                  {suggestion}
                </button>
              ))}
            </div>
          </>
        )}
      </div>
    </section>
  );
}

/**
 * First run, before any scan: a welcome with the OpenHack mark assembling
 * itself, leading into provider, model and project setup on the dashboard.
 */
function Welcome({ history }: { history: ReactNode }) {
  const start = useRef<HTMLAnchorElement>(null);
  useEffect(() => { start.current?.focus({ preventScroll: true }); }, []);
  return (
    <section className="page home-page home-welcome-page">
      <div className="home-history">{history}</div>
      <div className="home-welcome">
        <div className="welcome-mark" aria-hidden="true">
          <svg viewBox="-14 -6.5 193 193" width={88} height={88} fill="currentColor">
            <rect className="welcome-stem" x="73.75" y="1" width="17.75" height="89.25" />
            <rect className="welcome-bar welcome-bar-1" x="1" y="90.25" width="163.25" height="17.75" />
            <rect className="welcome-bar welcome-bar-2" x="23.5" y="125.75" width="118.25" height="17.75" />
            <rect className="welcome-bar welcome-bar-3" x="46" y="161.5" width="73.25" height="17.75" />
          </svg>
        </div>
        <h1 className="welcome-rise" style={{ animationDelay: "900ms" }}>Welcome to OpenHack</h1>
        <p className="welcome-rise" style={{ animationDelay: "1020ms" }}>
          Scan your code and pentest your running apps for security issues, right on this machine.
          Connect an AI provider and run your first scan in minutes.
        </p>
        <a ref={start} className="button primary welcome-start welcome-rise" style={{ animationDelay: "1140ms" }} href={routeHash("dashboard")}>
          Get started
          <ChevronRight size={12} />
        </a>
      </div>
    </section>
  );
}

function Transcript({ chat }: { chat?: Chat }) {
  const end = useRef<HTMLDivElement>(null);
  const count = chat?.messages.length ?? 0;
  const latest = chat?.messages.at(-1);
  useEffect(() => { end.current?.scrollIntoView({ block: "end" }); }, [count, latest?.state, latest?.content]);
  return (
    <div className="home-transcript" aria-live="polite">
      <div className="home-messages">
        {chat?.messages.map((message) =>
          message.role === "user" ? (
            <div key={message.id} className="home-user-message">{message.content}</div>
          ) : (
            <Answer key={message.id} message={message} />
          ),
        )}
        <div ref={end} />
      </div>
    </div>
  );
}

function Answer({ message }: { message: Chat["messages"][number] }) {
  const live = message.state === "pending";
  return (
    <div className="home-answer">
      <WorkLog
        steps={message.steps ?? []}
        live={live}
        startedAt={message.at}
        finishedAt={message.finishedAt}
      />
      {message.content && <Markdown text={message.content} />}
      {message.state === "failed" && <p className="home-error">{message.error ?? "The provider could not answer."}</p>}
      {message.state === "stopped" && <p className="home-note">{message.error ?? "Stopped."}</p>}
    </div>
  );
}

function formatDuration(seconds: number): string {
  if (seconds < 60) return `${seconds}s`;
  const m = Math.floor(seconds / 60), s = seconds % 60;
  return s ? `${m}m ${s}s` : `${m}m`;
}

/** company/app Home work log: "Working for 12s · 3 steps", expandable to the steps. */
function WorkLog({ steps, live, startedAt, finishedAt }: { steps: string[]; live: boolean; startedAt: string; finishedAt?: string }) {
  const [open, setOpen] = useState(false);
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    if (!live) return;
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, [live]);
  if (!live && steps.length === 0) return null;
  const end = live ? now : finishedAt ? new Date(finishedAt).getTime() : NaN;
  const seconds = Math.max(0, Math.round((end - new Date(startedAt).getTime()) / 1000));
  const known = Number.isFinite(seconds);
  const label = live
    ? known && seconds > 0 ? `Working for ${formatDuration(seconds)}` : "Working"
    : known ? `Worked for ${formatDuration(seconds)}` : "Worked";
  return (
    <div className="work-log" role={live ? "status" : undefined} aria-live={live ? "polite" : undefined}>
      <button type="button" className="work-log-toggle" aria-expanded={open} disabled={!steps.length} onClick={() => setOpen(!open)}>
        {live ? <Spinner size={12} /> : <ChevronRight size={12} className="work-log-chevron" />}
        <span className="work-log-label">{label}</span>
        {steps.length > 0 && <span className="work-log-count">· {steps.length === 1 ? "1 step" : `${steps.length} steps`}</span>}
      </button>
      {open && steps.map((step, index) => (
        <div key={index} className="work-log-step">
          <File size={13} />
          <span>{step}</span>
        </div>
      ))}
    </div>
  );
}


const LINE_HEIGHT = 20;
const MAX_HEIGHT = 200;

function Composer({
  inputRef, variant, value, onChange, onSubmit, onStop, busy, sending,
  projects, project, onProjectChange, providers, provider, onProviderChange, customEndpoints,
}: {
  inputRef: RefObject<HTMLTextAreaElement | null>;
  variant: "home" | "chat";
  value: string;
  onChange: (value: string) => void;
  onSubmit: () => void;
  onStop: () => void;
  busy: boolean;
  sending: boolean;
  projects: { value: string; label: string }[];
  project: string;
  onProjectChange: (value: string) => void;
  providers: ProviderRef[];
  provider?: ProviderRef;
  onProviderChange: (value: string) => void;
  customEndpoints: SettingsResponse["settings"]["customEndpoints"];
}) {
  useLayoutEffect(() => {
    const el = inputRef.current;
    if (!el) return;
    el.style.height = `${LINE_HEIGHT}px`;
    el.style.height = `${Math.min(el.scrollHeight, MAX_HEIGHT)}px`;
  }, [value, inputRef]);
  useEffect(() => { inputRef.current?.focus(); }, [inputRef]);
  return (
    <form
      className={`composer composer-${variant}`}
      onSubmit={(event) => { event.preventDefault(); if (!busy && !sending) onSubmit(); }}
      onMouseDown={(event) => {
        if ((event.target as HTMLElement).dataset.composerPad !== undefined) {
          event.preventDefault();
          inputRef.current?.focus();
        }
      }}
    >
      <div className="composer-input" data-composer-pad="">
        <textarea
          ref={inputRef}
          rows={1}
          value={value}
          aria-label="Ask OpenHack"
          placeholder={variant === "home" ? "Ask OpenHack about your scans and findings" : "Ask a follow-up"}
          onChange={(event) => onChange(event.target.value)}
          onKeyDown={(event) => {
            if (event.key === "Escape" && busy) { event.preventDefault(); onStop(); return; }
            if (event.key === "Enter" && !event.shiftKey && !event.nativeEvent.isComposing) {
              event.preventDefault();
              if (!busy && !sending) onSubmit();
            }
          }}
          style={{ height: LINE_HEIGHT }}
        />
      </div>
      <div className="composer-bar" data-composer-pad="">
        <Select
          className="composer-pill"
          aria-label="Project"
          value={project}
          onValueChange={onProjectChange}
          options={[{ value: "all", label: "All projects", icon: <GitHub size={14} /> }, ...projects.map((option) => ({ ...option, icon: <GitHub size={14} /> }))]}
        />
        <span className="composer-spacer" data-composer-pad="" />
        {providers.length > 0 && provider ? (
          <Select
            className="composer-pill"
            aria-label="Model"
            value={provider}
            onValueChange={onProviderChange}
            options={providers.map((id) => ({ value: id, label: providerLabel(id, customEndpoints), icon: <ProviderIcon provider={id} size={14} /> }))}
          />
        ) : (
          <a className="composer-pill composer-configure" href={routeHash("settings")}>
            <Plug size={14} />
            Configure provider
          </a>
        )}
        {busy ? (
          <button type="button" className="composer-send" aria-label="Stop answering" title="Stop (Esc)" onClick={onStop}>
            <Square size={10} fill="currentColor" />
          </button>
        ) : (
          <button type="submit" className="composer-send" aria-label="Send" title="Send" disabled={sending || !value.trim() || !provider}>
            <ArrowUp size={14} />
          </button>
        )}
      </div>
    </form>
  );
}

/** Chat history sheet: chats grouped by day, newest first; open or delete. */
function ChatHistory({
  sessions, currentId, onOpen, onDelete,
}: {
  sessions?: ChatSummary[];
  currentId?: string;
  onOpen: () => void;
  onDelete: (id: string) => void;
}) {
  const [open, setOpen] = useState(false);
  const groups = groupByDay(sessions ?? []);
  return (
    <BaseDialog.Root open={open} onOpenChange={(next) => { setOpen(next); if (next) onOpen(); }}>
      <BaseDialog.Trigger className="button home-header-button">
        <Clock size={14} />
        History
      </BaseDialog.Trigger>
      <BaseDialog.Portal>
        <BaseDialog.Backdrop className="dialog-backdrop" />
        <BaseDialog.Popup className="sheet">
          <div className="sheet-header">
            <BaseDialog.Title className="sheet-title">Chat history</BaseDialog.Title>
            <BaseDialog.Close className="icon-button" aria-label="Close">
              <X size={16} />
            </BaseDialog.Close>
          </div>
          <BaseDialog.Description className="sr-only">Open a chat to continue it, or delete it.</BaseDialog.Description>
          <div className="sheet-body">
            {!sessions && <p className="sheet-empty">Loading chats</p>}
            {sessions && !groups.length && <p className="sheet-empty">Your chats will show up here.</p>}
            {groups.map((group) => (
              <div key={group.label} role="group" aria-label={group.label} className="history-group">
                <div className="history-label">{group.label}</div>
                {group.items.map((session) => (
                  <div key={session.id} className="history-row" data-active={session.id === currentId ? "true" : undefined}>
                    <a
                      href={`${routeHash("home", session.id)}${currentQuery()}`}
                      className="history-open"
                      aria-current={session.id === currentId ? "true" : undefined}
                      onClick={() => setOpen(false)}
                    >
                      <span className="truncate">{session.title}</span>
                      <small>
                        {relative(session.updatedAt)} · {session.messageCount} message{session.messageCount === 1 ? "" : "s"}
                        {session.pending ? " · answering" : ""}
                      </small>
                    </a>
                    <button type="button" className="icon-button history-delete" aria-label={`Delete chat: ${session.title}`} title="Delete chat" onClick={() => onDelete(session.id)}>
                      <Trash size={13} />
                    </button>
                  </div>
                ))}
              </div>
            ))}
          </div>
        </BaseDialog.Popup>
      </BaseDialog.Portal>
    </BaseDialog.Root>
  );
}

function groupByDay(sessions: ChatSummary[]) {
  const today = new Date();
  today.setHours(0, 0, 0, 0);
  const day = 86_400_000;
  const label = (value: string) => {
    const time = new Date(value).getTime();
    if (time >= today.getTime()) return "Today";
    if (time >= today.getTime() - day) return "Yesterday";
    if (time >= today.getTime() - 7 * day) return "Previous 7 days";
    if (time >= today.getTime() - 30 * day) return "Previous 30 days";
    return "Older";
  };
  const groups: { label: string; items: ChatSummary[] }[] = [];
  for (const session of sessions) {
    const name = label(session.updatedAt);
    const group = groups.find((item) => item.label === name);
    if (group) group.items.push(session);
    else groups.push({ label: name, items: [session] });
  }
  return groups;
}
