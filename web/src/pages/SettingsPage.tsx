import { Button } from "../components/controls/Button";
import { NumberInput } from "../components/controls/NumberInput";
import { Textarea } from "../components/controls/Textarea";
import { useEffect, useRef, useState, type FormEvent } from "react";
import { useRequestGate } from "../use-request-gate";
import { RefreshCw } from "../components/nucleo-icons";
import "./settings.css";
import { PROVIDER_NAMES, ProviderSettings, providerModel, type ModelLists } from "../components/ProviderSettings";
import type {
  Settings,
  SettingsResponse,
  SettingsView,
} from "../../../src/shared/contracts";
import {
  providerDefinitions,
  type ProviderId,
  type ProviderModelsResponse,
  type ProviderStatus,
} from "../../../src/shared/providers";
import { errorMessage, request } from "../api";
import { routeHash } from "../App";
import { ErrorBanner, Loading, Spinner } from "../components/ui";

/** Settings tabs are routes: #/settings (Provider), #/settings/instructions, #/settings/workspace. */
export const SETTINGS_TABS = [
  ["provider", "Provider"],
  ["instructions", "System instructions"],
  ["workspace", "Workspace"],
] as const;
export type SettingsTab = (typeof SETTINGS_TABS)[number][0];
const tabHref = (tab: SettingsTab) => (tab === "provider" ? routeHash("settings") : routeHash("settings", tab));

export function SettingsPage({ tab: requested }: { tab?: string }) {
  const tab: SettingsTab = SETTINGS_TABS.some(([key]) => key === requested) ? (requested as SettingsTab) : "provider";
  const action = useRequestGate();
  const revision = useRef(0);
  const [settings, setSettings] = useState<SettingsView>();
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [saved, setSaved] = useState(false);
  const [dirty, setDirty] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const [lists, setLists] = useState<ModelLists>({});
  const [listVersion, setListVersion] = useState(0);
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
  function update<K extends keyof Settings>(key: K, value: Settings[K]) {
    revision.current++;
    setSettings((current) =>
      current ? { ...current, [key]: value } : current,
    );
    setSaved(false);
    setDirty(true);
  }
  /** The default provider, with the model it runs. Only connected providers can be the default. */
  function setDefault(provider: ProviderId) {
    revision.current++;
    setSettings((current) =>
      current
        ? {
            ...current,
            provider,
            model: providerModel(current, lists, provider) ?? providerDefinitions[provider].defaultModel,
            reasoning: provider === current.provider ? current.reasoning : undefined,
          }
        : current,
    );
    setSaved(false);
    setDirty(true);
    setError(null);
  }
  /** Each provider keeps its own model; the default provider's is also `model`. */
  function setModel(provider: ProviderId, model: string) {
    revision.current++;
    setSettings((current) =>
      current
        ? {
            ...current,
            models: { ...current.models, [provider]: model },
            ...(provider === current.provider ? { model } : {}),
          }
        : current,
    );
    setSaved(false);
    setDirty(true);
  }
  // Live model lists for every connected provider (the API, or the signed-in CLI).
  const readyKey = settings?.providers.filter((item) => item.ready).map((item) => item.id).join(",") ?? "";
  // A changed custom endpoint lists its models again.
  const endpointKey = settings?.custom ? `${settings.custom.baseUrl} ${settings.custom.api} ${settings.custom.auth}` : "";
  useEffect(() => {
    if (!readyKey) return;
    const controller = new AbortController();
    for (const id of readyKey.split(",") as ProviderId[]) {
      void request<ProviderModelsResponse>(`/providers/${id}/models${listVersion ? "?refresh=1" : ""}`, { signal: controller.signal })
        .then((result) => { if (!controller.signal.aborted) setLists((current) => ({ ...current, [id]: { models: result.models } })); })
        .catch((failure) => { if (!controller.signal.aborted) setLists((current) => ({ ...current, [id]: { error: errorMessage(failure) } })); });
    }
    return () => controller.abort();
  }, [readyKey, endpointKey, listVersion]);
  const defaultReady = !!settings?.providers.find((item) => item.id === settings.provider)?.ready;
  function mergeProviderMetadata(providers: ProviderStatus[], custom?: SettingsView["custom"]) {
    setSettings((current) =>
      current
        ? {
            ...current,
            providers,
            custom,
            apiKeyConfigured:
              ["openai", "anthropic"].includes(current.provider) &&
              !!providers.find((item) => item.id === current.provider)?.ready,
          }
        : current,
    );
  }
  async function refreshAvailability() {
    const signal = action.begin();
    if (!signal) return;
    setRefreshing(true);
    setError(null);
    try {
      const result = await request<{ providers: ProviderStatus[] }>(
        "/providers/refresh",
        { method: "POST", body: "{}", signal },
      );
      if (action.owns(signal)) {
        mergeProviderMetadata(result.providers);
        setListVersion((version) => version + 1);
      }
    } catch (failure) {
      if (action.owns(signal)) setError(errorMessage(failure));
    } finally {
      if (action.owns(signal)) setRefreshing(false);
      action.finish(signal);
    }
  }
  async function submit(event: FormEvent) {
    event.preventDefault();
    if (!settings || busy || refreshing) return;
    setError(null);
    setSaved(false);
    const { provider, workers, steps, reasoning, context, port } = settings;
    // Save each connected provider's shown model, so listed defaults become saved defaults.
    const models = { ...settings.models };
    for (const item of settings.providers) {
      const shown = item.ready ? providerModel(settings, lists, item.id) : undefined;
      if (shown) models[item.id] = shown;
    }
    const model = models[provider] ?? settings.model;
    if (!model.trim() || model.trim().length > 200) {
      setError("Enter a model name between 1 and 200 characters.");
      return;
    }
    if (!Number.isInteger(workers) || workers < 1 || workers > 32) {
      setError("Parallel workers must be a whole number between 1 and 32.");
      return;
    }
    if (!Number.isInteger(steps) || steps < 1 || steps > 30) {
      setError("Tool rounds must be a whole number between 1 and 30.");
      return;
    }
    if (!Number.isInteger(port) || port < 1 || port > 65535) {
      setError("Dashboard port must be a whole number between 1 and 65535.");
      return;
    }
    if (context.length > 12000) {
      setError("System instructions must be 12,000 characters or fewer.");
      return;
    }
    const signal = action.begin();
    if (!signal) return;
    const submittedRevision = revision.current;
    setBusy(true);
    try {
      const result = await request<SettingsResponse>("/settings", {
        method: "PATCH",
        signal,
        body: JSON.stringify({
          provider,
          model: model.trim(),
          models,
          workers,
          steps,
          reasoning: reasoning ?? null,
          context,
          port,
        }),
      });
      if (!action.owns(signal)) return;
      // Edits made while saving remain drafts; only untouched forms adopt the response.
      if (revision.current === submittedRevision) {
        setSettings(result.settings);
        setSaved(true);
        setDirty(false);
      } else {
        mergeProviderMetadata(result.settings.providers);
      }
    } catch (failure) {
      if (action.owns(signal)) setError(errorMessage(failure));
    } finally {
      if (action.owns(signal)) setBusy(false);
      action.finish(signal);
    }
  }

  return (
    <section className="page">
      <div className="pagebar">
        <div className="page-title">
          <h1>Settings</h1>
          <span className="muted">Defaults for new scans</span>
        </div>
      </div>
      <ErrorBanner message={error} />
      {!settings ? (
        !error && <Loading />
      ) : (
        <form noValidate className="settings-layout" onSubmit={submit}>
          <nav className="view-tabs settings-tabs" aria-label="Settings sections">
            {SETTINGS_TABS.map(([key, label]) => (
              <a key={key} href={tabHref(key)} aria-current={tab === key ? "page" : undefined}>
                {label}
              </a>
            ))}
          </nav>
          <div className="settings-scroll">
            <div className="settings-columns">
              <div className="settings-cards">
                {tab === "provider" && (
                <section className="settings-card" id="settings-provider">
                  <header className="settings-card-header">
                    <div>
                      <h2>Providers</h2>
                      <p>
                        Connect a provider and pick the model it uses. The
                        default runs new scans and Home; running and resumed
                        scans keep their saved configuration.
                      </p>
                    </div>
                    <Button
                      className="button"
                      onClick={() => void refreshAvailability()}
                      disabled={refreshing || busy}
                    >
                      {refreshing ? <Spinner size={12} /> : <RefreshCw size={12} />}
                      {refreshing ? "Checking…" : "Check availability"}
                    </Button>
                  </header>
                  {!defaultReady && (
                    <p className="scan-note provider-note">
                      Your default provider, {PROVIDER_NAMES[settings.provider]}, isn't connected. Make a connected provider the default for new scans.
                    </p>
                  )}
                  <ProviderSettings
                    settings={settings}
                    lists={lists}
                    disabled={busy || refreshing}
                    onDefault={setDefault}
                    onModel={setModel}
                    onMetadata={(result) => mergeProviderMetadata(result.providers, result.custom)}
                  />
                </section>

                )}

                {tab === "instructions" && (
                <section className="settings-card" id="settings-instructions">
                  <header className="settings-card-header">
                    <div>
                      <h2>System instructions</h2>
                      <p>
                        Instructions included with every new scan, for every
                        project: trust boundaries, deployment assumptions, areas
                        to focus on.
                      </p>
                    </div>
                  </header>
                  <div className="settings-block">
                    <Textarea
                      rows={8}
                      aria-label="System instructions"
                      value={settings.context}
                      onChange={(event) =>
                        update("context", event.target.value)
                      }
                      maxLength={12000}
                      placeholder="e.g. Admin routes sit behind the VPN; focus on the public API and webhook handlers."
                    />
                    <span className="settings-counter">
                      {settings.context.length.toLocaleString()} / 12,000
                    </span>
                  </div>
                </section>
                )}

                {tab === "workspace" && (
                <section className="settings-card" id="settings-workspace">
                  <header className="settings-card-header">
                    <div>
                      <h2>Local workspace</h2>
                      <p>Where this dashboard runs and keeps its data.</p>
                    </div>
                  </header>
                  <div className="settings-row">
                    <div className="settings-row-text">
                      <span className="settings-row-title">Dashboard port</span>
                      <span className="settings-row-desc">
                        Applies the next time you start the dashboard.
                      </span>
                    </div>
                    <div className="settings-row-control">
                      <NumberInput
                        id="settings-port"
                        aria-label="Dashboard port"
                        min={1}
                        max={65535}
                        value={settings.port}
                        onValueChange={(value) => update("port", value)}
                        required
                      />
                    </div>
                  </div>
                  <div className="settings-row">
                    <div className="settings-row-text">
                      <span className="settings-row-title">
                        Storage directory
                      </span>
                      <span className="settings-row-desc">
                        Scans, findings and saved keys live here.
                      </span>
                    </div>
                    <code className="settings-path">{settings.home}</code>
                  </div>
                </section>
                )}
              </div>
            </div>
          </div>
          <footer className="settings-footer">
            <span className={saved ? "success-text" : "muted"} role="status">
              {saved
                ? "Settings saved"
                : dirty
                  ? "Unsaved changes"
                  : "Changes apply to new scans"}
            </span>
            <Button
              type="submit"
              className="button primary"
              disabled={busy || refreshing || !dirty}
            >
              {busy ? "Saving…" : "Save changes"}
            </Button>
          </footer>
        </form>
      )}
    </section>
  );
}
