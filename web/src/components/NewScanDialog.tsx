import { useEffect, useRef, useState, type FormEvent } from "react";
import { BrandMark, ProviderIcon } from "./provider-icons";
import { presetForUrl } from "../provider-presets";
import { Folder, Play, X } from "./nucleo-icons";
import type {
  DirectoryPickResponse,
  ScanResponse,
  SettingsResponse,
} from "../../../src/shared/contracts";
import { customRefId, isCustomRef, providerLabel, type ProviderModel, type ProviderModelsResponse, type ProviderRef } from "../../../src/shared/providers";
import { ApiError, errorMessage, request } from "../api";
import { ErrorBanner } from "./ui";
import { FolderPicker } from "./FolderPicker";
import { useRequestGate } from "../use-request-gate";
import {
  Button,
  Dialog,
  DialogTitle,
  DialogDescription,
  Input,
  Select,
} from "./controls";

/** A provider's logo: a hosted preset's brand for its saved endpoint, else the provider's own mark. */
function ProviderMark({ refId, endpoints }: { refId: ProviderRef; endpoints: { id: string; baseUrl: string }[] }) {
  const endpoint = isCustomRef(refId) ? endpoints.find((item) => item.id === customRefId(refId)) : undefined;
  const brand = endpoint ? presetForUrl(endpoint.baseUrl)?.brand : undefined;
  return brand ? <BrandMark brand={brand} size={14} aria-hidden="true" /> : <ProviderIcon provider={refId} size={14} aria-hidden="true" />;
}

export function NewScanDialog({
  onClose,
  onStarted,
  initialPath = "",
  initialProvider,
  initialModel,
  title,
}: {
  onClose: () => void;
  onStarted: (scan: ScanResponse["scan"]) => void;
  /** Prefills the folder (scanning a known project again). */
  initialPath?: string;
  /** Prefills the provider and model (running a scan again); ignored when that provider is not connected. */
  initialProvider?: ProviderRef;
  initialModel?: string;
  title?: string;
}) {
  const action = useRequestGate();
  const input = useRef<HTMLInputElement>(null);
  const [path, setPath] = useState(initialPath);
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
  const initialReady = !!initialProvider && readyProviders.includes(initialProvider);
  const chosen = provider ?? (settings ? (initialReady ? initialProvider : readyProviders.includes(settings.provider as ProviderRef) ? (settings.provider as ProviderRef) : readyProviders[0] ?? (settings.provider as ProviderRef)) : undefined);
  const savedModel = (ref: ProviderRef) => settings?.models?.[ref] ?? (ref === settings?.provider ? settings?.model : undefined);
  const chosenModel = model || (chosen ? (initialReady && chosen === initialProvider && initialModel ? initialModel : savedModel(chosen) ?? models[chosen]?.[0]?.id ?? "") : "");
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
  useEffect(() => {
    const controller = new AbortController();
    void request<SettingsResponse>("/settings", { signal: controller.signal })
      .then((value) => {
        if (!controller.signal.aborted) setSettings(value.settings);
      })
      .catch((failure) => {
        if (!controller.signal.aborted) setError(errorMessage(failure));
      });
    return () => controller.abort();
  }, []);
  // Closing this dialog aborts the request, which also closes the native folder chooser.
  useEffect(() => () => chooser.current?.abort(), []);
  async function browse() {
    if (chooser.current || busy) return;
    const controller = new AbortController();
    chooser.current = controller;
    setChoosing(true);
    setError(null);
    try {
      const result = await request<DirectoryPickResponse>("/directories/pick", {
        method: "POST",
        signal: controller.signal,
        body: "{}",
        timeoutMs: 11 * 60_000,
      });
      if (controller.signal.aborted) return;
      if (result.path) {
        setPath(result.path);
        input.current?.focus();
      }
    } catch (failure) {
      if (controller.signal.aborted) return;
      // No native picker here (or an older dashboard): use the in-app browser.
      if (
        failure instanceof ApiError &&
        (failure.status === 501 || failure.status === 404)
      )
        setPicking(true);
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
    event.stopPropagation();
    if (!settings || picking || choosing || busy) return;
    if (!path.trim() || path.trim().length > 4096) {
      setError("Enter a project directory of up to 4,096 characters.");
      input.current?.focus();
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
        body: JSON.stringify({ path: path.trim(), ...(chosen ? { provider: chosen } : {}), ...(chosenModel ? { model: chosenModel } : {}) }),
      });
      if (action.owns(signal)) onStarted(result.scan);
    } catch (failure) {
      if (action.owns(signal)) setError(errorMessage(failure));
    } finally {
      if (action.owns(signal)) setBusy(false);
      action.finish(signal);
    }
  }
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
      dismissible={!busy && !picking && !choosing}
      initialFocus={input}
    >
      <form onSubmit={submit} noValidate>
        <div className="dialog-header">
          <DialogTitle>{title ?? "Run a scan"}</DialogTitle>
          <Button
            type="button"
            className="icon-button"
            onClick={onClose}
            disabled={busy}
            aria-label="Close new scan"
          >
            <X size={15} />
          </Button>
        </div>
        <div className="dialog-body">
          <DialogDescription>
            Pick a project folder and the model to scan it with. It's scanned on this machine.
          </DialogDescription>
          <div className="field">
            <label className="field-label sr-only" htmlFor="new-scan-path">
              Project folder
            </label>
            <div className="directory-input">
              <Input
                id="new-scan-path"
                ref={input}
                required
                disabled={busy}
                maxLength={4096}
                aria-describedby={error ? "new-scan-error" : undefined}
                value={path}
                onChange={(event) => setPath(event.target.value)}
                placeholder="/path/to/your/project"
                autoComplete="off"
                spellCheck={false}
              />
              <Button
                className="button"
                onClick={() => void browse()}
                disabled={busy || choosing}
                aria-busy={choosing}
                aria-label={
                  choosing
                    ? "Choosing a project folder"
                    : "Browse project folders"
                }
              >
                <Folder size={14} />
                {choosing ? "Choosing…" : "Browse"}
              </Button>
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
          {providerStatus && !providerStatus.ready && (
            <p className="helper new-scan-warning" role="status">
              {providerName} isn't ready: {providerStatus.detail}{" "}
              <a href="#/settings" onClick={onClose}>
                Open Settings
              </a>
            </p>
          )}
          <ErrorBanner id="new-scan-error" message={error} />
        </div>
        <div className="dialog-footer">
          <Button
            type="button"
            className="button"
            onClick={onClose}
            disabled={busy}
          >
            Cancel
          </Button>
          <Button
            type="submit"
            className="button primary"
            disabled={busy || choosing || !settings || !path.trim()}
          >
            <Play size={12} />
            {busy ? "Starting…" : "Run scan"}
          </Button>
        </div>
      </form>
      {picking && (
        <FolderPicker
          initialPath={path}
          onClose={() => setPicking(false)}
          onSelect={(selected) => {
            setPath(selected);
            setPicking(false);
            setError(null);
          }}
        />
      )}
    </Dialog>
  );
}
