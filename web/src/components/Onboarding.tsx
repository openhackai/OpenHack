import { NoResults } from "./NoResults";
import { useEffect, useLayoutEffect, useRef, useState, type FormEvent, type HTMLAttributes, type ReactNode } from "react";
import { Button, Input } from "./controls";
import { ArrowLeft, ArrowRight, Check, ChevronRight, Copy, Folder, PlayFill, Plus, RefreshCw, Search } from "./nucleo-icons";
import { BrandMark, ProviderIcon, ProviderMark } from "./provider-icons";
import { ErrorBanner, GroundMark, Loading } from "./ui";
import {
  customEndpointSchema,
  customKeyName,
  customRef,
  customRefId,
  providerDefinitions,
  providerLabel,
  isCustomRef,
  type CustomEndpoint,
  type ProviderModel,
  type ProviderModelsResponse,
  type ProviderRef,
  type ProviderStatus,
} from "../../../src/shared/providers";
import type {
  DirectoryListing,
  DirectoryPickResponse,
  ScanResponse,
  SettingsResponse,
  SettingsView,
} from "../../../src/shared/contracts";
import { ApiError, errorMessage, request } from "../api";
import { useRequestGate } from "../use-request-gate";
import { PROVIDER_PRESETS, normalizeUrl } from "../provider-presets";
import "./onboarding.css";

const steps = ["Connect a provider", "Choose a model", "Choose a project", "Ready to scan"];
const stepDescriptions = [
  "Use a subscription you already have, or an API key.",
  "Scans run on this model. You can change it later.",
  "The folder with the code you want to review.",
  "Nothing runs until you start.",
];
const loginCommands = { codex: "codex login", "claude-code": "claude auth login", agy: "agy login" } as const;

/**
 * A list in the raised panel that scrolls inside a fixed height. The edges
 * fade only while there is more to scroll that way.
 */
function ScrollList({ as: Tag = "div", className = "", children, ...props }: HTMLAttributes<HTMLElement> & { as?: "div" | "ul" }) {
  const list = useRef<HTMLElement>(null);
  const edges = () => {
    const el = list.current;
    if (!el) return;
    el.dataset.fadeTop = String(el.scrollTop > 1);
    el.dataset.fadeBottom = String(el.scrollTop + el.clientHeight < el.scrollHeight - 1);
  };
  // Filtering changes the content without a scroll, so re-measure after every render.
  useLayoutEffect(edges);
  useEffect(() => {
    const observer = new ResizeObserver(edges);
    if (list.current) observer.observe(list.current);
    return () => observer.disconnect();
  }, []);
  return (
    <div className="setup-panel setup-scroll">
      <Tag ref={list as never} className={`setup-list ${className}`} onScroll={edges} {...props}>
        {children}
      </Tag>
    </div>
  );
}

/** The full-screen frame every setup screen shares; the app sidebar hides while it is shown. */
function SetupFrame({ brand = true, aside, children }: { brand?: boolean; aside?: ReactNode; children: ReactNode }) {
  return (
    <section className="setup" aria-label="Set up OpenHack">
      <header className="setup-header">
        {/* The welcome's own mark stands in for the brand; it fades in from the first step. */}
        {brand ? (
          <span className="setup-brand">
            <GroundMark size={17} />
            OpenHack
          </span>
        ) : <span />}
        {aside}
      </header>
      {children}
    </section>
  );
}

/** The welcome: the OpenHack mark assembles itself, then the copy rises in. */
function Welcome({ onStart }: { onStart: () => void }) {
  const start = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    start.current?.focus({ preventScroll: true });
  }, []);
  return (
    <SetupFrame brand={false}>
      <div className="setup-welcome">
        <div className="setup-mark" aria-hidden="true">
          <svg viewBox="-14 -6.5 193 193" width={52} height={52} fill="currentColor">
            <rect className="setup-mark-stem" x="73.75" y="1" width="17.75" height="89.25" />
            <rect className="setup-mark-bar setup-mark-bar-1" x="1" y="90.25" width="163.25" height="17.75" />
            <rect className="setup-mark-bar setup-mark-bar-2" x="23.5" y="125.75" width="118.25" height="17.75" />
            <rect className="setup-mark-bar setup-mark-bar-3" x="46" y="161.5" width="73.25" height="17.75" />
          </svg>
        </div>
        <h1 className="setup-rise" style={{ animationDelay: "900ms" }}>Welcome to OpenHack</h1>
        <p className="setup-rise" style={{ animationDelay: "1020ms" }}>
          Scan your code and pentest your running apps, right on this machine.
        </p>
        <Button ref={start} className="button primary setup-rise" style={{ animationDelay: "1140ms" }} onClick={onStart}>
          Get started
          <ChevronRight size={12} />
        </Button>
      </div>
    </SetupFrame>
  );
}

/**
 * A choice in the setup provider list. Subscriptions and first-party API keys
 * are built-in providers; the hosted OpenAI-compatible presets and "Other" are
 * saved as custom endpoints (Chat Completions, bearer key).
 */
type SetupOption =
  | { key: string; kind: "subscription"; provider: "codex" | "claude-code" | "agy"; label: string; hint: string }
  | { key: string; kind: "api"; provider: "openai" | "anthropic" | "morph" | "silkcompute"; label: string; hint: string }
  | { key: string; kind: "preset"; brand: string; label: string; hint: string; baseUrl: string }
  | { key: "custom"; kind: "custom"; label: string; hint: string };

const setupOptions: SetupOption[] = [
  { key: "codex", kind: "subscription", provider: "codex", label: "Codex subscription", hint: "Your ChatGPT plan, through the Codex CLI" },
  { key: "claude-code", kind: "subscription", provider: "claude-code", label: "Claude subscription", hint: "Your Claude plan, through Claude Code" },
  { key: "agy", kind: "subscription", provider: "agy", label: "Antigravity CLI subscription", hint: "Your Antigravity plan, through the agy CLI" },
  { key: "openai", kind: "api", provider: "openai", label: "OpenAI API key", hint: "Billed to your OpenAI API account" },
  { key: "anthropic", kind: "api", provider: "anthropic", label: "Anthropic API key", hint: "Billed to your Anthropic API account" },
  { key: "morph", kind: "api", provider: "morph", label: "Morph", hint: "API key" },
  { key: "silkcompute", kind: "api", provider: "silkcompute", label: "Silk Compute", hint: "API key" },
  // Hosted OpenAI-compatible presets, shared with Settings · Provider.
  ...PROVIDER_PRESETS.map((preset): SetupOption => ({ key: preset.key, kind: "preset", brand: preset.brand, label: preset.label, hint: "API key", baseUrl: preset.baseUrl })),
  { key: "custom", kind: "custom", label: "Other OpenAI-compatible endpoint", hint: "A gateway, or a model server on this machine" },
];

/** Typed in place of a listed model. */
const OTHER_MODEL = "\u0000other";


function endpointName(baseUrl: string): string {
  try {
    return new URL(baseUrl).hostname.slice(0, 60) || "Custom endpoint";
  } catch {
    return "Custom endpoint";
  }
}

/** The saved custom endpoint behind a preset or "Other", if there is one. */
function endpointFor(option: SetupOption, settings: SettingsView | undefined): CustomEndpoint | undefined {
  const endpoints = settings?.customEndpoints ?? [];
  if (option.kind === "preset") return endpoints.find((e) => normalizeUrl(e.baseUrl) === normalizeUrl(option.baseUrl));
  if (option.kind !== "custom") return undefined;
  const presetUrls = new Set(setupOptions.flatMap((o) => (o.kind === "preset" ? [normalizeUrl(o.baseUrl)] : [])));
  const others = endpoints.filter((e) => !presetUrls.has(normalizeUrl(e.baseUrl)));
  const current = settings && isCustomRef(settings.provider) ? others.find((e) => e.id === customRefId(settings.provider)) : undefined;
  return current ?? others[0];
}

/** The provider ref an option runs as, once connected. */
function refFor(option: SetupOption, settings: SettingsView | undefined): ProviderRef | undefined {
  if (option.kind === "subscription" || option.kind === "api") return option.provider;
  const endpoint = endpointFor(option, settings);
  return endpoint ? customRef(endpoint.id) : undefined;
}

function OptionIcon({ option, size = 22 }: { option: SetupOption; size?: number }): ReactNode {
  if (option.kind === "preset") return <BrandMark brand={option.brand} size={size} aria-hidden="true" />;
  if (option.kind === "custom") return <ProviderIcon provider="custom:new" size={size} aria-hidden="true" />;
  return <ProviderIcon provider={option.provider} size={size} aria-hidden="true" />;
}

/** First-scan setup lives in the dashboard, with no modal or browser-local completion flag. */
export function Onboarding({
  preview = false,
  onStarted,
  onSkip,
  onEndpointsChange,
}: {
  /** `?onboarding` replays setup without touching the saved progress. */
  preview?: boolean;
  onStarted: (scan: ScanResponse["scan"]) => void;
  /** Leaves setup once a provider and model are saved, without starting a scan. */
  onSkip: () => void;
  onEndpointsChange?: (endpoints: readonly NonNullable<SettingsView["customEndpoints"]>[number][]) => void;
}) {
  const action = useRequestGate();
  const heading = useRef<HTMLHeadingElement>(null);
  const form = useRef<HTMLFormElement>(null);
  /** -1 is the welcome; 0–3 are the numbered steps. */
  const [step, setStep] = useState(-1);
  /** False until the saved progress is read, so a reload never flashes the welcome. */
  const [restored, setRestored] = useState(false);
  const progress = useRef<NonNullable<SettingsView["onboarding"]>>({});
  const [settings, setSettings] = useState<SettingsView>();
  /** The provider list option being connected; undefined shows the list. */
  const [selected, setSelected] = useState<SetupOption>();
  /** The provider ref connected in step 1 and used from then on. */
  const [provider, setProvider] = useState<ProviderRef>();
  const [key, setKey] = useState("");
  const [query, setQuery] = useState("");
  /** The provider row the arrow keys have reached; Enter opens it. */
  const [active, setActive] = useState(0);
  const [baseUrl, setBaseUrl] = useState("");
  const [models, setModels] = useState<ProviderModel[]>();
  const [modelsError, setModelsError] = useState(false);
  const [modelChoice, setModelChoice] = useState("");
  const [modelId, setModelId] = useState("");
  const [modelQuery, setModelQuery] = useState("");
  const selectedModelRow = useRef<HTMLButtonElement>(null);
  /** The last model picked from the list, restored when the custom ID is cleared. */
  const listedChoice = useRef("");
  if (modelChoice && modelChoice !== OTHER_MODEL) listedChoice.current = modelChoice;
  const [path, setPath] = useState("");
  const [listing, setListing] = useState<DirectoryListing>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);

  const selectedRef = selected ? refFor(selected, settings) : undefined;
  const terms = query.trim().toLowerCase().split(/\s+/).filter(Boolean);
  const matches = setupOptions.filter((option) => {
    const text = `${option.label} ${option.hint} ${option.kind === "subscription" ? "subscription cli login" : "api key"}`.toLowerCase();
    return terms.every((term) => text.includes(term));
  });
  // With no match, offer the generic endpoint, which reaches any OpenAI-compatible provider.
  const visibleOptions = matches.length ? matches : setupOptions.filter((option) => option.kind === "custom");
  const statusOf = (ref: ProviderRef | undefined) => (ref ? settings?.providers.find((item) => item.id === ref) : undefined);
  const status = statusOf(selectedRef);
  const connected = setupOptions.filter((option) => statusOf(refFor(option, settings))?.ready);
  const defaultReady = !!statusOf(settings?.provider)?.ready;
  // Continuing from the list uses the default provider when it is connected,
  // otherwise the first connected one, so any connection lets setup proceed.
  const continueRef = defaultReady ? settings?.provider : connected.length ? refFor(connected[0]!, settings) : undefined;

  useEffect(() => {
    const controller = new AbortController();
    void request<SettingsResponse>("/settings", { signal: controller.signal })
      .then((result) => {
        if (controller.signal.aborted) return;
        setSettings(result.settings);
        // Pick up where a reload left off; each step still needs what came before it.
        const saved = preview ? {} : result.settings.onboarding ?? {};
        progress.current = saved;
        const ready = (ref?: ProviderRef) => !!ref && !!result.settings.providers.find((item) => item.id === ref)?.ready;
        let resume = saved.step ?? -1;
        if (resume >= 1 && !ready(saved.provider)) resume = 0;
        if (resume >= 3 && !saved.path) resume = 2;
        if (resume >= 1) setProvider(saved.provider);
        if (saved.path) setPath(saved.path);
        setStep(resume);
        setRestored(true);
      })
      .catch((failure) => {
        if (controller.signal.aborted) return;
        setError(errorMessage(failure));
        setRestored(true);
      });
    return () => controller.abort();
  }, [preview]);

  /** Saves setup progress with the workspace (not in preview), so a reload resumes here. */
  async function remember(next: NonNullable<SettingsView["onboarding"]>) {
    progress.current = { ...progress.current, ...next };
    if (preview) return;
    try {
      const result = await request<SettingsResponse>("/settings", {
        method: "PATCH",
        body: JSON.stringify({ onboarding: progress.current }),
      });
      setSettings(result.settings);
    } catch {
      // Progress is a convenience; a failed save only means a reload starts earlier.
    }
  }

  // The connected provider's live model list, for the model step.
  useEffect(() => {
    if (step !== 1 || !provider) return;
    const controller = new AbortController();
    setModels(undefined);
    setModelsError(false);
    const saved = settings?.models?.[provider] ?? (settings?.provider === provider ? settings.model : undefined);
    void request<ProviderModelsResponse>(`/providers/${provider}/models`, { signal: controller.signal })
      .then((result) => {
        if (controller.signal.aborted) return;
        setModels(result.models);
        const fallback = isCustomRef(provider) ? undefined : providerDefinitions[provider].defaultModel;
        const listed = (id: string | undefined) => !!id && result.models.some((model) => model.id === id);
        // Preselect a listed model; the custom ID field only ever holds what the user types.
        setModelId("");
        setModelChoice(listed(saved) ? saved! : listed(fallback) ? fallback! : result.models[0]?.id ?? OTHER_MODEL);
      })
      .catch(() => {
        if (controller.signal.aborted) return;
        setModels([]);
        setModelsError(true);
        setModelChoice(OTHER_MODEL);
        setModelId("");
      });
    return () => controller.abort();
    // Re-list only when the step or provider changes, not on every settings save.
  }, [step, provider]);

  useEffect(() => {
    if (models?.length) selectedModelRow.current?.scrollIntoView({ block: "nearest" });
  }, [models]);

  /** Moves through a list with the arrow keys, stopping at the ends; returns the new index. */
  function arrowIndex(from: number, key: string, length: number) {
    if (!length) return -1;
    if (key === "Home") return 0;
    if (key === "End") return length - 1;
    return Math.min(length - 1, Math.max(0, from + (key === "ArrowDown" ? 1 : -1)));
  }
  const NAV_KEYS = ["ArrowDown", "ArrowUp", "Home", "End"];
  function reveal(id: string) {
    requestAnimationFrame(() => document.getElementById(id)?.scrollIntoView({ block: "nearest" }));
  }
  function moveModel(key: string, focus = false) {
    const from = visibleModels.findIndex((model) => model.id === modelChoice);
    const next = arrowIndex(from < 0 ? (key === "ArrowUp" ? 0 : -1) : from, key, visibleModels.length);
    const model = visibleModels[next];
    if (!model) return;
    setModelChoice(model.id);
    setModelId("");
    const id = `setup-model-${next}`;
    reveal(id);
    if (focus) requestAnimationFrame(() => document.getElementById(id)?.focus());
  }

  function go(next: number, extra: NonNullable<SettingsView["onboarding"]> = {}) {
    void remember({ ...extra, step: next });
    setStep(next);
    setError(null);
    requestAnimationFrame(() => heading.current?.focus());
  }
  function choose(option: SetupOption | undefined) {
    setSelected(option);
    setCopied(false);
    if (option) setQuery("");
    setKey("");
    setError(null);
    if (option?.kind === "custom") setBaseUrl(endpointFor(option, settings)?.baseUrl ?? "");
  }
  async function perform(work: (signal: AbortSignal) => Promise<void>) {
    const signal = action.begin();
    if (!signal) return;
    setBusy(true);
    setError(null);
    try {
      await work(signal);
    } catch (failure) {
      if (action.owns(signal)) setError(errorMessage(failure));
    } finally {
      if (action.owns(signal)) setBusy(false);
      action.finish(signal);
    }
  }
  async function browseFallback(nextPath?: string) {
    await perform(async (signal) => {
      const result = await request<DirectoryListing>("/directories/list", {
        method: "POST",
        signal,
        body: JSON.stringify({ ...(nextPath ? { path: nextPath } : {}) }),
      });
      if (action.owns(signal)) {
        setListing(result);
        setPath(result.path);
      }
    });
  }
  async function browse() {
    await perform(async (signal) => {
      try {
        const result = await request<DirectoryPickResponse>("/directories/pick", {
          method: "POST",
          signal,
          body: "{}",
          timeoutMs: 11 * 60_000,
        });
        if (action.owns(signal) && result.path) {
          setPath(result.path);
          setListing(undefined);
        }
      } catch (failure) {
        if (!action.owns(signal)) return;
        if (!(failure instanceof ApiError) || ![404, 501].includes(failure.status))
          throw failure;
        const result = await request<DirectoryListing>("/directories/list", {
          method: "POST",
          signal,
          body: JSON.stringify({ ...(path.trim() ? { path: path.trim() } : {}) }),
        });
        if (action.owns(signal)) {
          setListing(result);
          setPath(result.path);
        }
      }
    });
  }
  async function refreshProviders() {
    await perform(async (signal) => {
      const result = await request<{ providers: ProviderStatus[] }>(
        "/providers/refresh",
        { method: "POST", signal, body: "{}" },
      );
      if (!action.owns(signal)) return;
      setSettings((current) => current && { ...current, providers: result.providers });
      // Signed in now: move on, as connecting a key does.
      if (selectedRef && result.providers.find((item) => item.id === selectedRef)?.ready)
        requestAnimationFrame(() => form.current?.requestSubmit());
    });
  }

  /** Save what the selected option needs (endpoint, key) and return its provider ref. */
  async function connect(option: SetupOption, current: SettingsView, signal: AbortSignal): Promise<{ ref: ProviderRef; settings: SettingsView } | undefined> {
    const trimmedKey = key.trim();
    if (trimmedKey.length > 8192 || /\s/.test(trimmedKey))
      throw new Error("Enter an API key without whitespace, up to 8,192 characters.");
    if (option.kind === "subscription") return { ref: option.provider, settings: current };
    if (option.kind === "api") {
      if (!trimmedKey) return { ref: option.provider, settings: current };
      const saved = await request<SettingsResponse>(`/providers/${option.provider}/credentials`, {
        method: "POST",
        signal,
        body: JSON.stringify({ key: trimmedKey }),
      });
      return action.owns(signal) ? { ref: option.provider, settings: saved.settings } : undefined;
    }
    const existing = endpointFor(option, current);
    const hasKey = !!statusOf(existing && customRef(existing.id))?.savedKeyConfigured;
    if (option.kind === "preset" && !trimmedKey && !hasKey) throw new Error(`Enter your ${option.label} API key.`);
    const id = existing?.id ?? crypto.randomUUID();
    const url = option.kind === "preset" ? option.baseUrl : baseUrl.trim();
    // "Other" with no key is an open endpoint, such as a model server on this machine.
    const auth: CustomEndpoint["auth"] = trimmedKey
      ? existing?.auth === "header" ? "header" : "bearer"
      : hasKey ? existing?.auth ?? "bearer" : "none";
    const parsed = customEndpointSchema.safeParse({
      id,
      name: existing?.name ?? (option.kind === "preset" ? option.label : endpointName(url)),
      baseUrl: url,
      // Setup always uses Chat Completions; Settings can switch an endpoint to Responses.
      api: existing?.api ?? "chat_completions",
      auth,
      header: auth === "header" ? existing?.header ?? "" : "",
    });
    if (!parsed.success)
      throw new Error(
        parsed.error.issues[0]?.path[0] === "baseUrl"
          ? "Enter the endpoint's base URL, starting with http:// or https://."
          : parsed.error.issues[0]?.message ?? "Check the endpoint settings.",
      );
    let next = current;
    const unchanged = existing && JSON.stringify(existing) === JSON.stringify(parsed.data);
    if (!unchanged) {
      const endpoints = current.customEndpoints ?? [];
      const saved = await request<SettingsResponse>("/settings", {
        method: "PATCH",
        signal,
        body: JSON.stringify({
          customEndpoints: existing ? endpoints.map((e) => (e.id === id ? parsed.data : e)) : [...endpoints, parsed.data],
        }),
      });
      if (!action.owns(signal)) return undefined;
      next = saved.settings;
    }
    if (trimmedKey) {
      const saved = await request<SettingsResponse>(`/providers/${customKeyName(id)}/credentials`, {
        method: "POST",
        signal,
        body: JSON.stringify({ key: trimmedKey }),
      });
      if (!action.owns(signal)) return undefined;
      next = saved.settings;
    }
    return { ref: customRef(id), settings: next };
  }

  async function copyLogin(command: string) {
    try {
      await navigator.clipboard.writeText(command);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1500);
    } catch {
      setCopied(false);
    }
  }
  function back() {
    // Back to the first step lands on the provider list, not the provider last opened.
    if (step === 1) choose(undefined);
    if (step > 0) return go(step - 1);
    if (selected) return choose(undefined);
    go(-1);
  }

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (!settings) return;
    await perform(async (signal) => {
      if (step === 0) {
        if (!selected) {
          // From the list, continue with a connected provider (the default if it is).
          if (!continueRef) throw new Error("Choose a provider.");
          if (provider !== continueRef) {
            setModelChoice("");
            setModelId("");
          }
          setProvider(continueRef);
          return go(1, { provider: continueRef });
        }
        const result = await connect(selected, settings, signal);
        if (!result || !action.owns(signal)) return;
        setSettings(result.settings);
        if (selected.kind === "custom") onEndpointsChange?.(result.settings.customEndpoints ?? []);
        setKey("");
        if (!result.settings.providers.find((item) => item.id === result.ref)?.ready)
          throw new Error(
            selected.kind === "subscription"
              ? "Sign in from your terminal, then refresh the login status."
              : "Connect this provider before continuing.",
          );
        if (provider !== result.ref) {
          setModelChoice("");
          setModelId("");
        }
        setProvider(result.ref);
        go(1, { provider: result.ref });
      } else if (step === 1) {
        if (!provider) return go(0);
        const model = modelChoice === OTHER_MODEL ? modelId.trim() : modelChoice;
        if (!model) throw new Error("Choose a model or enter a model ID.");
        if (model.length > 200) throw new Error("Enter a model ID up to 200 characters.");
        const saved = await request<SettingsResponse>("/settings", {
          method: "PATCH",
          signal,
          body: JSON.stringify({ provider, model }),
        });
        if (action.owns(signal)) {
          setSettings(saved.settings);
          go(2);
        }
      } else if (step === 2) {
        if (!path.trim()) throw new Error("Enter or choose a project folder.");
        const result = await request<DirectoryListing>("/directories/list", {
          method: "POST",
          signal,
          body: JSON.stringify({ path: path.trim() }),
        });
        if (action.owns(signal)) {
          setPath(result.path);
          go(3, { path: result.path });
        }
      } else {
        const result = await request<ScanResponse>("/scans", {
          method: "POST",
          signal,
          body: JSON.stringify({
            path,
            provider: settings.provider,
            model: settings.model,
            workers: settings.workers,
            steps: settings.steps,
            reasoning: settings.reasoning,
            context: settings.context,
          }),
        });
        if (!action.owns(signal)) return;
        await remember({ done: true });
        onStarted(result.scan);
      }
    });
  }

  const canContinue = (() => {
    if (busy || !settings) return false;
    if (step === 0) {
      if (!selected) return !!continueRef;
      if (status?.ready) return true;
      if (selected.kind === "subscription") return false;
      if (selected.kind === "custom") return !!baseUrl.trim();
      return !!key.trim();
    }
    if (step === 1) return !!provider && models !== undefined && !!(modelChoice === OTHER_MODEL ? modelId.trim() : modelChoice);
    if (step === 2) return !!path.trim();
    return true;
  })();

  const modelTerms = modelQuery.trim().toLowerCase().split(/\s+/).filter(Boolean);
  const visibleModels = (models ?? []).filter((model) => {
    const text = `${model.label} ${model.id}`.toLowerCase();
    return modelTerms.every((term) => text.includes(term));
  });
  function chooseModelId(id: string) {
    setModelChoice(OTHER_MODEL);
    setModelId(id);
    requestAnimationFrame(() => document.getElementById("setup-model-id")?.focus());
  }

  const footerNote =
    step === 0
      ? connected.length
        ? `${connected.length} connected${continueRef && settings ? ` · Continue uses ${providerLabel(continueRef, settings.customEndpoints)}` : ""}`
        : "You can change this later in Settings."
      : step === 1
        ? provider && settings ? `Using ${providerLabel(provider, settings.customEndpoints)}` : ""
        : step === 2
          ? "Read-only."
          : "Usage counts against your provider’s plan or billing.";
  const statusLabel = status?.ready ? "Connected" : selected?.kind === "subscription" ? "Not signed in" : "Not connected";

  if (!restored) return <SetupFrame brand={false}>{null}</SetupFrame>;
  if (step === -1) return <Welcome onStart={() => go(0)} />;

  return (
    <SetupFrame aside={
      <div className="setup-aside">
        <ol className="setup-dots" aria-label={`Step ${step + 1} of ${steps.length}`}>
          {steps.map((label, index) => (
            <li key={label} data-state={index === step ? "current" : index < step ? "done" : "todo"} aria-current={index === step ? "step" : undefined} />
          ))}
        </ol>
      </div>
    }>
      <form ref={form} className="setup-body" onSubmit={submit} noValidate aria-busy={busy}>
        <div className="setup-heading">
          <h1 ref={heading} tabIndex={-1}>{steps[step]}</h1>
          <p>{stepDescriptions[step]}</p>
        </div>
        {!settings && !error ? (
          <Loading />
        ) : (
          settings && (
            <>
              {step === 0 && !selected && (
                <div className="setup-picker">
                  <label className="setup-search">
                    <Search size={14} aria-hidden="true" />
                    <Input
                      aria-label="Search providers"
                      value={query}
                      onChange={(event) => {
                        setQuery(event.target.value);
                        setActive(0);
                      }}
                      onKeyDown={(event) => {
                        // Arrows move through the list; Enter opens the highlighted provider.
                        if (NAV_KEYS.includes(event.key)) {
                          event.preventDefault();
                          const next = arrowIndex(active, event.key, visibleOptions.length);
                          setActive(next);
                          reveal(`setup-option-${next}`);
                          return;
                        }
                        if (event.key !== "Enter") return;
                        event.preventDefault();
                        const option = visibleOptions[active] ?? visibleOptions[0];
                        if (option) choose(option);
                      }}
                      role="combobox"
                      aria-expanded="true"
                      aria-controls="setup-providers"
                      aria-activedescendant={visibleOptions[active] ? `setup-option-${active}` : undefined}
                      placeholder="Search providers"
                      autoComplete="off"
                      spellCheck={false}
                      autoFocus
                      disabled={busy}
                    />
                  </label>
                  {!matches.length && (
                    <p className="setup-empty" role="status">
                      <NoResults>No provider matches “{query.trim()}”. Any OpenAI-compatible API works as a custom endpoint.</NoResults>
                    </p>
                  )}
                  <ScrollList
                    as="ul"
                    id="setup-providers"
                    aria-label="AI providers"
                    onKeyDown={(event) => {
                      // With a row focused, the arrows move focus between rows.
                      if (!NAV_KEYS.includes(event.key)) return;
                      event.preventDefault();
                      const next = arrowIndex(active, event.key, visibleOptions.length);
                      setActive(next);
                      document.getElementById(`setup-option-${next}`)?.focus();
                    }}
                  >
                    {visibleOptions.map((option, index) => {
                      const ref = refFor(option, settings);
                      const ready = !!statusOf(ref)?.ready;
                      return (
                        <li key={option.key}>
                          <Button
                            id={`setup-option-${index}`}
                            className="setup-row"
                            data-active={index === active}
                            disabled={busy}
                            onClick={() => choose(option)}
                            onFocus={() => setActive(index)}
                            onMouseMove={() => index !== active && setActive(index)}
                          >
                            <span className="setup-tile"><OptionIcon option={option} size={18} /></span>
                            <span className="setup-row-text">
                              <span className="setup-row-name">
                                {option.label}
                                {ready && ref === settings.provider && <span className="setup-pill">Default</span>}
                              </span>
                              <small>{option.hint}</small>
                            </span>
                            {ready && (
                              <span className="setup-connected">
                                <Check size={12} />
                                Connected
                              </span>
                            )}
                            <ChevronRight size={12} className="setup-row-chevron" />
                          </Button>
                        </li>
                      );
                    })}
                  </ScrollList>
                </div>
              )}
              {step === 0 && selected && (
                <div className="setup-picker">
                  <Button className="text-button setup-back" disabled={busy} onClick={() => choose(undefined)}>
                    <ArrowLeft size={12} />
                    All providers
                  </Button>
                  <div className="setup-panel setup-detail">
                    <div className="setup-detail-head">
                      <span className="setup-tile"><OptionIcon option={selected} size={18} /></span>
                      <span className="setup-row-text">
                        <span className="setup-row-name">{selected.label}</span>
                        <small>{selected.hint}</small>
                      </span>
                      <span className={status?.ready ? "setup-connected" : "setup-status"} role="status">
                        {status?.ready && <Check size={12} />}
                        {statusLabel}
                      </span>
                    </div>
                    {selected.kind === "subscription" ? (
                      <div className="setup-field">
                        {!status?.ready && <>
                        <span className="setup-label">Sign in from your terminal</span>
                        <div className="setup-inline">
                          <div className="setup-command">
                            <span>{loginCommands[selected.provider]}</span>
                            <Button
                              className="icon-button"
                              aria-label="Copy command"
                              onClick={() => void copyLogin(loginCommands[selected.provider])}
                            >
                              {copied ? <Check size={13} /> : <Copy size={13} />}
                            </Button>
                          </div>
                          <Button className="button" disabled={busy} onClick={() => void refreshProviders()}>
                            <RefreshCw size={12} className={busy ? "spin" : undefined} />
                            {busy ? "Checking…" : "Check again"}
                          </Button>
                        </div>
                        </>}
                        <small>
                          {status?.ready
                            ? `Signed in. ${selected.provider === "codex" ? "ChatGPT plan limits or API billing apply." : selected.provider === "agy" ? "Your Antigravity plan’s usage limits apply." : "Your plan’s usage limits apply."}`
                            : status?.detail ?? `Needs the ${selected.provider === "codex" ? "Codex" : selected.provider === "agy" ? "Antigravity CLI (agy)" : "Claude Code"} installed.`}
                        </small>
                      </div>
                    ) : (
                      <>
                        {selected.kind === "custom" && (
                          <label className="setup-field" htmlFor="setup-base-url">
                            <span className="setup-label">Base URL</span>
                            <Input
                              id="setup-base-url"
                              autoFocus
                              value={baseUrl}
                              disabled={busy}
                              onChange={(event) => setBaseUrl(event.target.value)}
                              placeholder="http://localhost:11434/v1"
                              spellCheck={false}
                              inputMode="url"
                              maxLength={2048}
                            />
                            <small>The URL before /chat/completions, usually ending in /v1.</small>
                          </label>
                        )}
                        <div className="setup-field">
                          <label className="setup-label" htmlFor="setup-api-key">
                            {status?.ready ? "Replace API key" : "API key"}
                          </label>
                          <div className="setup-inline">
                            <Input
                              id="setup-api-key"
                              autoFocus={selected.kind !== "custom"}
                              type="password"
                              // An API key, not a login: keep password managers from offering to fill or save it.
                              data-1p-ignore
                              data-lpignore="true"
                              data-bwignore
                              data-form-type="other"
                              value={key}
                              disabled={busy}
                              onChange={(event) => setKey(event.target.value)}
                              placeholder={
                                status?.ready
                                  ? "Leave blank to keep your connected key"
                                  : selected.kind === "custom"
                                    ? "Leave blank if the endpoint needs no key"
                                    : `Paste your ${selected.label.replace(/ API key$/, "")} API key`
                              }
                              autoComplete="new-password"
                              spellCheck={false}
                              maxLength={8192}
                            />
                            {/* Connecting moves straight on to the model step. */}
                            <Button className="button primary" type="submit" disabled={busy || !(key.trim() || (selected.kind === "custom" && baseUrl.trim()))}>
                              {busy ? "Connecting…" : "Connect"}
                            </Button>
                          </div>
                          <small>Stored only on this machine.</small>
                        </div>
                      </>
                    )}
                  </div>
                </div>
              )}
              {step === 1 && (
                <div className="setup-picker">
                  {models === undefined ? (
                    <Loading />
                  ) : (
                    <>
                      {models.length > 0 && (
                        <>
                          <label className="setup-search">
                            <Search size={14} aria-hidden="true" />
                            <Input
                              aria-label="Search models"
                              value={modelQuery}
                              onChange={(event) => setModelQuery(event.target.value)}
                              onKeyDown={(event) => {
                                // Arrows move the choice; Enter continues with it, or picks the first match.
                                if (NAV_KEYS.includes(event.key)) {
                                  event.preventDefault();
                                  moveModel(event.key);
                                  return;
                                }
                                if (event.key !== "Enter") return;
                                if (visibleModels.some((model) => model.id === modelChoice)) return;
                                event.preventDefault();
                                if (visibleModels[0]) setModelChoice(visibleModels[0].id);
                                else if (modelQuery.trim()) chooseModelId(modelQuery.trim());
                              }}
                              placeholder={`Search ${models.length} models`}
                              autoComplete="off"
                              spellCheck={false}
                              autoFocus
                              disabled={busy}
                            />
                          </label>
                          <ScrollList
                            role="radiogroup"
                            aria-label="Models"
                            onKeyDown={(event) => {
                              if (!NAV_KEYS.includes(event.key)) return;
                              event.preventDefault();
                              moveModel(event.key, true);
                            }}
                          >
                            {visibleModels.map((model, index) => {
                              const checked = modelChoice === model.id;
                              return (
                                <Button
                                  key={model.id}
                                  id={`setup-model-${index}`}
                                  ref={checked ? selectedModelRow : undefined}
                                  className="setup-model"
                                  role="radio"
                                  aria-checked={checked}
                                  disabled={busy}
                                  onClick={() => {
                                    setModelChoice(model.id);
                                    setModelId("");
                                  }}
                                >
                                  <span className="setup-model-name">{model.label || model.id}</span>
                                  <span className="setup-model-id">{model.id}</span>
                                  <span className="setup-model-check">{checked && <Check size={14} />}</span>
                                </Button>
                              );
                            })}
                            {!visibleModels.length && (
                              <p className="setup-empty" role="status">
                                <NoResults>
                                  No listed model matches “{modelQuery.trim()}”.{" "}
                                  <Button className="text-button" disabled={busy} onClick={() => chooseModelId(modelQuery.trim())}>
                                    Use it as a custom model ID
                                  </Button>
                                </NoResults>
                              </p>
                            )}
                          </ScrollList>
                        </>
                      )}
                      {models.length > 0 && modelChoice !== OTHER_MODEL ? (
                        <Button className="text-button setup-add" disabled={busy} onClick={() => chooseModelId(modelId)}>
                          <Plus size={12} />
                          Use a custom model ID
                        </Button>
                      ) : (
                        <label className="setup-field" htmlFor="setup-model-id">
                          <span className="setup-label">{models.length ? "Custom model ID" : "Model"}</span>
                          <Input
                            id="setup-model-id"
                            value={modelId}
                            disabled={busy}
                            onChange={(event) => {
                              const value = event.target.value;
                              setModelId(value);
                              // Typing picks the custom ID; clearing it returns to the listed model.
                              setModelChoice(value.trim() || !models.length ? OTHER_MODEL : listedChoice.current || OTHER_MODEL);
                            }}
                            placeholder="Exact model ID, for example provider/model-name"
                            spellCheck={false}
                            autoComplete="off"
                            maxLength={200}
                          />
                          <small>
                            {modelsError || !models.length
                              ? "This provider didn’t list its models. Enter the exact model ID from its docs."
                              : "Scans will use this ID instead of a model from the list."}
                          </small>
                        </label>
                      )}
                    </>
                  )}
                </div>
              )}
              {step === 2 && (
                <div className="setup-picker">
                  <div className="setup-panel setup-path">
                    <Input
                      id="setup-project"
                      aria-label="Project folder"
                      value={path}
                      disabled={busy}
                      maxLength={4096}
                      onChange={(event) => {
                        setPath(event.target.value);
                        setListing(undefined);
                      }}
                      placeholder="/path/to/your/project"
                      autoComplete="off"
                      spellCheck={false}
                      autoFocus
                    />
                    <div className="setup-path-bar">
                      <Button className="setup-chip" disabled={busy} onClick={() => void browse()}>
                        <Folder size={14} />
                        Browse
                      </Button>
                      <span>or paste a path</span>
                    </div>
                  </div>
                  {listing && (
                    <ScrollList className="setup-folders" aria-label="Project folders">
                      <div className="setup-folder-head">
                        <span title={listing.path}>{listing.path}</span>
                        {listing.parent && (
                          <Button className="text-button" disabled={busy} onClick={() => void browseFallback(listing.parent!)}>
                            Up one level
                          </Button>
                        )}
                      </div>
                      {listing.directories.map((directory) => (
                        <Button key={directory.path} className="setup-folder" disabled={busy} onClick={() => void browseFallback(directory.path)}>
                          <Folder size={14} />
                          <span>{directory.name}</span>
                          <ChevronRight size={12} />
                        </Button>
                      ))}
                      {!listing.directories.length && <p className="setup-empty">No folders inside. Use this folder if it is your project. If your code is not on this machine yet, clone or copy it here first: OpenHack reviews code on the machine it runs on.</p>}
                      {listing.truncated && <p className="setup-empty">Some folders aren’t shown. Paste a full path to go straight there.</p>}
                    </ScrollList>
                  )}
                </div>
              )}
              {step === 3 && (
                <dl className="setup-panel setup-summary">
                  <div>
                    <dt>Project</dt>
                    <dd><Folder size={14} /><span>{path}</span></dd>
                    <Button className="text-button" disabled={busy} onClick={() => go(2)}>Change</Button>
                  </div>
                  <div>
                    <dt>Provider</dt>
                    <dd><ProviderMark provider={settings.provider} endpoints={settings.customEndpoints} size={14} aria-hidden="true" /><span>{providerLabel(settings.provider, settings.customEndpoints)}</span></dd>
                    <Button className="text-button" disabled={busy} onClick={() => { choose(undefined); go(0); }}>Change</Button>
                  </div>
                  <div>
                    <dt>Model</dt>
                    <dd><span>{models?.find((model) => model.id === settings.model)?.label || settings.model}</span></dd>
                  </div>
                  <div>
                    <dt>Scan settings</dt>
                    <dd><span>{settings.workers} workers · {settings.steps} tool rounds</span></dd>
                  </div>
                </dl>
              )}
            </>
          )
        )}
        <ErrorBanner message={error} />
        {!settings && error && (
          <Button
            className="button"
            disabled={busy}
            onClick={() =>
              void perform(async (signal) => {
                const result = await request<SettingsResponse>("/settings", { signal });
                if (action.owns(signal)) setSettings(result.settings);
              })
            }
          >
            Retry setup
          </Button>
        )}
        <div className="setup-footer">
          <span>{footerNote}</span>
          <div>
            {/* A provider and model are saved by now, so choosing a project can wait. */}
            {step === 2 && (
              <Button className="text-button setup-skip" disabled={busy} onClick={() => void remember({ done: true }).then(onSkip)}>
                Skip for now
                <ArrowRight size={13} />
              </Button>
            )}
            <Button className="button" disabled={busy} onClick={back}>
              Back
            </Button>
            {/* A provider's card has its own Connect; once it is connected, Continue returns here. */}
            {!(step === 0 && selected && !status?.ready) && <Button className="button primary" type="submit" disabled={!canContinue}>
              {step === 3 && <PlayFill size={12} />}
              {busy ? "Working…" : step === 3 ? "Start first scan" : "Continue"}
            </Button>}
          </div>
        </div>
      </form>
    </SetupFrame>
  );
}
