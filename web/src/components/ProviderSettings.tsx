import { useState, type ReactNode } from "react";
import type { SettingsView } from "../../../src/shared/contracts";
import {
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
import { CustomEndpointDialog } from "./CustomEndpointSettings";
import { ProviderIcon } from "./provider-icons";
import { ChevronDown, Plus } from "./nucleo-icons";

export type ModelLists = Partial<Record<ProviderRef, { models?: ProviderModel[]; error?: string }>>;

/** The fixed providers, in display order. Custom endpoints follow, one row each. */
const BASE_ORDER: ProviderRef[] = ["claude-code", "codex", "anthropic", "openai", "morph"];

/** The model a provider runs: its saved model, else the first model it lists. */
export function providerModel(settings: SettingsView, lists: ModelLists, ref: ProviderRef): string | undefined {
  return settings.models?.[ref] ?? (ref === settings.provider ? settings.model : undefined) ?? lists[ref]?.models?.[0]?.id;
}

const displayName = (ref: ProviderRef, settings: SettingsView) => providerLabel(ref, settings.customEndpoints);
const baseLabel = (ref: ProviderRef) => (providerDefinitions as Record<string, { label: string }>)[ref]?.label ?? "the provider";

/** Why a provider can't be used yet, and how to set it up. */
function setupHint(ref: ProviderRef, detail?: string): string {
  if (ref === "openai" || ref === "anthropic" || ref === "morph") return `Add your ${baseLabel(ref).replace(" API", "")} API key to use it.`;
  if (ref === "codex") return detail ?? "Install Codex and run codex login.";
  if (ref === "claude-code") return detail ?? "Install Claude Code and sign in with claude.";
  return detail ?? "Add the endpoint's API key to use it.";
}

function describe(ref: ProviderRef): string {
  return (providerDefinitions as Record<string, { description: string }>)[ref]?.description ?? "An OpenAI-compatible endpoint.";
}

/**
 * Settings · Provider: every provider as a collapsed row showing its status and
 * a chevron. Expanding a row reveals its controls (model, make default, connect
 * / edit / remove). Custom OpenAI-compatible endpoints get a row each, plus an
 * "Add custom endpoint" row.
 */
export function ProviderSettings({
  settings,
  lists,
  disabled,
  onDefault,
  onModel,
  onMetadata,
}: {
  settings: SettingsView;
  lists: ModelLists;
  disabled: boolean;
  onDefault: (ref: ProviderRef) => void;
  onModel: (ref: ProviderRef, model: string) => void;
  onMetadata: (settings: SettingsView) => void;
}) {
  const [expanded, setExpanded] = useState<ProviderRef | "new" | null>(null);
  const refs: ProviderRef[] = [...BASE_ORDER, ...(settings.customEndpoints ?? []).map((endpoint) => customRef(endpoint.id))];

  return (
    <ul className="provider-list" aria-label="Providers">
      {refs.map((ref) => {
        const status = settings.providers.find((item) => item.id === ref);
        const ready = !!status?.ready;
        const isDefault = settings.provider === ref && ready;
        const model = providerModel(settings, lists, ref);
        const open = expanded === ref;
        const endpoint = isCustomRef(ref) ? settings.customEndpoints?.find((e) => e.id === customRefId(ref)) : undefined;
        return (
          <li key={ref} className="provider-row" data-ready={ready ? "true" : "false"} data-open={open ? "true" : "false"}>
            <button
              type="button"
              className="provider-row-head"
              aria-expanded={open}
              onClick={() => setExpanded(open ? null : ref)}
            >
              <span className="provider-tile">
                <ProviderIcon provider={ref} size={16} aria-hidden="true" />
              </span>
              <span className="provider-text">
                <span className="provider-name">
                  {displayName(ref, settings)}
                  {isDefault && <span className="provider-default">Default</span>}
                </span>
              </span>
              <span className="provider-row-status">
                {ready ? (model ? <ModelLabel model={model} lists={lists} refId={ref} /> : "Configured") : "Not configured"}
              </span>
              <ChevronDown size={15} className="provider-row-chevron" />
            </button>
            {open && (
              <div className="provider-row-body">
                <p className="provider-status">
                  {ready
                    ? (endpoint && lists[ref]?.error ? `${endpoint.baseUrl} · ${lists[ref]!.error}` : lists[ref]?.error ?? status?.detail ?? describe(ref))
                    : setupHint(ref, status?.detail)}
                </p>
                {ready && (
                  <label className="provider-field">
                    <span className="provider-field-label">Model</span>
                    <ProviderModelControl refId={ref} ready={ready} model={model} lists={lists} disabled={disabled} onModel={onModel} settings={settings} />
                  </label>
                )}
                <div className="provider-row-actions">
                  {ready && !isDefault && model && (
                    <Button className="button" disabled={disabled} onClick={() => onDefault(ref)}>
                      Make default
                    </Button>
                  )}
                  {isCustomRef(ref) ? (
                    <CustomEndpointDialog settings={settings} endpointId={customRefId(ref)} status={status} disabled={disabled} onMetadata={onMetadata} />
                  ) : (
                    <ProviderCredentials provider={ref} status={status} disabled={disabled} onMetadata={onMetadata} />
                  )}
                </div>
              </div>
            )}
          </li>
        );
      })}
      <li className="provider-row provider-row-add">
        <button type="button" className="provider-row-head" aria-expanded={expanded === "new"} onClick={() => setExpanded(expanded === "new" ? null : "new")}>
          <span className="provider-tile provider-tile-add">
            <Plus size={14} aria-hidden="true" />
          </span>
          <span className="provider-text">
            <span className="provider-name">Add custom endpoint</span>
          </span>
          <span className="provider-row-status">Any OpenAI-compatible API</span>
          <ChevronDown size={15} className="provider-row-chevron" />
        </button>
        {expanded === "new" && (
          <div className="provider-row-body">
            <CustomEndpointDialog settings={settings} disabled={disabled} onMetadata={(next) => { onMetadata(next); setExpanded(null); }} inline />
          </div>
        )}
      </li>
    </ul>
  );
}

function ModelLabel({ model, lists, refId }: { model: string; lists: ModelLists; refId: ProviderRef }) {
  const label = lists[refId]?.models?.find((item) => item.id === model)?.label;
  return <span className="provider-row-model">{label && label !== model ? label : model}</span>;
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
        onKeyDown={(event) => { if (event.key === "Enter") { event.preventDefault(); event.currentTarget.blur(); } }}
      />
    );
  }
  if (options.length === 0) return list?.error ? null : <span className="provider-loading">Loading models…</span>;
  return (
    <Select
      className="provider-model"
      aria-label={`${displayName(refId, settings)} model`}
      value={model ?? ""}
      onValueChange={(value) => onModel(refId, value)}
      options={options.map((option) => ({ value: option.id, label: option.label, detail: option.label === option.id ? undefined : option.id }))}
      disabled={disabled}
    />
  );
}

export { displayName as providerDisplayName };
