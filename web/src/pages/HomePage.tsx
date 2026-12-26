import { Dialog as BaseDialog } from "@base-ui/react/dialog";
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode, type RefObject } from "react";
import type { FindingRecord, Report, SettingsResponse } from "../../../src/shared/contracts";
import type { Chat, ChatAction, ChatResponse, ChatSummary, ChatsResponse } from "../../../src/shared/chat";
import type { PentestFindingRecord, PentestsResponse } from "../../../src/shared/pentest";
import { providerLabel, type ProviderModel, type ProviderModelsResponse, type ProviderRef } from "../../../src/shared/providers";
import { errorMessage, request } from "../api";
import { navigate, routeHash } from "../App";
import { Select } from "../components/controls/Select";
import { ChatMarkdown, type ChatLinks } from "../components/ChatMarkdown";
import { ModelPicker, type ModelGroup } from "../components/ModelPicker";
import { EntitySheet, type SheetEntry } from "../components/EntitySheet";
import type { InboxFinding } from "../components/FindingsInbox";
import { ArrowUp, ArrowUpRight, ChevronRight, Clock, Compose, File, GitHub, Plug, Square, Trash, X } from "../components/nucleo-icons";
import { GroundMark, relative, Spinner } from "../components/ui";
import { ProviderIcon } from "../components/provider-icons";
import { projectOptions } from "../project-options";
import { currentQuery, useUrlState } from "../url-state";
import { ChatContent } from "../components/ChatContent";
import "./home.css";

const SUGGESTIONS = [
  "Summarize my security posture",
  "What are my critical findings right now?",
  "What should I fix first, and why?",
  "Check if I'm ready to run a pentest",
];
/** A new install has nothing scanned yet: offer to get started. */
const FIRST_SUGGESTIONS = [
  "What can you do?",
  "Find a project on this machine and scan it",
  "Set up a pentest of my local app",
  "Check if I'm ready to run a pentest",
];

/** The model picked per provider, remembered in this browser. */
const MODELS_KEY = "openhack-chat-models";
function readPicked(): Record<string, string> {
  try { const value = JSON.parse(localStorage.getItem(MODELS_KEY) ?? "{}"); return value && typeof value === "object" ? value as Record<string, string> : {}; }
  catch { return {}; }
}

/** Base providers in composer order; custom endpoints are appended at runtime. */
const BASE_ORDER: ProviderRef[] = ["claude-code", "codex", "anthropic", "openai", "morph", "silkcompute"];

/**
 * Home (company/app v2 Home): ask about locally scanned projects. Answers use
 * the providers already set up for scans (Claude Code, Codex, or an API key)
 * and read the chosen project's source with the scan harness's read-only tools.
 * Chats are saved locally; "#/chat/<id>" is the open chat.
 */
export function HomePage({ scans, findings, chatId, loading, refresh }: { scans: Report[]; findings: InboxFinding[]; chatId?: string; loading: boolean; refresh: () => Promise<void> }) {
  const [project, setProject] = useUrlState("project", "all");
  const [modelParam, setModel] = useUrlState("model", "");
  const [settings, setSettings] = useState<SettingsResponse["settings"]>();
  const [sessions, setSessions] = useState<ChatSummary[]>();
  const [chat, setChat] = useState<Chat>();
  const [input, setInput] = useState("");
  const [sending, setSending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const inputRef = useRef<HTMLTextAreaElement>(null);
  const [models, setModels] = useState<Partial<Record<ProviderRef, ProviderModel[]>>>({});
  const [picked, setPicked] = useState(readPicked);
  const [pentests, setPentests] = useState<ChatLinks["pentests"]>([]);
  const [sheet, setSheet] = useState<SheetEntry[]>([]);
  const [deciding, setDeciding] = useState<string>();

  const loadPentests = useCallback(() => {
    void request<PentestsResponse>("/pentests").then((result) => setPentests(result.pentests)).catch(() => {});
  }, []);
  useEffect(loadPentests, [loadPentests]);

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

  // Reopening a chat restores the project its last question was limited to, so a
  // follow-up never silently widens to every project.
  const restoredFor = useRef<string | undefined>(undefined);
  // Every time a chat is opened (again), restore its project once.
  useEffect(() => { restoredFor.current = undefined; }, [chatId]);
  useEffect(() => {
    if (!chat || chat.id !== chatId || restoredFor.current === chat.id) return;
    restoredFor.current = chat.id;
    const last = [...chat.messages].reverse().find((message) => message.role === "user" && message.root !== undefined);
    if (last) setProject(last.root ?? "all");
  }, [chat, chatId, setProject]);

  // Projects scanned at least once (or scanning now), and the providers that are ready.
  const projects = projectOptions(scans);
  const root = projects.some((option) => option.value === project) ? project : "all";
  const order: ProviderRef[] = [...BASE_ORDER, ...(settings?.customEndpoints ?? []).map((e) => `custom:${e.id}` as ProviderRef)];
  const ready = order.filter((ref) => settings?.providers.find((p) => p.id === ref)?.ready);
  // The remembered pick, else the saved default, else the first ready provider.
  const provider = (ready.includes(modelParam as ProviderRef) ? (modelParam as ProviderRef)
    : ready.includes(settings?.provider as ProviderRef) ? (settings!.provider as ProviderRef)
    : ready[0]) as ProviderRef | undefined;

  // Every ready provider's models, listed live (an API, or the signed-in CLI), for the picker.
  const readyKey = ready.join(",");
  useEffect(() => {
    const controller = new AbortController();
    for (const ref of ready) {
      if (models[ref]) continue;
      void request<ProviderModelsResponse>(`/providers/${ref}/models`, { signal: controller.signal })
        .then((result) => setModels((current) => ({ ...current, [ref]: result.models })))
        .catch(() => { if (!controller.signal.aborted) setModels((current) => ({ ...current, [ref]: [] })); });
    }
    return () => controller.abort();
    // models is read only to skip lists already loaded.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [readyKey]);
  // A provider's model: the one picked here, else its saved model, else the first it lists.
  const savedFor = (ref: ProviderRef) => settings?.models?.[ref] ?? (ref === settings?.provider ? settings?.model : undefined);
  const modelFor = (ref: ProviderRef) => {
    const listed = models[ref], pick = picked[ref];
    return pick && (!listed?.length || listed.some((item) => item.id === pick)) ? pick : savedFor(ref) ?? listed?.[0]?.id;
  };
  const model = provider ? modelFor(provider) : undefined;
  const groups: ModelGroup[] = ready.map((ref) => ({ ref, label: providerLabel(ref, settings?.customEndpoints), models: models[ref], current: modelFor(ref) }));
  function chooseModel(ref: ProviderRef, value: string) {
    setModel(ref);
    if (!value) return;
    const next = { ...picked, [ref]: value };
    setPicked(next);
    try { localStorage.setItem(MODELS_KEY, JSON.stringify(next)); } catch {}
  }

  const links: ChatLinks = useMemo(() => ({ findings, scans, pentests, open: (entry: SheetEntry) => setSheet([entry]) }), [findings, scans, pentests]);

  async function decide(action: ChatAction, decision: "run" | "cancel") {
    if (!chat || deciding) return;
    setDeciding(action.id);
    setError(null);
    try {
      const result = await request<ChatResponse>(`/chats/${encodeURIComponent(chat.id)}/actions/${encodeURIComponent(action.id)}`, { method: "POST", body: JSON.stringify({ decision }) });
      if (result.chat.id === chatId) setChat(result.chat);
      if (decision === "run") { loadPentests(); void refresh(); }
    } catch (failure) {
      setError(errorMessage(failure));
    } finally {
      setDeciding(undefined);
    }
  }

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
      const body = JSON.stringify({ message, provider, ...(model ? { model } : {}), root: root === "all" ? null : root });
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
      provider={provider}
      picker={provider ? <ModelPicker groups={groups} provider={provider} model={model} onChange={chooseModel} /> : undefined}
    />
  );
  const sideSheet = (
    <EntitySheet
      stack={sheet}
      findings={findings}
      scans={scans}
      onPush={(entry) => setSheet((current) => [...current, entry])}
      onBack={() => setSheet((current) => current.slice(0, -1))}
      onClose={() => setSheet([])}
      onSaved={refresh}
    />
  );
  const history = (
    <ChatHistory sessions={sessions} currentId={chatId} onOpen={refreshSessions} onDelete={(id) => void remove(id)} />
  );

  if (chatId) {
    return (
      <section className="page home-chat">
        <ChatContent key={chatId}>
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
          <Transcript chat={chat} links={links} deciding={deciding} onDecide={(action, decision) => void decide(action, decision)} />
        </ChatContent>
        <div className="home-chat-composer">
          {error && <p className="home-error" role="alert">{error}</p>}
          {composer("chat")}
        </div>
        {sideSheet}
      </section>
    );
  }


  return (
    <section className="page home-page">
      <div className="home-brand" aria-label="OpenHack">
        <GroundMark size={16} />
        <span>OpenHack</span>
      </div>
      <div className="home-center">
        <div className="home-heading">
          <h1>What should we secure today?</h1>
          <p>Ask about your projects, or tell OpenHack to scan code or pentest an app.</p>
        </div>
        {composer("home")}
        {error && <p className="home-error" role="alert">{error}</p>}
        {settings && !ready.length && (
          <p className="home-note">
            No provider is ready. <a href="#/settings">Connect one in Settings</a> to ask OpenHack.
          </p>
        )}
        <div className="home-history">
          <span>{!loading && "Suggestions"}</span>
          {history}
        </div>
        {!loading && (
          <div className="home-suggestions" aria-label="Suggested questions">
            {(scans.length ? SUGGESTIONS : FIRST_SUGGESTIONS).map((suggestion) => (
              <button key={suggestion} type="button" disabled={sending || !provider} onClick={() => void ask(suggestion)}>
                {suggestion}
              </button>
            ))}
          </div>
        )}
      </div>
    </section>
  );
}

function Transcript({ chat, links, deciding, onDecide }: { chat?: Chat; links: ChatLinks; deciding?: string; onDecide: (action: ChatAction, decision: "run" | "cancel") => void }) {
  const end = useRef<HTMLDivElement>(null);
  const count = chat?.messages.length ?? 0;
  const latest = chat?.messages.at(-1);
  useEffect(() => { end.current?.scrollIntoView({ block: "end" }); }, [count, latest?.state, latest?.content, latest?.actions?.length]);
  return (
    <div className="home-transcript" aria-live="polite">
      <div className="home-messages">
        {chat?.messages.map((message) =>
          message.role === "user" ? (
            <div key={message.id} className="home-user-message">{message.content}</div>
          ) : (
            <Answer key={message.id} message={message} links={links} deciding={deciding} onDecide={onDecide} />
          ),
        )}
        <div ref={end} />
      </div>
    </div>
  );
}

function Answer({ message, links, deciding, onDecide }: { message: Chat["messages"][number]; links: ChatLinks; deciding?: string; onDecide: (action: ChatAction, decision: "run" | "cancel") => void }) {
  const live = message.state === "pending";
  return (
    <div className="home-answer">
      <WorkLog
        steps={message.steps ?? []}
        live={live}
        startedAt={message.at}
        finishedAt={message.finishedAt}
      />
      {message.content && <ChatMarkdown text={message.content} links={links} />}
      {(message.actions ?? []).map((action) => (
        <ActionCard key={action.id} action={action} busy={deciding === action.id} blocked={live || (!!deciding && deciding !== action.id)} onDecide={onDecide} />
      ))}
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
        <div key={index} className="work-log-step" data-tone={step.startsWith("Couldn't") ? "error" : undefined}>
          {step.startsWith("Couldn't") ? <X size={13} /> : <File size={13} />}
          <span>{step}</span>
        </div>
      ))}
    </div>
  );
}


/** A risky action the assistant prepared: it runs only when the person clicks Run. */
function ActionCard({ action, busy, blocked, onDecide }: { action: ChatAction; busy: boolean; blocked: boolean; onDecide: (action: ChatAction, decision: "run" | "cancel") => void }) {
  const state = busy ? "running" : action.state;
  return (
    <div className="action-card" data-state={state}>
      <div className="action-card-head">
        <span className="action-card-title">{action.title}</span>
        {state === "done" && <span className="action-card-status">Ran</span>}
        {state === "cancelled" && <span className="action-card-status">Cancelled</span>}
        {state === "failed" && <span className="action-card-status action-card-failed">Failed</span>}
      </div>
      {action.detail.length > 0 && (
        <ul className="action-card-detail">
          {action.detail.map((line) => <li key={line}>{line}</li>)}
        </ul>
      )}
      {action.result && (state === "done" || state === "failed") && (
        <p className={state === "failed" ? "action-card-result action-card-failed" : "action-card-result"}>
          {action.result}
          {action.link && state === "done" && (
            <a className="action-card-link" href={action.link}>View<ArrowUpRight size={12} /></a>
          )}
        </p>
      )}
      {(state === "pending" || state === "running") && (
        <div className="action-card-actions">
          <button type="button" className="button primary" disabled={blocked || busy} aria-busy={busy || undefined} onClick={() => onDecide(action, "run")}>
            {busy && <Spinner size={12} />}
            Run
          </button>
          <button type="button" className="button" disabled={blocked || busy} onClick={() => onDecide(action, "cancel")}>Cancel</button>
        </div>
      )}
    </div>
  );
}

const LINE_HEIGHT = 20;
const MAX_HEIGHT = 200;

function Composer({
  inputRef, variant, value, onChange, onSubmit, onStop, busy, sending,
  projects, project, onProjectChange, provider, picker,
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
  provider?: ProviderRef;
  /** The provider and model dropdown; absent when no provider is ready. */
  picker?: ReactNode;
}) {
  useLayoutEffect(() => {
    const el = inputRef.current;
    if (!el) return;
    el.style.height = `${LINE_HEIGHT}px`;
    el.style.height = `${Math.min(el.scrollHeight, MAX_HEIGHT)}px`;
  }, [value, inputRef]);
  useEffect(() => {
    if (!window.matchMedia("(pointer: coarse)").matches) inputRef.current?.focus();
  }, [inputRef]);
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
          placeholder={variant === "home" ? "Ask OpenHack, or tell it what to do" : "Ask a follow-up"}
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
        <div className="composer-options" data-composer-pad="">
          <Select
            className="composer-pill"
            aria-label="Project"
            value={project}
            onValueChange={onProjectChange}
            options={[{ value: "all", label: "All projects", icon: <GitHub size={14} /> }, ...projects.map((option) => ({ ...option, icon: <GitHub size={14} /> }))]}
          />
          <span className="composer-spacer" data-composer-pad="" />
          {picker ?? (
            <a className="composer-pill composer-configure" href={routeHash("settings")}>
              <Plug size={14} />
              Configure provider
            </a>
          )}
        </div>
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
        <BaseDialog.Backdrop className="dialog-backdrop sheet-backdrop" />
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
