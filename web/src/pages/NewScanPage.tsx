import { useEffect, useRef, useState, type FormEvent } from "react";
import { Radio } from "@base-ui/react/radio";
import { RadioGroup } from "@base-ui/react/radio-group";
import type { DirectoryPickResponse, Report, ScanResponse, SettingsResponse } from "../../../src/shared/contracts";
import { providerLabel, type ProviderModel, type ProviderModelsResponse, type ProviderRef } from "../../../src/shared/providers";
import { ApiError, errorMessage, request } from "../api";
import { Button, Input, Select } from "../components/controls";
import { Switch } from "../components/controls/Switch";
import { FolderPicker } from "../components/FolderPicker";
import { ChevronRight, Folder, Microchip, Play, RefreshCw } from "../components/nucleo-icons";
import { ProviderMark } from "../components/provider-icons";
import { ErrorBanner, relative } from "../components/ui";
import { projectOptions } from "../project-options";
import { hashParts } from "../url-state";
import { useRequestGate } from "../use-request-gate";
import "./settings.css";

/** The radio value for a folder that has not been scanned before. */
const OTHER = "";

/**
 * The Run a scan page's address. `path`, `provider` and `model` prefill it:
 * a project's folder, or a whole earlier scan to run again.
 */
export function newScanHash(prefill: { path?: string; provider?: string; model?: string; fallback?: {provider: string; model: string}; again?: boolean; unavailableModel?: boolean } = {}) {
  const params = new URLSearchParams();
  if (prefill.path) params.set("path", prefill.path);
  if (prefill.provider) params.set("provider", prefill.provider);
  if (prefill.model) params.set("model", prefill.model);
  if (prefill.fallback) { params.set("fallbackProvider", prefill.fallback.provider); params.set("fallbackModel", prefill.fallback.model); }
  if (prefill.again) params.set("again", "1");
  if (prefill.unavailableModel) params.set("unavailableModel", "1");
  const query = params.toString();
  return `#/scans/new${query ? `?${query}` : ""}`;
}
export const openNewScan = (prefill?: Parameters<typeof newScanHash>[0]) => { window.location.hash = newScanHash(prefill).slice(1); };
export const unavailableTogetherModel = (scan: Report) => !!scan.error?.startsWith("Together AI HTTP 404.");
export const openScanAgain = (scan: Report) => {
  const unavailableModel = unavailableTogetherModel(scan);
  openNewScan({ path: scan.root, provider: scan.primaryProvider ?? scan.provider, model: unavailableModel ? undefined : scan.primaryModel ?? scan.model, fallback: scan.fallback, again: true, unavailableModel });
};

/**
 * Run a scan, as a page: choose a project scanned before or another folder,
 * and the provider and model to scan it with.
 */
export function NewScanPage({ scans, onStarted, onCancel }: {
  scans: Report[];
  onStarted: (scan: ScanResponse["scan"]) => void;
  onCancel: () => void;
}) {
  const action = useRequestGate();
  const input = useRef<HTMLInputElement>(null);
  // Read once: what the link that opened this page asked to prefill.
  const [prefill] = useState(() => {
    const { params } = hashParts();
    return { path: params.get("path") ?? "", provider: (params.get("provider") ?? undefined) as ProviderRef | undefined, model: params.get("model") ?? undefined,
      fallbackProvider: (params.get("fallbackProvider") ?? undefined) as ProviderRef | undefined, fallbackModel: params.get("fallbackModel") ?? undefined,
      again: params.get("again") === "1", unavailableModel: params.get("unavailableModel") === "1" };
  });
  // Projects scanned before, most recently scanned first.
  const projects = projectOptions(scans).map((option) => {
    const own = scans.filter((scan) => scan.root === option.value);
    const latest = own.reduce((newest, scan) => (scan.startedAt > newest.startedAt ? scan : newest), own[0]!);
    return { root: option.value, name: option.label, latest, count: own.length };
  }).sort((a, b) => b.latest.startedAt.localeCompare(a.latest.startedAt));
  const known = (root: string) => projects.some((project) => project.root === root);
  // `undefined` until the user (or the prefill) picks a project; OTHER is a folder typed or browsed to.
  const [choice, setChoice] = useState<string | undefined>(prefill.path ? prefill.path : undefined);
  const [path, setPath] = useState(prefill.path);
  // A prefilled folder that is a known project selects it; before the scans load it shows as another folder.
  const selected = choice === undefined ? (projects.length ? undefined : OTHER) : choice !== OTHER && known(choice) ? choice : OTHER;
  const target = (selected === OTHER ? path : selected ?? "").trim();

  const [settings, setSettings] = useState<SettingsResponse["settings"]>();
  const [busy, setBusy] = useState(false);
  const [picking, setPicking] = useState(false);
  const [choosing, setChoosing] = useState(false);
  const chooser = useRef<AbortController | null>(null);
  const [error, setError] = useState<string | null>(null);
  // Provider and model for this scan: the defaults from Settings, changeable here.
  const [provider, setProvider] = useState<ProviderRef>();
  const [model, setModel] = useState("");
  const [fallbackEnabled, setFallbackEnabled] = useState<boolean | undefined>(prefill.fallbackProvider ? true : undefined);
  const [fallbackProvider, setFallbackProvider] = useState<ProviderRef | undefined>(prefill.fallbackProvider);
  const [fallbackModel, setFallbackModel] = useState(prefill.fallbackModel ?? "");
  const [models, setModels] = useState<Partial<Record<ProviderRef, ProviderModel[]>>>({});
  const [modelErrors, setModelErrors] = useState<Partial<Record<ProviderRef, string>>>({});
  const recentFallback = [...scans].sort((a, b) => b.startedAt.localeCompare(a.startedAt)).find(scan => scan.fallback)?.fallback;
  const useFallback = fallbackEnabled ?? !!recentFallback;
  const readyProviders = (settings?.providers ?? []).filter((item) => item.ready).map((item) => item.id as ProviderRef);
  const prefillReady = !!prefill.provider && readyProviders.includes(prefill.provider);
  const chosen = provider ?? (settings ? (prefillReady ? prefill.provider : readyProviders.includes(settings.provider as ProviderRef) ? (settings.provider as ProviderRef) : readyProviders[0] ?? (settings.provider as ProviderRef)) : undefined);
  const savedModel = (ref: ProviderRef) => settings?.models?.[ref] ?? (ref === settings?.provider ? settings?.model : undefined);
  const chosenModel = model || (chosen ? (prefillReady && chosen === prefill.provider && prefill.unavailableModel ? models[chosen]?.[0]?.id ?? "" : prefillReady && chosen === prefill.provider && prefill.model ? prefill.model : savedModel(chosen) ?? models[chosen]?.[0]?.id ?? "") : "");
  const fallbackChosen = fallbackProvider ?? (recentFallback?.provider as ProviderRef | undefined) ?? readyProviders.find(ref => ref !== chosen) ?? chosen;
  const fallbackChosenModel = fallbackModel || (fallbackChosen ? (fallbackChosen === recentFallback?.provider ? recentFallback.model : undefined) ?? savedModel(fallbackChosen) ?? models[fallbackChosen]?.find(item => fallbackChosen !== chosen || item.id !== chosenModel)?.id ?? "" : "");
  const fallbackReady = !!fallbackChosen && readyProviders.includes(fallbackChosen);
  const providerName = settings && chosen ? providerLabel(chosen, settings.customEndpoints) : "";
  const providerStatus = settings?.providers.find((item) => item.id === chosen);
  useEffect(() => {
    if (!chosen || models[chosen] || !providerStatus?.ready) return;
    const controller = new AbortController();
    // The provider ref goes in unencoded: the server route matches a literal `custom:<id>`, and an
    // encoded colon (%3A) does not match, so a custom endpoint's model list 404s (SettingsPage and the
    // pentest wizard pass it unencoded too). A ref is a base id or `custom:<uuid>`, all URL-safe.
    void request<ProviderModelsResponse>(`/providers/${chosen}/models`, { signal: controller.signal })
      .then((result) => { if (!controller.signal.aborted) setModels((current) => ({ ...current, [chosen]: result.models })); })
      .catch((failure) => { if (!controller.signal.aborted) {
        setModelErrors((current) => ({ ...current, [chosen]: errorMessage(failure) }));
        setModels((current) => ({ ...current, [chosen]: [] }));
      } });
    return () => controller.abort();
  }, [chosen, providerStatus?.ready]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    if (!useFallback || !fallbackChosen || fallbackChosen === chosen || models[fallbackChosen] || !settings?.providers.find(item => item.id === fallbackChosen)?.ready) return;
    const controller = new AbortController();
    void request<ProviderModelsResponse>(`/providers/${fallbackChosen}/models`, { signal: controller.signal })
      .then(result => { if (!controller.signal.aborted) setModels(current => ({...current, [fallbackChosen]: result.models})); })
      .catch(failure => { if (!controller.signal.aborted) {
        setModelErrors(current => ({...current, [fallbackChosen]: errorMessage(failure)}));
        setModels(current => ({...current, [fallbackChosen]: []}));
      }});
    return () => controller.abort();
  }, [useFallback, fallbackChosen, chosen, settings]); // eslint-disable-line react-hooks/exhaustive-deps
  const modelOptions = (() => {
    const listed = (chosen && models[chosen]) || [];
    const options = listed.map((item) => ({ value: item.id, label: item.label }));
    // The saved model stays choosable even when the live list leaves it out or could not load.
    if (chosenModel && !options.some((option) => option.value === chosenModel)) options.unshift({ value: chosenModel, label: chosenModel });
    return options;
  })();
  const fallbackModelOptions = (() => {
    const options = (fallbackChosen ? models[fallbackChosen] ?? [] : []).map(item => ({value: item.id, label: item.label}));
    if (fallbackChosenModel && !options.some(item => item.value === fallbackChosenModel)) options.unshift({value: fallbackChosenModel, label: fallbackChosenModel});
    return options;
  })();
  useEffect(() => {
    const controller = new AbortController();
    void request<SettingsResponse>("/settings", { signal: controller.signal })
      .then((value) => { if (!controller.signal.aborted) setSettings(value.settings); })
      .catch((failure) => { if (!controller.signal.aborted) setError(errorMessage(failure)); });
    return () => controller.abort();
  }, []);
  // Leaving this page aborts the request, which also closes the native folder chooser.
  useEffect(() => () => chooser.current?.abort(), []);

  async function browse() {
    if (chooser.current || busy) return;
    const controller = new AbortController();
    chooser.current = controller;
    setChoosing(true);
    setError(null);
    try {
      const result = await request<DirectoryPickResponse>("/directories/pick", { method: "POST", signal: controller.signal, body: "{}", timeoutMs: 11 * 60_000 });
      if (controller.signal.aborted) return;
      if (result.path) {
        setPath(result.path);
        setChoice(OTHER);
        input.current?.focus();
      }
    } catch (failure) {
      if (controller.signal.aborted) return;
      // No native picker here (or an older dashboard): use the in-app browser.
      if (failure instanceof ApiError && (failure.status === 501 || failure.status === 404)) setPicking(true);
      else setError(errorMessage(failure));
    } finally {
      if (chooser.current === controller) {
        chooser.current = null;
        setChoosing(false);
      }
    }
  }

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (!settings || picking || choosing || busy) return;
    if (!target || target.length > 4096) {
      setError(selected === OTHER ? "Enter a project folder of up to 4,096 characters." : "Choose a project to scan.");
      if (selected === OTHER) input.current?.focus();
      return;
    }
    if (useFallback && (!fallbackReady || !fallbackChosenModel || (fallbackChosen === chosen && fallbackChosenModel === chosenModel))) {
      setError(fallbackReady ? "Choose a fallback model different from the primary model." : "Connect the fallback provider or choose another one.");
      return;
    }
    const signal = action.begin();
    if (!signal) return;
    setBusy(true);
    setError(null);
    try {
      const result = await request<ScanResponse>("/scans", {
        method: "POST",
        signal,
        body: JSON.stringify({ path: target, ...(chosen ? { provider: chosen } : {}), ...(chosenModel ? { model: chosenModel } : {}),
          ...(useFallback && fallbackChosen ? {fallback: {provider: fallbackChosen, model: fallbackChosenModel}} : {}) }),
      });
      if (action.owns(signal)) onStarted(result.scan);
    } catch (failure) {
      if (action.owns(signal)) setError(errorMessage(failure));
    } finally {
      if (action.owns(signal)) setBusy(false);
      action.finish(signal);
    }
  }

  const folder = (
    <div className="directory-input new-scan-folder">
      <Input
        id="new-scan-path"
        ref={input}
        disabled={busy}
        maxLength={4096}
        aria-label="Project folder"
        aria-describedby={error ? "new-scan-error" : undefined}
        // A chosen project's folder is shown on its own row, not repeated here.
        value={selected === OTHER ? path : ""}
        onChange={(event) => { setPath(event.target.value); setChoice(OTHER); }}
        onFocus={() => { if (selected !== OTHER) setPath(""); setChoice(OTHER); }}
        placeholder="/path/to/your/project"
        autoComplete="off"
        spellCheck={false}
      />
      <Button className="button" onClick={() => void browse()} disabled={busy || choosing} aria-busy={choosing} aria-label={choosing ? "Choosing a project folder" : "Browse project folders"}>
        {choosing ? "Choosing…" : "Browse"}
      </Button>
    </div>
  );

  return (
    <section className="page new-scan-page">
      <header className="pagebar scan-bar new-scan-bar">
        <div className="scan-bar-main">
          <nav className="breadcrumb" aria-label="Breadcrumb">
            <a href="#/scans">Scans</a>
            <ChevronRight size={10} aria-hidden="true" />
            <span aria-current="page">{prefill.again ? "Run again" : "New scan"}</span>
          </nav>
          <div className="new-scan-title">
            <h1 className="page-heading">{prefill.again ? "Run this scan again" : "Run a scan"}</h1>
            <p className="muted">Choose a source folder and models. Nothing runs until you start the scan.</p>
          </div>
        </div>
      </header>
      <form className="new-scan-scroll" onSubmit={submit} noValidate>
        <div className="new-scan-card new-scan">
          <section className="new-scan-section">
            <div className="new-scan-section-head">
              <span className="new-scan-section-title"><Folder size={15} aria-hidden="true" />
                <h2>Project</h2>
              </span>
                <p>{projects.length ? "Choose a project you have scanned before, or another folder. It's scanned on this machine." : "Choose the folder to scan. It's scanned on this machine."}</p>
            </div>
            {projects.length ? (
              <RadioGroup className="new-scan-projects" aria-label="Project" value={selected ?? null} disabled={busy} onValueChange={(value) => { setChoice(String(value)); setError(null); }}>
                {projects.map((project) => (
                  <label key={project.root} className="new-scan-project" data-selected={selected === project.root ? "true" : undefined}>
                    <Radio.Root value={project.root} className="new-scan-radio"><Radio.Indicator className="new-scan-radio-dot" /></Radio.Root>
                    <span className="new-scan-project-text">
                      <span className="new-scan-project-name">{project.name}</span>
                      <span className="new-scan-project-path">{project.root}</span>
                    </span>
                    <span className="new-scan-project-meta">
                      {project.count} scan{project.count === 1 ? "" : "s"} · last {relative(project.latest.startedAt)}
                    </span>
                  </label>
                ))}
                <div className="new-scan-project new-scan-other" data-selected={selected === OTHER ? "true" : undefined}>
                  <Radio.Root value={OTHER} className="new-scan-radio" aria-label="Another folder"><Radio.Indicator className="new-scan-radio-dot" /></Radio.Root>
                  <span className="new-scan-project-text">
                    <span className="new-scan-project-name">Another folder</span>
                    {folder}
                  </span>
                </div>
              </RadioGroup>
            ) : folder}
          </section>
          <section className="new-scan-section new-scan-model-section">
            <div className="new-scan-section-head">
              <span className="new-scan-section-title"><Microchip size={15} aria-hidden="true" />
                <h2>Model</h2>
              </span>
                <p>The provider and model this scan uses. Your defaults are in <a href="#/settings">Settings</a>.</p>
            </div>
            {settings && readyProviders.length > 0 && (
              <div className="new-scan-model">
                <label className="field">
                  <span className="field-label">Provider</span>
                  <Select
                    aria-label="Provider"
                    value={chosen ?? ""}
                    disabled={busy}
                    onValueChange={(value) => { setProvider(value as ProviderRef); setModel(""); }}
                    options={readyProviders.map((ref) => ({ value: ref, label: providerLabel(ref, settings.customEndpoints), icon: <ProviderMark provider={ref} endpoints={settings.customEndpoints ?? []} size={14} aria-hidden="true" /> }))}
                  />
                </label>
                <label className="field">
                  <span className="field-label">Model</span>
                  <Select
                    aria-label="Model"
                    value={chosenModel}
                    disabled={busy || !modelOptions.length}
                    onValueChange={setModel}
                    options={modelOptions.length ? modelOptions : [{ value: "", label: chosen && modelErrors[chosen] ? "Could not load models" : chosen && models[chosen] ? "No models available" : "Loading models…" }]}
                  />
                </label>
              </div>
            )}
            {chosen && modelErrors[chosen] && <p className="helper new-scan-warning" role="status">{modelErrors[chosen]}</p>}
            {prefill.unavailableModel && !model && <p className="helper new-scan-warning" role="status">The previous model returned HTTP 404. Choose a currently available model for this new scan.</p>}
            {settings && readyProviders.length === 0 && (
              <p className="helper new-scan-warning" role="status">
                No provider is connected yet. <a href="#/settings">Connect one in Settings</a>
              </p>
            )}
            {providerStatus && !providerStatus.ready && readyProviders.length > 0 && (
              <p className="helper new-scan-warning" role="status">
                {providerName} isn't ready: {providerStatus.detail} <a href="#/settings">Open Settings</a>
              </p>
            )}
          </section>
          {settings && readyProviders.length > 0 && (
            <section className="new-scan-section new-scan-fallback-section">
              <div className="new-scan-section-head new-scan-fallback-head">
                <div>
                  <span className="new-scan-section-title"><RefreshCw size={15} aria-hidden="true" />
                    <h2>Fallback model</h2>
                    <span className="new-scan-optional">Optional</span>
                  </span>
                  <p>Continue unfinished source review from the saved checkpoint if the primary model declines it.</p>
                </div>
                <label className="new-scan-fallback-control">
                  <span>Use fallback</span>
                  <Switch checked={useFallback} onCheckedChange={setFallbackEnabled} disabled={busy} />
                </label>
              </div>
              {useFallback && (
                <>
                  <div className="new-scan-model">
                    <label className="field">
                      <span className="field-label">Fallback provider</span>
                      <Select aria-label="Fallback provider" value={fallbackChosen ?? ""} disabled={busy}
                        onValueChange={value => {setFallbackProvider(value as ProviderRef); setFallbackModel("");}}
                        options={readyProviders.map(ref => ({value: ref, label: providerLabel(ref, settings.customEndpoints), icon: <ProviderMark provider={ref} endpoints={settings.customEndpoints ?? []} size={14} aria-hidden="true" />}))} />
                    </label>
                    <label className="field">
                      <span className="field-label">Fallback model</span>
                      <Select aria-label="Fallback model" value={fallbackChosenModel} disabled={busy || !fallbackModelOptions.length}
                        onValueChange={setFallbackModel}
                        options={fallbackModelOptions.length ? fallbackModelOptions : [{value: "", label: fallbackChosen && modelErrors[fallbackChosen] ? "Could not load models" : "Loading models…"}]} />
                    </label>
                  </div>
                  {fallbackChosen && modelErrors[fallbackChosen] && <p className="helper new-scan-warning" role="status">{modelErrors[fallbackChosen]}</p>}
                  {!fallbackReady && <p className="helper new-scan-warning" role="status">The saved fallback provider is not connected. Connect it in Settings or choose another provider.</p>}
                  {fallbackChosen === chosen && fallbackChosenModel === chosenModel && <p className="helper new-scan-warning" role="status">Choose a different model for the fallback.</p>}
                </>
              )}
            </section>
          )}
          <ErrorBanner id="new-scan-error" message={error} />
          <div className="settings-section-actions new-scan-actions">
            <Button type="button" className="button" onClick={onCancel} disabled={busy}>Cancel</Button>
            <Button type="submit" className="button primary" disabled={busy || choosing || !settings || !target || (prefill.unavailableModel && !chosenModel) || (useFallback && (!fallbackReady || !fallbackChosenModel || (fallbackChosen === chosen && fallbackChosenModel === chosenModel)))}>
              <Play size={12} />
              {busy ? "Starting…" : "Run scan"}
            </Button>
          </div>
        </div>
      </form>
      {picking && (
        <FolderPicker
          initialPath={path}
          onClose={() => setPicking(false)}
          onSelect={(picked) => { setPath(picked); setChoice(OTHER); setPicking(false); setError(null); }}
        />
      )}
    </section>
  );
}
