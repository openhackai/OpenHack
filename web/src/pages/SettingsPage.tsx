import { Button } from "../components/controls/Button";
import { NumberInput } from "../components/controls/NumberInput";
import { Textarea } from "../components/controls/Textarea";
import { useCallback, useEffect, useRef, useState } from "react";
import { useRequestGate } from "../use-request-gate";
import { RefreshCw } from "../components/nucleo-icons";
import "./settings.css";
import { ProviderSettings, providerModel, type ModelLists } from "../components/ProviderSettings";
import type { SettingsResponse, SettingsView } from "../../../src/shared/contracts";
import {
  providerLabel,
  type ProviderModelsResponse,
  type ProviderRef,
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
  const [settings, setSettings] = useState<SettingsView>();
  const [error, setError] = useState<string | null>(null);
  const [refreshing, setRefreshing] = useState(false);
  const [lists, setLists] = useState<ModelLists>({});
  const [listVersion, setListVersion] = useState(0);
  useEffect(() => {
    const controller = new AbortController();
    void request<SettingsResponse>("/settings", { signal: controller.signal })
      .then((result) => { if (!controller.signal.aborted) setSettings(result.settings); })
      .catch((failure) => { if (!controller.signal.aborted) setError(errorMessage(failure)); });
    return () => controller.abort();
  }, []);

  /** Save a patch immediately and adopt the returned settings. Provider/instructions autosave. */
  const save = useCallback(async (patch: Record<string, unknown>) => {
    setError(null);
    try {
      const result = await request<SettingsResponse>("/settings", { method: "PATCH", body: JSON.stringify(patch) });
      setSettings(result.settings);
    } catch (failure) {
      setError(errorMessage(failure));
    }
  }, []);

  function mergeProviderMetadata(next: SettingsView) {
    setSettings(next);
  }

  function setDefault(ref: ProviderRef) {
    if (!settings) return;
    const model = providerModel(settings, lists, ref) ?? settings.models?.[ref] ?? settings.model;
    setSettings({ ...settings, provider: ref, model, reasoning: ref === settings.provider ? settings.reasoning : undefined });
    void save({ provider: ref, model, models: { ...settings.models, [ref]: model }, reasoning: ref === settings.provider ? settings.reasoning ?? null : null });
  }
  function setModel(ref: ProviderRef, model: string) {
    if (!settings) return;
    const models = { ...settings.models, [ref]: model };
    setSettings({ ...settings, models, ...(ref === settings.provider ? { model } : {}) });
    void save({ models, ...(ref === settings.provider ? { model } : {}) });
  }

  // Live model lists for every connected provider (the API, or the signed-in CLI).
  const readyKey = settings?.providers.filter((item) => item.ready).map((item) => item.id).join(",") ?? "";
  const endpointKey = (settings?.customEndpoints ?? []).map((e) => `${e.id}:${e.baseUrl}:${e.api}:${e.auth}`).join("|");
  useEffect(() => {
    if (!readyKey) return;
    const controller = new AbortController();
    for (const id of readyKey.split(",") as ProviderRef[]) {
      void request<ProviderModelsResponse>(`/providers/${id}/models${listVersion ? "?refresh=1" : ""}`, { signal: controller.signal })
        .then((result) => { if (!controller.signal.aborted) setLists((current) => ({ ...current, [id]: { models: result.models } })); })
        .catch((failure) => { if (!controller.signal.aborted) setLists((current) => ({ ...current, [id]: { error: errorMessage(failure) } })); });
    }
    return () => controller.abort();
  }, [readyKey, endpointKey, listVersion]);

  async function refreshAvailability() {
    const signal = action.begin();
    if (!signal) return;
    setRefreshing(true);
    setError(null);
    try {
      const result = await request<{ providers: ProviderStatus[] }>("/providers/refresh", { method: "POST", body: "{}", signal });
      if (action.owns(signal)) {
        setSettings((current) => (current ? { ...current, providers: result.providers } : current));
        setListVersion((version) => version + 1);
      }
    } catch (failure) {
      if (action.owns(signal)) setError(errorMessage(failure));
    } finally {
      if (action.owns(signal)) setRefreshing(false);
      action.finish(signal);
    }
  }

  const defaultReady = !!settings?.providers.find((item) => item.id === settings.provider)?.ready;

  return (
    <section className="page">
      <div className="pagebar">
        <div className="page-title">
          <h1>Settings</h1>
        </div>
        {tab === "provider" && (
          <div className="actions">
            <Button className="button" onClick={() => void refreshAvailability()} disabled={refreshing}>
              {refreshing ? <Spinner size={12} /> : <RefreshCw size={12} />}
              {refreshing ? "Checking…" : "Check availability"}
            </Button>
          </div>
        )}
      </div>
      <ErrorBanner message={error} />
      {!settings ? (
        !error && <Loading />
      ) : (
        <div className="settings-layout">
          <nav className="view-tabs settings-tabs" aria-label="Settings sections">
            {SETTINGS_TABS.map(([key, label]) => (
              <a key={key} href={tabHref(key)} aria-current={tab === key ? "page" : undefined}>
                {label}
              </a>
            ))}
          </nav>
          <div className="settings-scroll">
            <div className="settings-cards">
              {tab === "provider" && (
                <section className="settings-card">
                  {!defaultReady && (
                    <p className="scan-note provider-note">
                      Your default provider, {providerLabel(settings.provider, settings.customEndpoints)}, isn't connected. Make a connected provider the default for new scans.
                    </p>
                  )}
                  <ProviderSettings
                    settings={settings}
                    lists={lists}
                    disabled={refreshing}
                    onDefault={setDefault}
                    onModel={setModel}
                    onMetadata={mergeProviderMetadata}
                  />
                </section>
              )}

              {tab === "instructions" && <InstructionsTab settings={settings} onChange={(context) => setSettings({ ...settings, context })} onSave={(context) => void save({ context })} />}

              {tab === "workspace" && <WorkspaceTab settings={settings} />}
            </div>
          </div>
        </div>
      )}
    </section>
  );
}

/** System instructions: one textarea, saved shortly after typing stops. */
function InstructionsTab({ settings, onChange, onSave }: { settings: SettingsView; onChange: (value: string) => void; onSave: (value: string) => void }) {
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  useEffect(() => () => clearTimeout(timer.current), []);
  return (
    <section className="settings-card">
      <div className="settings-block">
        <Textarea
          rows={8}
          aria-label="System instructions"
          value={settings.context}
          onChange={(event) => {
            const value = event.target.value;
            onChange(value);
            clearTimeout(timer.current);
            timer.current = setTimeout(() => onSave(value), 700);
          }}
          maxLength={12000}
          placeholder="e.g. Admin routes sit behind the VPN; focus on the public API and webhook handlers."
        />
        <span className="settings-counter">{settings.context.length.toLocaleString()} / 12,000</span>
      </div>
    </section>
  );
}

/**
 * Workspace: the dashboard port and storage directory in a card. The port
 * applies only after a restart, so it has an explicit Save, and once changed
 * from the running port a restart notice stays until the dashboard restarts.
 */
function WorkspaceTab({ settings }: { settings: SettingsView }) {
  const [port, setPort] = useState(settings.port);
  const [saving, setSaving] = useState(false);
  const [saved, setSaved] = useState<number>();
  const [error, setError] = useState<string | null>(null);
  const runningPort = Number(window.location.port) || settings.port;
  const savedOrCurrent = saved ?? settings.port;
  const changed = port !== savedOrCurrent;
  const needsRestart = savedOrCurrent !== runningPort;

  async function savePort() {
    if (!Number.isInteger(port) || port < 1 || port > 65535) {
      setError("Dashboard port must be a whole number between 1 and 65535.");
      return;
    }
    setSaving(true);
    setError(null);
    try {
      await request<SettingsResponse>("/settings", { method: "PATCH", body: JSON.stringify({ port }) });
      setSaved(port);
    } catch (failure) {
      setError(errorMessage(failure));
    } finally {
      setSaving(false);
    }
  }

  return (
    <section className="settings-card">
      <div className="settings-rows">
        <div className="settings-row">
          <div className="settings-row-text">
            <span className="settings-row-title">Dashboard port</span>
            <span className="settings-row-desc">Applies the next time you start the dashboard.</span>
          </div>
          <div className="settings-row-control">
            <NumberInput id="settings-port" aria-label="Dashboard port" min={1} max={65535} value={port} onValueChange={setPort} required />
          </div>
        </div>
        <div className="settings-row">
          <div className="settings-row-text">
            <span className="settings-row-title">Storage directory</span>
            <span className="settings-row-desc">Scans, findings and saved keys live here.</span>
          </div>
          <code className="settings-path">{settings.home}</code>
        </div>
      </div>
      <ErrorBanner message={error} />
      <div className="settings-section-actions">
        {needsRestart ? (
          <span className="settings-restart" role="status">
            Saved. Restart the dashboard for port {savedOrCurrent}.
            <a className="settings-restart-link" href={`http://127.0.0.1:${savedOrCurrent}/`} target="_blank" rel="noreferrer">Open :{savedOrCurrent}</a>
          </span>
        ) : (
          <span className="muted" role="status">The dashboard runs on port {runningPort}.</span>
        )}
        <Button className="button primary" disabled={saving || !changed} onClick={() => void savePort()}>
          {saving ? "Saving…" : "Save"}
        </Button>
      </div>
    </section>
  );
}
