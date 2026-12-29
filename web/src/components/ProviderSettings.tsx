import { useState, type FormEvent, type ReactNode } from "react";
import type { SettingsResponse, SettingsView } from "../../../src/shared/contracts";
import {
  customKeyName,
  customRef,
  customRefId,
  isCustomRef,
  providerDefinitions,
  providerLabel,
  type ProviderModel,
  type ProviderRef,
} from "../../../src/shared/providers";
import { Button } from "./controls/Button";
import { Select } from "./controls/Select";
import { ProviderCredentials } from "./ProviderCredentials";
import { CustomEndpointDialog, LocalModelForm } from "./CustomEndpointSettings";
import { BrandMark, ProviderMark } from "./provider-icons";
import { ChevronRight, Monitor, Plug } from "./nucleo-icons";
import { Input } from "./controls/Input";
import { ErrorBanner } from "./ui";
import { errorMessage, request } from "../api";
import { PROVIDER_PRESETS, normalizeUrl, presetForUrl, type ProviderPreset } from "../provider-presets";

export type ModelLists = Partial<Record<ProviderRef, { models?: ProviderModel[]; error?: string }>>;

/** The fixed providers, in display order. Custom endpoints follow, one row each. */
const BASE_ORDER: ProviderRef[] = ["claude-code", "codex", "anthropic", "openai", "morph", "silkcompute", "agy"];

/** The model a provider runs: its saved model, else the first model it lists. */
export function providerModel(settings: SettingsView, lists: ModelLists, ref: ProviderRef): string | undefined {
  return settings.models?.[ref] ?? (ref === settings.provider ? settings.model : undefined) ?? lists[ref]?.models?.[0]?.id;
}

const displayName = (ref: ProviderRef, settings: SettingsView) => providerLabel(ref, settings.customEndpoints);
const baseLabel = (ref: ProviderRef) => (providerDefinitions as Record<string, { label: string }>)[ref]?.label ?? "the provider";

/** Why a provider can't be used yet, and how to set it up. */
function setupHint(ref: ProviderRef, detail?: string): string {
  if (ref === "openai" || ref === "anthropic" || ref === "morph" || ref === "silkcompute") return `Add your ${baseLabel(ref).replace(" API", "")} API key to use it.`;
  if (ref === "codex") return detail ?? "Install Codex and run codex login.";
  if (ref === "claude-code") return detail ?? "Install Claude Code and sign in with claude.";
  if (ref === "agy") return detail ?? "Install Antigravity CLI (agy) and sign in with agy login.";
  return detail ?? "Add the endpoint's API key to use it.";
}

/**
 * Settings · Provider: every provider as a collapsed row showing its status and
 * a chevron. Expanding a row reveals its controls (default model, connect
 * / edit / remove). Custom OpenAI-compatible endpoints get a row each, plus an
 * "Add custom endpoint" and an "Add local LLM" row.
 */
/** Reasoning levels for the default model; models that do not take one ignore it. */
const REASONING_OPTIONS = [
  { value: "", label: "Model default" }, { value: "none", label: "None" }, { value: "minimal", label: "Minimal" },
  { value: "low", label: "Low" }, { value: "medium", label: "Medium" }, { value: "high", label: "High" }, { value: "xhigh", label: "Extra high" },
];

export function ProviderSettings({
  settings,
  lists,
  disabled,
  onModel,
  onReasoning,
  onMetadata,
}: {
  settings: SettingsView;
  lists: ModelLists;
  disabled: boolean;
  /** Choosing a provider's model, even the one it already has, also makes that provider the default. */
  onModel: (ref: ProviderRef, model: string) => void;
  /** Reasoning effort for the default model; "" is the model's own default. */
  onReasoning?: (effort: string) => void;
  onMetadata: (settings: SettingsView) => void;
}) {
  const [expanded, setExpanded] = useState<string | null>(null);
  const endpoints = settings.customEndpoints ?? [];
  // Built-in providers, then the hosted presets (a preset with a saved endpoint
  // shows as that endpoint, with its brand mark), then other custom endpoints.
  const entries: ({ kind: "ref"; ref: ProviderRef } | { kind: "preset"; preset: ProviderPreset })[] = [
    ...BASE_ORDER.map((ref) => ({ kind: "ref" as const, ref })),
    ...PROVIDER_PRESETS.map((preset) => {
      const saved = endpoints.find((endpoint) => normalizeUrl(endpoint.baseUrl) === normalizeUrl(preset.baseUrl));
      return saved ? { kind: "ref" as const, ref: customRef(saved.id) } : { kind: "preset" as const, preset };
    }),
    ...endpoints.filter((endpoint) => !presetForUrl(endpoint.baseUrl)).map((endpoint) => ({ kind: "ref" as const, ref: customRef(endpoint.id) })),
  ];

  return (
    <>
    <div className="provider-labels" aria-hidden="true">
      <span>Provider</span>
      <span>Status</span>
    </div>
    <ul className="provider-list" aria-label="Providers">
      {entries.map((entry) => {
        if (entry.kind === "preset") {
          const key = `preset:${entry.preset.key}`;
          return (
            <PresetRow
              key={key}
              preset={entry.preset}
              settings={settings}
              open={expanded === key}
              disabled={disabled}
              onToggle={() => setExpanded(expanded === key ? null : key)}
              onConnected={(next) => { onMetadata(next); }}
            />
          );
        }
        const { ref } = entry;
        const status = settings.providers.find((item) => item.id === ref);
        const ready = !!status?.ready;
        const isDefault = settings.provider === ref && ready;
        const model = providerModel(settings, lists, ref);
        const open = expanded === ref;
        const endpoint = isCustomRef(ref) ? settings.customEndpoints?.find((e) => e.id === customRefId(ref)) : undefined;
        const listError = lists[ref]?.error;
        // A connected provider needs no explanation: only a problem, a key from the environment (it cannot be
        // removed here) or billing that is not what the name suggests.
        const note = !ready ? setupHint(ref, status?.detail)
          : listError ? (endpoint ? `${endpoint.baseUrl} · ${listError}` : listError)
          : status?.credentialSource === "environment" || (ref === "codex" && /API billing/.test(status?.detail ?? "")) ? status?.detail
          : undefined;
        return (
          <li key={ref} className="provider-row" data-ready={ready ? "true" : "false"} data-open={open ? "true" : "false"}>
            <button
              type="button"
              className="provider-row-head"
              aria-expanded={open}
              onClick={() => setExpanded(open ? null : ref)}
            >
              <span className="provider-tile">
                <ProviderMark provider={ref} endpoints={endpoints} size={16} aria-hidden="true" />
              </span>
              <span className="provider-text">
                <span className="provider-name">
                  {displayName(ref, settings)}
                  {isDefault && <span className="provider-default">Default</span>}
                  {endpoint && !presetForUrl(endpoint.baseUrl) && <span className="provider-url" title={endpoint.baseUrl}>{endpoint.baseUrl.replace(/^https?:\/\//i, "").replace(/\/+$/, "")}</span>}
                </span>
              </span>
              <ConnectionStatus ready={ready} />
              <ChevronRight size={14} className="provider-row-chevron" />
            </button>
            {open && (
              <div className="provider-row-body">
                {ready && (
                  <div className="provider-fields">
                  <label className="provider-field">
                    <span className="provider-field-label">Default model</span>
                    <ProviderModelControl refId={ref} ready={ready} model={model} lists={lists} disabled={disabled} onModel={onModel} settings={settings} />
                  </label>
                {isDefault && onReasoning && (
                  <label className="provider-field">
                    <span className="provider-field-label">Reasoning effort</span>
                    <Select
                      aria-label="Reasoning effort"
                      value={settings.reasoning ?? ""}
                      disabled={disabled}
                      onValueChange={onReasoning}
                      options={REASONING_OPTIONS}
                    />
                  </label>
                )}
                  </div>
                )}
                <div className="provider-row-foot">
                {note && <p className="provider-status">{note}</p>}
                <div className="provider-row-actions">
                  {isCustomRef(ref) ? (
                    <CustomEndpointDialog settings={settings} endpointId={customRefId(ref)} status={status} disabled={disabled} onMetadata={onMetadata} />
                  ) : (
                    <ProviderCredentials provider={ref} status={status} disabled={disabled} onMetadata={onMetadata} />
                  )}
                </div>
                </div>
              </div>
            )}
          </li>
        );
      })}
      <li className="provider-row provider-row-add" data-open={expanded === "new" ? "true" : "false"}>
        <button type="button" className="provider-row-head" aria-expanded={expanded === "new"} onClick={() => setExpanded(expanded === "new" ? null : "new")}>
          <span className="provider-tile"><Plug size={16} aria-hidden="true" /></span>
          <span className="provider-text">
            <span className="provider-name">Add custom endpoint</span>
            <span className="provider-add-hint">Any OpenAI-compatible API</span>
          </span>
          <ChevronRight size={14} className="provider-row-chevron" />
        </button>
        {expanded === "new" && (
          <div className="provider-row-body">
            <CustomEndpointDialog settings={settings} disabled={disabled} onMetadata={(next) => { onMetadata(next); setExpanded(null); }} onCancel={() => setExpanded(null)} inline />
          </div>
        )}
      </li>
      <li className="provider-row provider-row-add" data-open={expanded === "local" ? "true" : "false"}>
        <button type="button" className="provider-row-head" aria-expanded={expanded === "local"} onClick={() => setExpanded(expanded === "local" ? null : "local")}>
          <span className="provider-tile"><Monitor size={16} aria-hidden="true" /></span>
          <span className="provider-text">
            <span className="provider-name">Add local LLM</span>
            <span className="provider-add-hint">Ollama, LM Studio, LocalAI or another server on this machine</span>
          </span>
          <ChevronRight size={14} className="provider-row-chevron" />
        </button>
        {expanded === "local" && (
          <div className="provider-row-body">
            <LocalModelForm settings={settings} disabled={disabled} onMetadata={(next) => { onMetadata(next); setExpanded(null); }} onCancel={() => setExpanded(null)} />
          </div>
        )}
      </li>
    </ul>
    </>
  );
}

function ConnectionStatus({ ready }: { ready: boolean }) {
  return (
    <span className="provider-row-status">
      <i className={`status-mark ${ready ? "tone-success" : "tone-off"}`} aria-hidden="true" />
      {ready ? "Connected" : "Not configured"}
    </span>
  );
}

/**
 * A hosted provider that isn't set up yet (OpenRouter, Groq, ...): add its API
 * key and it is saved as a custom endpoint at the provider's URL, the same way
 * first-run setup does. The key is checked with the provider before it's kept.
 */
function PresetRow({ preset, settings, open, disabled, onToggle, onConnected }: {
  preset: ProviderPreset;
  settings: SettingsView;
  open: boolean;
  disabled: boolean;
  onToggle: () => void;
  onConnected: (settings: SettingsView) => void;
}) {
  const [key, setKey] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  async function connect(event: FormEvent) {
    event.preventDefault();
    if (!key.trim()) { setError(`Enter your ${preset.label} API key.`); return; }
    setBusy(true);
    setError(null);
    const id = crypto.randomUUID();
    const endpoint = { id, name: preset.label, baseUrl: preset.baseUrl, api: "chat_completions" as const, auth: "bearer" as const, header: "" };
    try {
      const added = await request<SettingsResponse>("/settings", { method: "PATCH", body: JSON.stringify({ customEndpoints: [...(settings.customEndpoints ?? []), endpoint] }) });
      try {
        const saved = await request<SettingsResponse>(`/providers/${customKeyName(id)}/credentials`, { method: "POST", body: JSON.stringify({ key: key.trim() }) });
        setKey("");
        onConnected(saved.settings);
      } catch (failure) {
        // The provider refused the key: don't leave an endpoint without one behind.
        const removed = await request<SettingsResponse>("/settings", { method: "PATCH", body: JSON.stringify({ customEndpoints: (added.settings.customEndpoints ?? []).filter((item) => item.id !== id) }) }).catch(() => undefined);
        if (removed) onConnected(removed.settings);
        throw failure;
      }
    } catch (failure) {
      setError(errorMessage(failure));
    } finally {
      setBusy(false);
    }
  }
  return (
    <li className="provider-row" data-ready="false" data-open={open ? "true" : "false"}>
      <button type="button" className="provider-row-head" aria-expanded={open} onClick={onToggle}>
        <span className="provider-tile">
          <BrandMark brand={preset.brand} size={16} aria-hidden="true" />
        </span>
        <span className="provider-text">
          <span className="provider-name">{preset.label}</span>
        </span>
        <ConnectionStatus ready={false} />
        <ChevronRight size={14} className="provider-row-chevron" />
      </button>
      {open && (
        <form className="provider-row-body" onSubmit={(event) => void connect(event)}>
          <label className="provider-field">
            <span className="provider-field-label">API key</span>
            <Input type="password" value={key} onChange={(event) => setKey(event.target.value)} autoComplete="new-password" spellCheck={false} maxLength={8192} placeholder={`${preset.label} API key`} disabled={busy || disabled} />
          </label>
          <ErrorBanner message={error} />
          <div className="provider-row-foot">
            <p className="provider-status">Add your {preset.label} API key to use its models. It is checked with {preset.label} before it is saved.</p>
          <div className="provider-row-actions">
            <Button type="submit" className="button primary" disabled={busy || disabled || !key.trim()}>
              {busy ? "Connecting…" : "Connect"}
            </Button>
          </div>
          </div>
        </form>
      )}
    </li>
  );
}

function ProviderModelControl({
  refId,
  ready,
  model,
  lists,
  disabled,
  onModel,
  settings,
}: {
  refId: ProviderRef;
  ready: boolean;
  model?: string;
  lists: ModelLists;
  disabled: boolean;
  onModel: (ref: ProviderRef, model: string) => void;
  settings: SettingsView;
}): ReactNode {
  if (!ready) return null;
  const list = lists[refId];
  const options = [...(list?.models ?? [])];
  if (model && !options.some((option) => option.id === model)) options.unshift({ id: model, label: model });
  // A custom endpoint that cannot list its models: type the model ID.
  if (isCustomRef(refId) && list?.error) {
    return (
      <input
        key={model ?? ""}
        className="input provider-model provider-model-input"
        aria-label={`${displayName(refId, settings)} model ID`}
        placeholder="Model ID"
        defaultValue={model ?? ""}
        spellCheck={false}
        disabled={disabled}
        onBlur={(event) => { const value = event.target.value.trim(); if (value && value !== model) onModel(refId, value); }}
        onKeyDown={(event) => { if (event.key !== "Enter") return;
          event.preventDefault();
          if (model && event.currentTarget.value.trim() === model) onModel(refId, model);
          event.currentTarget.blur();
        }}
      />
    );
  }
  if (options.length === 0) return list?.error ? null : <span className="provider-loading">Loading models…</span>;
  return (
    <Select
      className="provider-model"
      aria-label={`${displayName(refId, settings)} model`}
      searchable
      value={model ?? ""}
      onValueChange={(value) => onModel(refId, value)}
      options={options.map((option) => ({ value: option.id, label: option.label, detail: option.label === option.id ? undefined : option.id }))}
      disabled={disabled}
    />
  );
}

export { displayName as providerDisplayName };
