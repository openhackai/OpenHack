import { useEffect, useRef, useState, type FormEvent, type ReactNode } from "react";
import { Button, Input } from "./controls";
import { ArrowLeft, Check, CheckCircle2, ChevronRight, CircleAlert, Folder, Play, RefreshCw, Search } from "./nucleo-icons";
import { BrandMark, ProviderIcon } from "./provider-icons";
import { ErrorBanner, Loading } from "./ui";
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
import "./onboarding.css";

const steps = ["Connect a provider", "Choose a model", "Choose a project", "Start your scan"];
const stepDescriptions = [
  "Pick how OpenHack reaches a model: a subscription you already have, or an API key.",
  "Pick the model scans run on, or enter any model ID your provider offers.",
  "Choose the local folder containing the source code you want to review.",
  "Review your setup. The scan begins only when you’re ready.",
];

/**
 * A choice in the setup provider list. Subscriptions and first-party API keys
 * are built-in providers; the hosted OpenAI-compatible presets and "Other" are
 * saved as custom endpoints (Chat Completions, bearer key).
 */
type SetupOption =
  | { key: string; kind: "subscription"; provider: "codex" | "claude-code"; label: string; hint: string }
  | { key: string; kind: "api"; provider: "openai" | "anthropic" | "morph"; label: string; hint: string }
  | { key: string; kind: "preset"; brand: string; label: string; hint: string; baseUrl: string }
  | { key: "custom"; kind: "custom"; label: string; hint: string };

const setupOptions: SetupOption[] = [
  { key: "codex", kind: "subscription", provider: "codex", label: "Codex subscription", hint: "Your ChatGPT plan, through the Codex CLI" },
  { key: "claude-code", kind: "subscription", provider: "claude-code", label: "Claude subscription", hint: "Your Claude plan, through Claude Code" },
  { key: "openai", kind: "api", provider: "openai", label: "OpenAI API key", hint: "Billed to your OpenAI API account" },
  { key: "anthropic", kind: "api", provider: "anthropic", label: "Anthropic API key", hint: "Billed to your Anthropic API account" },
  { key: "morph", kind: "api", provider: "morph", label: "Morph", hint: "API key" },
  { key: "openrouter", kind: "preset", brand: "openrouter", label: "OpenRouter", hint: "API key", baseUrl: "https://openrouter.ai/api/v1" },
  { key: "together", kind: "preset", brand: "together", label: "Together AI", hint: "API key", baseUrl: "https://api.together.xyz/v1" },
  { key: "fireworks", kind: "preset", brand: "fireworks", label: "Fireworks AI", hint: "API key", baseUrl: "https://api.fireworks.ai/inference/v1" },
  { key: "groq", kind: "preset", brand: "groq", label: "Groq", hint: "API key", baseUrl: "https://api.groq.com/openai/v1" },
  { key: "deepseek", kind: "preset", brand: "deepseek", label: "DeepSeek", hint: "API key", baseUrl: "https://api.deepseek.com/v1" },
  { key: "mistral", kind: "preset", brand: "mistral", label: "Mistral AI", hint: "API key", baseUrl: "https://api.mistral.ai/v1" },
  { key: "xai", kind: "preset", brand: "xai", label: "xAI", hint: "API key", baseUrl: "https://api.x.ai/v1" },
  { key: "cerebras", kind: "preset", brand: "cerebras", label: "Cerebras", hint: "API key", baseUrl: "https://api.cerebras.ai/v1" },
  { key: "custom", kind: "custom", label: "Other OpenAI-compatible endpoint", hint: "A gateway, or a model server on this machine" },
];

/** Typed in place of a listed model. */
const OTHER_MODEL = "\u0000other";

const normalizeUrl = (url: string) => url.trim().replace(/\/+$/, "").toLowerCase();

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
  onStarted,
}: {
  onStarted: (scan: ScanResponse["scan"]) => void;
}) {
  const action = useRequestGate();
  const heading = useRef<HTMLHeadingElement>(null);
  const [step, setStep] = useState(0);
  const [settings, setSettings] = useState<SettingsView>();
  /** The provider list option being connected; undefined shows the list. */
  const [selected, setSelected] = useState<SetupOption>();
  /** The provider ref connected in step 1 and used from then on. */
  const [provider, setProvider] = useState<ProviderRef>();
  const [key, setKey] = useState("");
  const [query, setQuery] = useState("");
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

  useEffect(() => {
    const controller = new AbortController();
    void request<SettingsResponse>("/settings", { signal: controller.signal })
      .then((result) => {
        if (!controller.signal.aborted) setSettings(result.settings);
      })
      .catch((failure) => {
        if (!controller.signal.aborted) setError(errorMessage(failure));
      });
    return () => controller.abort();
  }, []);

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
        const preferred = saved ?? (isCustomRef(provider) ? undefined : providerDefinitions[provider].defaultModel);
        const listed = (id: string | undefined) => !!id && result.models.some((model) => model.id === id);
        if (listed(preferred)) setModelChoice(preferred!);
        else if (saved) {
          // A model the user entered before, which the provider doesn't list.
          setModelChoice(OTHER_MODEL);
          setModelId(saved);
        } else setModelChoice(result.models[0]?.id ?? OTHER_MODEL);
      })
      .catch(() => {
        if (controller.signal.aborted) return;
        setModels([]);
        setModelsError(true);
        setModelChoice(OTHER_MODEL);
        if (saved) setModelId(saved);
      });
    return () => controller.abort();
    // Re-list only when the step or provider changes, not on every settings save.
  }, [step, provider]);

  useEffect(() => {
    if (models?.length) selectedModelRow.current?.scrollIntoView({ block: "nearest" });
  }, [models]);

  function go(next: number) {
    setStep(next);
    setError(null);
    requestAnimationFrame(() => heading.current?.focus());
  }
  function choose(option: SetupOption | undefined) {
    setSelected(option);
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
      if (action.owns(signal))
        setSettings(
          (current) => current && { ...current, providers: result.providers },
        );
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

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (!settings) return;
    await perform(async (signal) => {
      if (step === 0) {
        if (!selected) throw new Error("Choose a provider.");
        const result = await connect(selected, settings, signal);
        if (!result || !action.owns(signal)) return;
        setSettings(result.settings);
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
        go(1);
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
          go(3);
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
        if (action.owns(signal)) onStarted(result.scan);
      }
    });
  }

  const canContinue = (() => {
    if (busy || !settings) return false;
    if (step === 0) {
      if (!selected) return false;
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

  return (
    <section className="setup" aria-label="Set up your first scan">
      <div className="setup-intro">
        <span className="setup-eyebrow">GET STARTED</span>
        <h2>Your first scan starts here.</h2>
        <p>
          Connect your AI provider, pick a codebase, and let OpenHack review it.
        </p>
      </div>
      <ol className="setup-steps" aria-label="Setup progress">
        {steps.map((label, index) => (
          <li
            key={label}
            data-state={
              index === step
                ? "current"
                : index < step
                  ? "complete"
                  : "upcoming"
            }
            aria-current={index === step ? "step" : undefined}
          >
            <Button disabled={index > step || busy} onClick={() => go(index)}>
              <span className="setup-step-number">
                {index < step ? <Check size={14} /> : index + 1}
              </span>
              <span>{label}</span>
            </Button>
          </li>
        ))}
      </ol>
      <form
        className="setup-card"
        onSubmit={submit}
        noValidate
        aria-busy={busy}
      >
        <div className="setup-card-heading">
          <span className="setup-eyebrow">STEP {step + 1} OF {steps.length}</span>
          <h3 ref={heading} tabIndex={-1}>
            {steps[step]}
          </h3>
          <p>{stepDescriptions[step]}</p>
        </div>
        {!settings && !error ? (
          <Loading />
        ) : (
          settings && (
            <>
              {step === 0 && !selected && (
                <div className="setup-provider-picker">
                <div className="setup-provider-search">
                  <Search size={14} aria-hidden="true" />
                  <Input
                    aria-label="Search providers"
                    value={query}
                    onChange={(event) => setQuery(event.target.value)}
                    onKeyDown={(event) => {
                      // Enter picks the first match instead of submitting the form.
                      if (event.key !== "Enter") return;
                      event.preventDefault();
                      if (visibleOptions[0]) choose(visibleOptions[0]);
                    }}
                    placeholder="Search providers"
                    autoComplete="off"
                    spellCheck={false}
                    autoFocus
                    disabled={busy}
                  />
                </div>
                {!matches.length && (
                  <p className="setup-provider-empty" role="status">
                    No provider matches “{query.trim()}”. Any provider with an
                    OpenAI-compatible API works as a custom endpoint.
                  </p>
                )}
                <ul className="setup-provider-list" aria-label="AI providers">
                  {visibleOptions.map((option) => {
                    const ready = !!statusOf(refFor(option, settings))?.ready;
                    return (
                      <li key={option.key}>
                        <Button
                          className="setup-provider-row"
                          disabled={busy}
                          onClick={() => choose(option)}
                        >
                          <span className="setup-provider-logo">
                            <OptionIcon option={option} />
                          </span>
                          <span className="setup-provider-text">
                            <strong>{option.label}</strong>
                            <small>{option.hint}</small>
                          </span>
                          {ready && (
                            <span className="setup-provider-badge">
                              <Check size={12} />
                              Connected
                            </span>
                          )}
                          <ChevronRight size={12} />
                        </Button>
                      </li>
                    );
                  })}
                </ul>
                </div>
              )}
              {step === 0 && selected && (
                <div className="setup-connect">
                  <Button
                    className="text-button setup-back"
                    disabled={busy}
                    onClick={() => choose(undefined)}
                  >
                    <ArrowLeft size={12} />
                    All providers
                  </Button>
                  <div className="setup-connect-header">
                    <span className="setup-provider-logo">
                      <OptionIcon option={selected} size={24} />
                    </span>
                    <strong>{selected.label}</strong>
                    {status?.ready ? (
                      <span className="setup-status is-ready" role="status">
                        <CheckCircle2 size={13} />
                        Connected
                      </span>
                    ) : selected.kind === "subscription" ? (
                      <span className="setup-status is-pending" role="status">
                        <CircleAlert size={13} />
                        Not signed in
                      </span>
                    ) : null}
                  </div>
                  <p className="setup-provider-description">
                    {selected.kind === "subscription" || selected.kind === "api"
                      ? providerDefinitions[selected.provider].description
                      : selected.kind === "preset"
                        ? `Uses your ${selected.label} API key through its OpenAI-compatible API. Billed to your ${selected.label} account.`
                        : "Any OpenAI-compatible API: a gateway such as LiteLLM, a cloud deployment, or a model server on this machine (vLLM, Ollama, LM Studio)."}
                  </p>
                  {selected.kind === "subscription" ? (
                    <div className="setup-login">
                      <p>
                        Install the official{" "}
                        {selected.provider === "codex" ? "Codex" : "Claude Code"} CLI,
                        then sign in from your terminal:
                      </p>
                      <code>
                        {selected.provider === "codex"
                          ? "codex login"
                          : "claude auth login"}
                      </code>
                      <Button
                        className="button"
                        onClick={() => void refreshProviders()}
                        disabled={busy}
                      >
                        <RefreshCw size={13} />
                        Refresh login status
                      </Button>
                      {status?.detail && (
                        <small className="setup-login-detail">{status.detail}</small>
                      )}
                    </div>
                  ) : (
                    <div className="setup-custom">
                      {selected.kind === "custom" && (
                        <label className="field" htmlFor="setup-base-url">
                          <span>Base URL</span>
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
                          <small>
                            The URL before /chat/completions, usually ending in /v1.
                          </small>
                        </label>
                      )}
                      <label className="field" htmlFor="setup-api-key">
                        <span>
                          {status?.savedKeyConfigured || (status?.ready && selected.kind === "api")
                            ? "API key connected · replace it below if needed"
                            : "API key"}
                        </span>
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
                              ? "Leave blank to use your connected key"
                              : selected.kind === "custom"
                                ? "Leave blank if the endpoint needs no key"
                                : `Enter your ${selected.label.replace(/ API key$/, "")} API key`
                          }
                          autoComplete="new-password"
                          spellCheck={false}
                          maxLength={8192}
                        />
                        <small>
                          Your key is saved locally and is never shown in the
                          dashboard.
                        </small>
                      </label>
                    </div>
                  )}
                </div>
              )}
              {step === 1 && (
                <div className="setup-custom">
                  <p className="setup-provider-description">
                    Provider: {provider ? providerLabel(provider, settings.customEndpoints) : ""}
                  </p>
                  {models === undefined ? (
                    <Loading />
                  ) : (
                    <>
                      {models.length > 0 && (
                        <div className="setup-model-picker">
                          <div className="setup-provider-search">
                            <Search size={14} aria-hidden="true" />
                            <Input
                              aria-label="Search models"
                              value={modelQuery}
                              onChange={(event) => setModelQuery(event.target.value)}
                              onKeyDown={(event) => {
                                // Enter picks the first match, or uses the text as a model ID.
                                if (event.key !== "Enter") return;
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
                          </div>
                          <div className="setup-model-table" role="radiogroup" aria-label="Models">
                            <div className="setup-model-head" aria-hidden="true">
                              <span>Model</span>
                              <span>Model ID</span>
                            </div>
                            <div className="setup-model-rows">
                              {visibleModels.map((model) => {
                                const checked = modelChoice === model.id;
                                return (
                                  <Button
                                    key={model.id}
                                    ref={checked ? selectedModelRow : undefined}
                                    className="setup-model-row"
                                    role="radio"
                                    aria-checked={checked}
                                    disabled={busy}
                                    onClick={() => {
                                      setModelChoice(model.id);
                                      setModelId("");
                                    }}
                                  >
                                    <span className="setup-model-name">{model.label || model.id}</span>
                                    <code className="setup-model-id">{model.id}</code>
                                    <span className="setup-model-check">{checked && <Check size={14} />}</span>
                                  </Button>
                                );
                              })}
                              {!visibleModels.length && (
                                <p className="setup-provider-empty" role="status">
                                  No listed model matches “{modelQuery.trim()}”.{" "}
                                  <Button className="text-button setup-inline-action" disabled={busy} onClick={() => chooseModelId(modelQuery.trim())}>
                                    Use it as a custom model ID
                                  </Button>
                                </p>
                              )}
                            </div>
                          </div>
                        </div>
                      )}
                      {models.length > 0 && (
                        <div className="setup-or" aria-hidden="true">
                          <span>or</span>
                        </div>
                      )}
                      <section className={`setup-model-custom-section ${modelChoice === OTHER_MODEL ? "is-active" : ""}`} aria-label="Custom model ID">
                        <label className="field" htmlFor="setup-model-id">
                          <span>{models.length ? "Use a custom model ID" : "Model"}</span>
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
                              ? "This provider didn't list its models. Enter the exact model ID from its docs."
                              : modelChoice === OTHER_MODEL
                                ? "Scans will use this ID instead of a model from the list."
                                : "For a model this provider accepts that isn't listed above."}
                          </small>
                        </label>
                      </section>
                    </>
                  )}
                </div>
              )}
              {step === 2 && (
                <>
                  <div className="field">
                    <label htmlFor="setup-project">Project folder</label>
                    <div className="directory-input">
                      <Input
                        id="setup-project"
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
                      />
                      <Button
                        className="button"
                        disabled={busy}
                        onClick={() => void browse()}
                      >
                        <Folder size={14} />
                        Browse
                      </Button>
                    </div>
                  </div>
                  {listing && (
                    <div className="setup-folders" aria-label="Project folders">
                      <div className="setup-folder-header">
                        <span title={listing.path}>{listing.path}</span>
                        {listing.parent && (
                          <Button
                            className="text-button"
                            disabled={busy}
                            onClick={() => void browseFallback(listing.parent!)}
                          >
                            Up one level
                          </Button>
                        )}
                      </div>
                      <ul>
                        {listing.directories.map((directory) => (
                          <li key={directory.path}>
                            <Button
                              disabled={busy}
                              onClick={() => void browseFallback(directory.path)}
                            >
                              <Folder size={14} />
                              <span>{directory.name}</span>
                              <ChevronRight size={12} />
                            </Button>
                          </li>
                        ))}
                      </ul>
                      {!listing.directories.length && (
                        <p>No subfolders. You can use this folder.</p>
                      )}
                      {listing.truncated && (
                        <p>
                          Some folders are not shown. Enter a full path to
                          navigate directly.
                        </p>
                      )}
                    </div>
                  )}
                  <p className="setup-note">
                    OpenHack reads your source without running it. Selected
                    source excerpts are sent to your chosen AI provider.
                  </p>
                </>
              )}
              {step === 3 && (
                <>
                  <dl className="setup-summary">
                    <div>
                      <dt>Project</dt>
                      <dd>{path}</dd>
                    </div>
                    <div>
                      <dt>Provider</dt>
                      <dd>{providerLabel(settings.provider, settings.customEndpoints)}</dd>
                    </div>
                    <div>
                      <dt>Model</dt>
                      <dd>{settings.model}</dd>
                    </div>
                    <div>
                      <dt>Scan settings</dt>
                      <dd>
                        {settings.workers} workers · {settings.steps} tool
                        rounds
                      </dd>
                    </div>
                  </dl>
                  <p className="setup-note">
                    Follow progress in Scans, then review and triage the
                    findings. API charges or your subscription’s usage limits
                    apply.
                  </p>
                </>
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
                const result = await request<SettingsResponse>("/settings", {
                  signal,
                });
                if (action.owns(signal)) setSettings(result.settings);
              })
            }
          >
            Retry setup
          </Button>
        )}
        <div className="setup-footer">
          <span>
            {step <= 1
              ? "You can change providers and models later in Settings."
              : "Your source files won’t be modified."}
          </span>
          <div>
            {step > 0 && (
              <Button
                className="button"
                disabled={busy}
                onClick={() => go(step - 1)}
              >
                Back
              </Button>
            )}
            {(step > 0 || selected) && (
              <Button
                className="button primary"
                type="submit"
                disabled={!canContinue}
              >
                {step === 3 && <Play size={12} />}
                {busy ? "Working…" : step === 3 ? "Start first scan" : "Continue"}
                {step < 3 && <ChevronRight size={12} />}
              </Button>
            )}
          </div>
        </div>
      </form>
    </section>
  );
}
