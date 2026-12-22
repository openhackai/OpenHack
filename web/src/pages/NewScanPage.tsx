import { useEffect, useRef, useState, type FormEvent } from "react";
import { Radio } from "@base-ui/react/radio";
import { RadioGroup } from "@base-ui/react/radio-group";
import type { DirectoryPickResponse, Report, ScanResponse, SettingsResponse } from "../../../src/shared/contracts";
import { customRefId, isCustomRef, providerLabel, type ProviderModel, type ProviderModelsResponse, type ProviderRef } from "../../../src/shared/providers";
import { ApiError, errorMessage, request } from "../api";
import { Button, Input, Select } from "../components/controls";
import { FolderPicker } from "../components/FolderPicker";
import { ArrowLeft, CircleAlert, Folder, Play } from "../components/nucleo-icons";
import { BrandMark, ProviderIcon } from "../components/provider-icons";
import { ErrorBanner, relative } from "../components/ui";
import { projectOptions } from "../project-options";
import { presetForUrl } from "../provider-presets";
import { hashParts } from "../url-state";
import { useRequestGate } from "../use-request-gate";
import "./settings.css";

/** The radio value for a folder that has not been scanned before. */
const OTHER = "";

/**
 * The Run a scan page's address. `path`, `provider` and `model` prefill it:
 * a project's folder, or a whole earlier scan to run again.
 */
export function newScanHash(prefill: { path?: string; provider?: string; model?: string; again?: boolean } = {}) {
  const params = new URLSearchParams();
  if (prefill.path) params.set("path", prefill.path);
  if (prefill.provider) params.set("provider", prefill.provider);
  if (prefill.model) params.set("model", prefill.model);
  if (prefill.again) params.set("again", "1");
  const query = params.toString();
  return `#/scans/new${query ? `?${query}` : ""}`;
}
export const openNewScan = (prefill?: Parameters<typeof newScanHash>[0]) => { window.location.hash = newScanHash(prefill).slice(1); };

/** A provider's logo: a hosted preset's brand for its saved endpoint, else the provider's own mark. */
function ProviderMark({ refId, endpoints }: { refId: ProviderRef; endpoints: { id: string; baseUrl: string }[] }) {
  const endpoint = isCustomRef(refId) ? endpoints.find((item) => item.id === customRefId(refId)) : undefined;
  const brand = endpoint ? presetForUrl(endpoint.baseUrl)?.brand : undefined;
  return brand ? <BrandMark brand={brand} size={14} aria-hidden="true" /> : <ProviderIcon provider={refId} size={14} aria-hidden="true" />;
}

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
    return { path: params.get("path") ?? "", provider: (params.get("provider") ?? undefined) as ProviderRef | undefined, model: params.get("model") ?? undefined, again: params.get("again") === "1" };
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
  const [models, setModels] = useState<Partial<Record<ProviderRef, ProviderModel[]>>>({});
  const readyProviders = (settings?.providers ?? []).filter((item) => item.ready).map((item) => item.id as ProviderRef);
  const prefillReady = !!prefill.provider && readyProviders.includes(prefill.provider);
  const chosen = provider ?? (settings ? (prefillReady ? prefill.provider : readyProviders.includes(settings.provider as ProviderRef) ? (settings.provider as ProviderRef) : readyProviders[0] ?? (settings.provider as ProviderRef)) : undefined);
  const savedModel = (ref: ProviderRef) => settings?.models?.[ref] ?? (ref === settings?.provider ? settings?.model : undefined);
  const chosenModel = model || (chosen ? (prefillReady && chosen === prefill.provider && prefill.model ? prefill.model : savedModel(chosen) ?? models[chosen]?.[0]?.id ?? "") : "");
  const providerName = settings && chosen ? providerLabel(chosen, settings.customEndpoints) : "";
  const providerStatus = settings?.providers.find((item) => item.id === chosen);
  useEffect(() => {
    if (!chosen || models[chosen] || !providerStatus?.ready) return;
    const controller = new AbortController();
    void request<ProviderModelsResponse>(`/providers/${encodeURIComponent(chosen)}/models`, { signal: controller.signal })
      .then((result) => { if (!controller.signal.aborted) setModels((current) => ({ ...current, [chosen]: result.models })); })
      .catch(() => { if (!controller.signal.aborted) setModels((current) => ({ ...current, [chosen]: [] })); });
    return () => controller.abort();
  }, [chosen, providerStatus?.ready]); // eslint-disable-line react-hooks/exhaustive-deps
  const modelOptions = (() => {
    const listed = (chosen && models[chosen]) || [];
    const options = listed.map((item) => ({ value: item.id, label: item.label }));
    // The saved model stays choosable even when the live list leaves it out or could not load.
    if (chosenModel && !options.some((option) => option.value === chosenModel)) options.unshift({ value: chosenModel, label: chosenModel });
    return options;
  })();
  // OpenCode runs scans with free models off, so a free model picked here will time out with no findings.
  // Flag it inline so the choice is informed; the model stays selectable.
  const openCodeFreeModel = chosen === "opencode" && /(?:^|[/\-])free\b|-free$/i.test(chosenModel);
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
    const signal = action.begin();
    if (!signal) return;
    setBusy(true);
    setError(null);
    try {
      const result = await request<ScanResponse>("/scans", {
        method: "POST",
        signal,
        body: JSON.stringify({ path: target, ...(chosen ? { provider: chosen } : {}), ...(chosenModel ? { model: chosenModel } : {}) }),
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
        <Folder size={14} />
        {choosing ? "Choosing…" : "Browse"}
      </Button>
    </div>
  );

  return (
    <section className="page settings-layout">
      <div className="pagebar new-scan-bar">
        <div className="page-title">
          <Button className="icon-button" aria-label="Back to scans" onClick={onCancel} disabled={busy}>
            <ArrowLeft size={15} />
          </Button>
          <h1>{prefill.again ? "Run this scan again" : "Run a scan"}</h1>
        </div>
      </div>
      <form className="settings-scroll" onSubmit={submit} noValidate>
        <div className="settings-cards new-scan">
          <section className="settings-card">
            <div className="settings-card-header">
              <div>
                <h2>Project</h2>
                <p>{projects.length ? "Choose a project you have scanned before, or another folder. It's scanned on this machine." : "Choose the folder to scan. It's scanned on this machine."}</p>
              </div>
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
          <section className="settings-card">
            <div className="settings-card-header">
              <div>
                <h2>Model</h2>
                <p>The provider and model this scan uses. Your defaults are in <a href="#/settings">Settings</a>.</p>
              </div>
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
                    options={readyProviders.map((ref) => ({ value: ref, label: providerLabel(ref, settings.customEndpoints), icon: <ProviderMark refId={ref} endpoints={settings.customEndpoints ?? []} /> }))}
                  />
                </label>
                <label className="field">
                  <span className="field-label">Model</span>
                  <Select
                    aria-label="Model"
                    value={chosenModel}
                    disabled={busy || !modelOptions.length}
                    onValueChange={setModel}
                    options={modelOptions.length ? modelOptions : [{ value: "", label: "Loading models…" }]}
                  />
                </label>
              </div>
            )}
            {openCodeFreeModel && (
              <p className="helper new-scan-info" role="status">
                <CircleAlert size={13} aria-hidden="true" />
                <span>This looks like a free model. OpenCode runs scans with free models off, so this one times out with no findings. Pick a paid model instead.</span>
              </p>
            )}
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
          <ErrorBanner id="new-scan-error" message={error} />
          <div className="settings-section-actions">
            <Button type="button" className="button" onClick={onCancel} disabled={busy}>Cancel</Button>
            <Button type="submit" className="button primary" disabled={busy || choosing || !settings || !target}>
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
