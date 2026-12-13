import type { SettingsView } from "../../../src/shared/contracts";
import { providerDefinitions, providerIds, type ProviderId, type ProviderModel } from "../../../src/shared/providers";
import { Button } from "./controls/Button";
import { Select } from "./controls/Select";
import { ProviderCredentials } from "./ProviderCredentials";
import { CustomEndpointSettings } from "./CustomEndpointSettings";
import { Input } from "./controls/Input";
import { ProviderIcon } from "./provider-icons";

export const PROVIDER_NAMES: Record<ProviderId, string> = {
  "claude-code": "Claude Code",
  codex: "Codex",
  anthropic: "Anthropic API",
  openai: "OpenAI API",
  morph: "Morph",
  custom: "Custom endpoint",
};
const ORDER: ProviderId[] = ["claude-code", "codex", "anthropic", "openai", "morph", "custom"];

export type ModelLists = Partial<Record<ProviderId, { models?: ProviderModel[]; error?: string }>>;

/** The model a provider runs: its saved model, else the first model it lists. */
export function providerModel(settings: SettingsView, lists: ModelLists, id: ProviderId): string | undefined {
  return settings.models?.[id] ?? (id === settings.provider ? settings.model : undefined) ?? lists[id]?.models?.[0]?.id;
}

/** Why a provider can't be used yet, and how to set it up. */
function setupHint(id: ProviderId, detail?: string): string {
  if (id === "openai" || id === "anthropic" || id === "morph") return `Not connected. Add your ${PROVIDER_NAMES[id].replace(" API", "")} API key to use it.`;
  if (id === "custom") return detail && detail !== "Not set up." ? detail : "Connect any OpenAI-compatible endpoint: a gateway, a cloud deployment or a local model server.";
  return detail ?? (id === "codex" ? "Install Codex and run codex login." : "Install Claude Code and sign in with claude.");
}

/**
 * Settings · Provider: every provider with its live status. Connected ones
 * show the models they offer (listed live) and can be made the default;
 * the rest show how to connect. Unavailable providers can't be chosen.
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
  onDefault: (id: ProviderId) => void;
  onModel: (id: ProviderId, model: string) => void;
  onMetadata: (settings: SettingsView) => void;
}) {
  return (
    <ul className="provider-list" aria-label="Providers">
      {ORDER.filter((id) => providerIds.includes(id)).map((id) => {
        const status = settings.providers.find((item) => item.id === id);
        const ready = !!status?.ready;
        const isDefault = settings.provider === id && ready;
        const list = lists[id];
        const model = providerModel(settings, lists, id);
        const options = [...(list?.models ?? [])];
        if (model && !options.some((option) => option.id === model)) options.unshift({ id: model, label: model });
        return (
          <li key={id} className="provider-row" data-ready={ready ? "true" : "false"}>
            <span className="provider-tile">
              <ProviderIcon provider={id} size={16} aria-hidden="true" />
            </span>
            <div className="provider-text">
              <span className="provider-name">
                {id === "custom" && settings.custom ? settings.custom.name : PROVIDER_NAMES[id]}
                {isDefault && <span className="provider-default">Default</span>}
              </span>
              <span className="provider-status">
                {ready
                  ? (id === "custom" && list?.error ? `${settings.custom?.baseUrl ?? ""} · ${list.error}` : list?.error ?? status?.detail ?? providerDefinitions[id].description)
                  : setupHint(id, status?.detail)}
              </span>
            </div>
            <div className="provider-controls">
              {ready && (
                <>
                  {id === "custom" && list?.error ? (
                    // An endpoint that can't list its models: type the model ID.
                    <Input
                      key={model ?? ""}
                      className="provider-model provider-model-input"
                      aria-label="Custom endpoint model ID"
                      placeholder="Model ID"
                      defaultValue={model ?? ""}
                      spellCheck={false}
                      disabled={disabled}
                      onBlur={(event) => { const value = event.target.value.trim(); if (value && value !== model) onModel(id, value); }}
                      onKeyDown={(event) => { if (event.key === "Enter") { event.preventDefault(); event.currentTarget.blur(); } }}
                    />
                  ) : options.length > 0 ? (
                    <Select
                      className="provider-model"
                      aria-label={`${PROVIDER_NAMES[id]} model`}
                      value={model ?? ""}
                      onValueChange={(value) => onModel(id, value)}
                      options={options.map((option) => ({ value: option.id, label: option.label, detail: option.label === option.id ? undefined : option.id }))}
                      disabled={disabled}
                    />
                  ) : (
                    !list?.error && <span className="provider-loading">Loading models…</span>
                  )}
                  {!isDefault && (
                    <Button className="button" disabled={disabled || !model} onClick={() => onDefault(id)}>
                      Make default
                    </Button>
                  )}
                </>
              )}
              {id === "custom" ? (
                <CustomEndpointSettings settings={settings} status={status} disabled={disabled} onMetadata={onMetadata} />
              ) : (
                <ProviderCredentials provider={id} status={status} disabled={disabled} onMetadata={onMetadata} />
              )}
            </div>
          </li>
        );
      })}
    </ul>
  );
}
