import { NoResults } from "../components/NoResults";
import { useEffect, useRef, useState, type FormEvent } from "react";
import { flushSync } from "react-dom";
import { Radio } from "@base-ui/react/radio";
import { RadioGroup } from "@base-ui/react/radio-group";
import { Popover } from "@base-ui/react/popover";
import type { DirectoryPickResponse, Report, ScanResponse, SettingsResponse } from "../../../src/shared/contracts";
import { scanRoleModelsSchema, scanRoles, type ScanRole, type ScanRoleModels } from "../../../src/harnesses/code-scanning/types";
import { providerLabel, type ProviderModel, type ProviderModelsResponse, type ProviderRef } from "../../../src/shared/providers";
import { ApiError, errorMessage, request } from "../api";
import { Button, Input, Select } from "../components/controls";
import { Dialog, DialogTitle } from "../components/controls/Dialog";
import { FolderPicker } from "../components/FolderPicker";
import { Check, ChevronRight, PlayFill, Search, X } from "../components/nucleo-icons";
import { ProviderMark } from "../components/provider-icons";
import { ErrorBanner, relative } from "../components/ui";
import { projectHash, projectOptions } from "../project-options";
import { hashParts } from "../url-state";
import { useRequestGate } from "../use-request-gate";
import "./settings.css";

/** The radio value for a folder that has not been scanned before. */
const OTHER = "";
const roleInfo: Record<ScanRole, {name: string; detail: string}> = {
  planner: {name: "Recon", detail: "Maps the project and trust boundaries."},
  research: {name: "Source hunter", detail: "Reviews assigned source segments."},
  advocate: {name: "Advocate", detail: "Checks the case for a candidate finding."},
  validator: {name: "Validator", detail: "Independently checks each candidate."},
  judge: {name: "Judge", detail: "Decides validity and severity; compares duplicates."},
  proof: {name: "Proof writer", detail: "Writes a proof for the developer to run."},
};

/**
 * The Run a scan page's address. `path`, `provider` and `model` prefill it:
 * a project's folder, or a whole earlier scan to run again. With `slug` it is that project's own
 * page, "#/projects/<name>/scans/new", whose folder is already known.
 */
export function newScanHash(prefill: { path?: string; provider?: string; model?: string; fallback?: {provider: string; model: string}; roleModels?: ScanRoleModels; again?: boolean; unavailableModel?: boolean } = {}, slug?: string) {
  const params = new URLSearchParams();
  if (prefill.path && !slug) params.set("path", prefill.path);
  if (prefill.provider) params.set("provider", prefill.provider);
  if (prefill.model) params.set("model", prefill.model);
  if (prefill.fallback) { params.set("fallbackProvider", prefill.fallback.provider); params.set("fallbackModel", prefill.fallback.model); }
  for (const role of scanRoles) {
    const choice = prefill.roleModels?.[role];
    if (choice) { params.set(`${role}Provider`, choice.provider); params.set(`${role}Model`, choice.model); }
  }
  if (prefill.again) params.set("again", "1");
  if (prefill.unavailableModel) params.set("unavailableModel", "1");
  const query = params.toString();
  return `${slug ? projectHash(slug, "scans", "new") : "#/scans/new"}${query ? `?${query}` : ""}`;
}
export const openNewScan = (prefill?: Parameters<typeof newScanHash>[0], slug?: string) => { window.location.hash = newScanHash(prefill, slug).slice(1); };
export const unavailableTogetherModel = (scan: Report) => !!scan.error?.startsWith("Together AI HTTP 404.");
export const openScanAgain = (scan: Report, slug?: string) => {
  const unavailableModel = unavailableTogetherModel(scan);
  openNewScan({ path: scan.root, provider: scan.provider, model: unavailableModel ? undefined : scan.model, fallback: scan.fallback, roleModels: scan.roleModels, again: true, unavailableModel }, slug);
};

/**
 * Run a scan, as a page: choose a project scanned before or another folder,
 * and the provider and model to scan it with. Opened from a project, it scans that project, so there is no folder to choose.
 */
export function NewScanPage({ scans, project, onStarted, onCancel }: {
  scans: Report[];
  project?: { slug: string; name: string; root: string };
  onStarted: (scan: ScanResponse["scan"]) => void;
  onCancel: () => void;
}) {
  const action = useRequestGate();
  const input = useRef<HTMLInputElement>(null);
  const setNameRef = useRef<HTMLInputElement>(null);
  // Read once: what the link that opened this page asked to prefill.
  const [prefill] = useState(() => {
    const { params } = hashParts();
    const saved = Object.fromEntries(scanRoles.flatMap(role => {
      const provider = params.get(`${role}Provider`), model = params.get(`${role}Model`);
      return provider && model ? [[role, {provider, model}]] : [];
    }));
    const roleModels = scanRoleModelsSchema.safeParse(saved);
    return { path: params.get("path") ?? "", provider: (params.get("provider") ?? undefined) as ProviderRef | undefined, model: params.get("model") ?? undefined,
      fallbackProvider: (params.get("fallbackProvider") ?? undefined) as ProviderRef | undefined, fallbackModel: params.get("fallbackModel") ?? undefined,
      roleModels: roleModels.success ? roleModels.data : {},
      again: params.get("again") === "1", unavailableModel: params.get("unavailableModel") === "1" };
  });
  // Projects scanned before, most recently scanned first.
  const projects = projectOptions(scans).map((option) => {
    const own = scans.filter((scan) => scan.root === option.value);
    const latest = own.reduce((newest, scan) => (scan.startedAt > newest.startedAt ? scan : newest), own[0]!);
    return { root: option.value, name: latest.project, latest, count: own.length };
  }).sort((a, b) => b.latest.startedAt.localeCompare(a.latest.startedAt));
  const recentProjects = projects.slice(0, 3);
  const moreProjects = projects.slice(3);
  const known = (root: string) => projects.some((project) => project.root === root);
  // `undefined` until the user (or the prefill) picks a project; OTHER is a folder typed or browsed to.
  const [choice, setChoice] = useState<string | undefined>(prefill.path ? prefill.path : undefined);
  const [path, setPath] = useState(prefill.path);
  const [projectsOpen, setProjectsOpen] = useState(false);
  const [projectPopupSide, setProjectPopupSide] = useState<"top" | "bottom">("bottom");
  const [projectQuery, setProjectQuery] = useState("");
  const projectMoreRef = useRef<HTMLButtonElement>(null);
  const projectSearchRef = useRef<HTMLInputElement>(null);
  useEffect(() => {
    if (!projectsOpen) return;
    const focus = window.setTimeout(() => projectSearchRef.current?.focus(), 0);
    return () => window.clearTimeout(focus);
  }, [projectsOpen]);
  // A prefilled folder that is a known project selects it; before the scans load it shows as another folder.
  const selected = choice === undefined ? (projects.length ? undefined : OTHER) : choice !== OTHER && known(choice) ? choice : OTHER;
  const selectedProject = projects.find((project) => project.root === selected);
  const target = project ? project.root : (selected === OTHER ? path : selected ?? "").trim();
  const matchingProjects = moreProjects.filter((project) =>
    `${project.name} ${project.root}`.toLowerCase().includes(projectQuery.trim().toLowerCase()));

  const [settings, setSettings] = useState<SettingsResponse["settings"]>();
  const [busy, setBusy] = useState(false);
  const [picking, setPicking] = useState(false);
  const [choosing, setChoosing] = useState(false);
  const chooser = useRef<AbortController | null>(null);
  const [error, setError] = useState<string | null>(null);
  // Provider and model for this scan: the defaults from Settings, changeable here.
  const [provider, setProvider] = useState<ProviderRef>();
  const [model, setModel] = useState("");
  const [roleSelections, setRoleSelections] = useState<Partial<Record<ScanRole, {provider: ProviderRef; model: string}>>>(prefill.roleModels);
  const [selectedSetId, setSelectedSetId] = useState("");
  const [fallbackOpen, setFallbackOpen] = useState(false);
  const [councilOpen, setCouncilOpen] = useState(false);
  const [savingSet, setSavingSet] = useState(false);
  const [setName, setSetName] = useState("");
  const [setEditorOpen, setSetEditorOpen] = useState(false);
  const [setSaveError, setSetError] = useState<string | null>(null);
  // Run again keeps the earlier scan's choice, including no fallback; only a new scan starts from the last one used.
  const [fallbackEnabled, setFallbackEnabled] = useState<boolean | undefined>(prefill.fallbackProvider ? true : prefill.again ? false : undefined);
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
  const roleProviderKey = [...new Set(readyProviders)].sort().join("|");
  useEffect(() => {
    const requested = roleProviderKey.split("|").filter((ref): ref is ProviderRef => !!ref && readyProviders.includes(ref as ProviderRef) && !models[ref as ProviderRef]);
    if (!requested.length) return;
    const controller = new AbortController();
    void Promise.all(requested.map(async ref => {
      try { return {ref, models: (await request<ProviderModelsResponse>(`/providers/${ref}/models`, {signal: controller.signal})).models}; }
      catch (failure) { return {ref, models: [] as ProviderModel[], error: errorMessage(failure)}; }
    })).then(results => {
      if (controller.signal.aborted) return;
      setModels(current => Object.assign({}, current, ...results.map(result => ({[result.ref]: result.models}))));
      setModelErrors(current => Object.assign({}, current, ...results.filter(result => "error" in result).map(result => ({[result.ref]: result.error}))));
    });
    return () => controller.abort();
  }, [roleProviderKey, settings]); // eslint-disable-line react-hooks/exhaustive-deps
  const roleModelFor = (role: ScanRole) => {
    const selection = roleSelections[role];
    return selection ? selection.model || savedModel(selection.provider) || models[selection.provider]?.[0]?.id || "" : "";
  };
  const resolvedRoleModels: ScanRoleModels = {};
  for (const role of scanRoles) {
    const selection = roleSelections[role];
    if (selection) resolvedRoleModels[role] = {provider: selection.provider, model: roleModelFor(role)};
  }
  const invalidRole = scanRoles.find(role => roleSelections[role] && (!readyProviders.includes(roleSelections[role]!.provider) || !roleModelFor(role)));
  const councilChoices = readyProviders.flatMap(ref => (models[ref] ?? []).map(item => ({
    value: JSON.stringify([ref, item.id]), label: item.label,
    icon: <ProviderMark provider={ref} endpoints={settings?.customEndpoints ?? []} size={14} aria-hidden="true" />,
    choice: {provider: ref, model: item.id},
  })));
  const councilSets = settings?.councilSets ?? [];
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
        const picked = result.path;
        // Applied before the focus, which would otherwise clear the field as if another project were still selected.
        flushSync(() => { setPath(picked); setChoice(OTHER); });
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

  async function saveCouncilSet() {
    const name = setName.trim();
    if (!name || savingSet || !settings) return;
    if (councilSets.some((set) => set.name.toLowerCase() === name.toLowerCase())) {
      setSetError("A Model Council set with that name already exists.");
      return;
    }
    if (councilSets.length >= 20) {
      setSetError("You can save up to 20 Model Council sets.");
      return;
    }
    const set = {id: crypto.randomUUID(), name, roleModels: resolvedRoleModels};
    setSavingSet(true);
    setSetError(null);
    try {
      const result = await request<SettingsResponse>("/settings", {method: "PATCH", body: JSON.stringify({councilSets: [...councilSets, set]})});
      setSettings(result.settings);
      setSelectedSetId(set.id);
      setSetEditorOpen(false);
      setSetName("");
    } catch (failure) {
      setSetError(errorMessage(failure));
    } finally {
      setSavingSet(false);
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
      setFallbackOpen(true);
      setError(fallbackReady ? "Choose a fallback model different from the primary model." : "Connect the fallback provider or choose another one.");
      return;
    }
    if (invalidRole) {
      setCouncilOpen(true);
      setError(`Choose a connected provider and model for ${roleInfo[invalidRole].name}.`);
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
          ...(Object.keys(resolvedRoleModels).length ? {roleModels: resolvedRoleModels} : {}),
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
      <div className="new-scan-folder-input">
        <Input
          id="new-scan-path"
          ref={input}
          disabled={busy}
          maxLength={4096}
          aria-label={selectedProject ? `Project folder, ${selectedProject.name}, ${selectedProject.root}` : "Project folder"}
          aria-describedby={error ? "new-scan-error" : undefined}
          value={selected === OTHER ? path : ""}
          onChange={(event) => { setPath(event.target.value); setChoice(OTHER); }}
          onFocus={() => { if (selected !== OTHER) setPath(""); setChoice(OTHER); }}
          placeholder={selectedProject ? "" : "/path/to/your/project"}
          autoComplete="off"
          spellCheck={false}
        />
        {selectedProject && <span className="new-scan-folder-selected" aria-hidden="true"><strong>{selectedProject.name}</strong><span>{selectedProject.root}</span></span>}
      </div>
      <Button className="button" onClick={() => void browse()} disabled={busy || choosing} aria-busy={choosing} aria-label={choosing ? "Choosing a project folder" : "Browse project folders"}>
        {choosing ? "Choosing…" : "Browse"}
      </Button>
    </div>
  );

  return (
    <section className="page new-scan-page">
      <form className="new-scan-scroll" onSubmit={submit} noValidate>
      <header className="pagebar scan-bar new-scan-bar">
        <div className="scan-bar-main">
          <nav className="breadcrumb" aria-label="Breadcrumb">
            {project ? (
              <>
                <a href="#/projects">Projects</a>
                <ChevronRight size={10} aria-hidden="true" />
                <a href={projectHash(project.slug)} className="truncate" title={project.name}>{project.name}</a>
              </>
            ) : (
              <a href="#/scans">Scans</a>
            )}
            <ChevronRight size={10} aria-hidden="true" />
            <span aria-current="page">{prefill.again ? "Run again" : "New scan"}</span>
          </nav>
          <div className="new-scan-title">
            <h1 className="page-heading">{prefill.again ? "Run this scan again" : "Run a scan"}</h1>
            {project
              ? <p className="muted"><code>{project.root}</code></p>
              : <p className="muted">Choose a source folder and models. Nothing runs until you start the scan.</p>}
          </div>
        </div>
      </header>
        <div className="new-scan-card new-scan">
          {!project && <section className="new-scan-section">
            <div className="new-scan-section-head">
              <h2>Project</h2>
              <p>The folder to scan. Your code is read on this machine and never run.</p>
            </div>
            <div className="new-scan-folder-choice">
              {folder}
            </div>
            {projects.length > 0 && <>
              <RadioGroup className="new-scan-projects" aria-label="Recently scanned projects" value={selected && selected !== OTHER ? selected : null} disabled={busy} onValueChange={(value) => { setChoice(String(value)); setError(null); }}>
                <div className="new-scan-recent-head" aria-hidden="true"><span>Recent</span><span>Folder</span><span>Scans</span><span>Last scan</span></div>
                {recentProjects.map((project) => (
                  <label key={project.root} className="new-scan-project" data-selected={selected === project.root ? "true" : undefined}>
                    <Radio.Root value={project.root} className="sr-only" aria-label={`${project.name}, ${project.root}`} />
                    <span className="new-scan-project-name">{project.name}</span>
                    <span className="new-scan-project-path">{project.root}</span>
                    <span className="new-scan-project-meta">{project.count}</span>
                    <span className="new-scan-project-meta">{relative(project.latest.startedAt)}</span>
                  </label>
                ))}
                {moreProjects.length > 0 && (
                  <Popover.Root open={projectsOpen} onOpenChange={(open) => {
                    if (open && projectMoreRef.current) {
                      const rect = projectMoreRef.current.getBoundingClientRect();
                      const expectedHeight = Math.min(moreProjects.length * 54, 320) + 64;
                      const below = window.innerHeight - rect.bottom - 12;
                      const above = rect.top - 12;
                      setProjectPopupSide(below < expectedHeight && above > below ? "top" : "bottom");
                    }
                    setProjectsOpen(open);
                    if (!open) setProjectQuery("");
                  }}>
                    <Popover.Trigger ref={projectMoreRef} type="button" className="new-scan-project-more" disabled={busy}>
                      Show {moreProjects.length} more
                    </Popover.Trigger>
                    <Popover.Portal>
                      <Popover.Positioner className="new-scan-project-positioner" side={projectPopupSide} sideOffset={6} align="start"
                        collisionAvoidance={{side: "none", align: "shift", fallbackAxisSide: "none"}}>
                        <Popover.Popup className="new-scan-project-popup">
                          <label className="new-scan-project-search">
                            <Search size={14} aria-hidden="true" />
                            <Input
                              ref={projectSearchRef}
                              type="search"
                              aria-label="Search scanned projects"
                              placeholder="Search projects or paths"
                              value={projectQuery}
                              onChange={(event) => setProjectQuery(event.target.value)}
                              onKeyDown={(event) => {
                                if (event.key !== "Enter") return;
                                event.preventDefault();
                                if (matchingProjects[0]) {
                                  setChoice(matchingProjects[0].root);
                                  setError(null);
                                  setProjectsOpen(false);
                                }
                              }}
                            />
                          </label>
                          <div className="new-scan-project-options">
                            {matchingProjects.map((project) => (
                              <button type="button" key={project.root} className="new-scan-project-option" onClick={() => { setChoice(project.root); setError(null); setProjectsOpen(false); }}>
                                <span className="new-scan-project-text">
                                  <span className="new-scan-project-name">{project.name}</span>
                                  <span className="new-scan-project-path">{project.root}</span>
                                </span>
                                {selected === project.root && <Check size={14} aria-label="Selected" />}
                              </button>
                            ))}
                            {!matchingProjects.length && <p className="new-scan-project-empty"><NoResults>No matching projects</NoResults></p>}
                          </div>
                        </Popover.Popup>
                      </Popover.Positioner>
                    </Popover.Portal>
                  </Popover.Root>
                )}
              </RadioGroup>
            </>}
          </section>}
          <section className="new-scan-section new-scan-model-section">
            <div className="new-scan-section-head">
              <h2>Model</h2>
              <p>Runs the scan. The Model Council below can change it for a role.</p>
            </div>
            {settings && readyProviders.length > 0 && (
              <div className="new-scan-model">
                <label className="field">
                  <span className="field-label">Provider</span>
                  <Select
                    aria-label="Provider"
                    searchable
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
                    searchable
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
            <section className="new-scan-section new-scan-collapsible new-scan-fallback-section" data-open={fallbackOpen}>
              <h2 className="sr-only">Fallback</h2>
              <button type="button" className="new-scan-section-toggle" aria-expanded={fallbackOpen} onClick={() => setFallbackOpen(open => !open)}>
                <span className="new-scan-toggle-copy">
                  <span className="new-scan-toggle-title">Fallback</span>
                  <span className="new-scan-toggle-description">Optional. Takes over if the model declines a review.</span>
                </span>
                {!fallbackOpen && <span className="new-scan-toggle-summary">{useFallback ? `${providerLabel(fallbackChosen!, settings.customEndpoints)} · ${fallbackChosenModel || "Choose model"}` : "No fallback"}</span>}
                <ChevronRight size={14} aria-hidden="true" />
              </button>
              {fallbackOpen && <div className="new-scan-model">
                <label className="field">
                  <span className="field-label">Provider</span>
                  <Select aria-label="Fallback provider" searchable value={useFallback ? fallbackChosen ?? "" : ""} disabled={busy}
                    onValueChange={value => { setFallbackEnabled(!!value); if (value) {setFallbackProvider(value as ProviderRef); setFallbackModel("");} }}
                    options={[{value: "", label: "No fallback"}, ...readyProviders.map(ref => ({value: ref, label: providerLabel(ref, settings.customEndpoints), icon: <ProviderMark provider={ref} endpoints={settings.customEndpoints ?? []} size={14} aria-hidden="true" />}))]} />
                </label>
                <label className="field">
                  <span className="field-label">Model</span>
                  <Select aria-label="Fallback model" searchable value={useFallback ? fallbackChosenModel : ""} disabled={busy || !useFallback || !fallbackModelOptions.length}
                    onValueChange={setFallbackModel}
                    options={useFallback && fallbackModelOptions.length ? fallbackModelOptions : [{value: "", label: useFallback ? fallbackChosen && modelErrors[fallbackChosen] ? "Could not load models" : "Loading models…" : "Choose a fallback provider"}]} />
                </label>
              </div>}
              {fallbackOpen && useFallback && fallbackChosen && modelErrors[fallbackChosen] && <p className="helper new-scan-warning" role="status">{modelErrors[fallbackChosen]}</p>}
              {fallbackOpen && useFallback && !fallbackReady && <p className="helper new-scan-warning" role="status">The saved fallback provider is not connected. Connect it in Settings or choose another provider.</p>}
              {fallbackOpen && useFallback && fallbackChosen === chosen && fallbackChosenModel === chosenModel && <p className="helper new-scan-warning" role="status">Choose a different model for the fallback.</p>}
            </section>
          )}
          {settings && readyProviders.length > 0 && (
            <section className="new-scan-section new-scan-collapsible new-scan-role-section" data-open={councilOpen}>
              <h2 className="sr-only">Model Council</h2>
              <div className="new-scan-section-head new-scan-council-head">
                <button type="button" className="new-scan-section-toggle" aria-expanded={councilOpen} onClick={() => setCouncilOpen(open => !open)}>
                  <span className="new-scan-toggle-copy">
                    <span className="new-scan-toggle-title">Model Council</span>
                    <span className="new-scan-toggle-description">Optional. Give each role its own model, then save the mix as a set to use it again.</span>
                  </span>
                  {!councilOpen && <span className="new-scan-toggle-summary">{Object.keys(resolvedRoleModels).length ? `${Object.keys(resolvedRoleModels).length} ${Object.keys(resolvedRoleModels).length === 1 ? "role" : "roles"} customized` : "All roles use scan model"}</span>}
                  <ChevronRight size={14} aria-hidden="true" />
                </button>
                {councilOpen && <div className="new-scan-set-actions">
                  <Select aria-label="Saved Model Council set" value={selectedSetId} disabled={busy || savingSet || !councilSets.length}
                    onValueChange={(id) => {
                      const set = councilSets.find((item) => item.id === id);
                      if (set) { setRoleSelections(set.roleModels); setSelectedSetId(id); setError(null); }
                    }}
                    options={[{value: "", label: "Choose a saved set"}, ...councilSets.map((set) => ({value: set.id, label: set.name}))]} />
                  <Button className="button new-scan-save-set" disabled={busy || savingSet || !Object.keys(resolvedRoleModels).length} onClick={() => { setSetName(""); setSetError(null); setSetEditorOpen(true); }}>Save as new set</Button>
                </div>}
              </div>
              {councilOpen && <><div className="new-scan-role-head" aria-hidden="true"><span>Role</span><span>What it does</span><span>Model</span></div>
              <div className="new-scan-role-list">
                {scanRoles.map(role => {
                  const selection = roleSelections[role];
                  const roleModel = roleModelFor(role);
                  const selectedValue = selection ? JSON.stringify([selection.provider, roleModel]) : "";
                  const roleOptions = [
                    {value: "", label: modelOptions.find(item => item.value === chosenModel)?.label ?? chosenModel ?? "Scan model", icon: <ProviderMark provider={chosen ?? "openai"} endpoints={settings.customEndpoints ?? []} size={14} aria-hidden="true" />, choice: undefined as {provider: ProviderRef; model: string} | undefined},
                    ...councilChoices,
                  ];
                  if (selection && roleModel && !roleOptions.some(item => item.value === selectedValue)) roleOptions.unshift({
                    value: selectedValue, label: roleModel, icon: <ProviderMark provider={selection.provider} endpoints={settings.customEndpoints ?? []} size={14} aria-hidden="true" />,
                    choice: {provider: selection.provider, model: roleModel},
                  });
                  return <div className="new-scan-role-row" key={role}>
                    <strong>{roleInfo[role].name}</strong>
                    <span className="new-scan-role-detail">{roleInfo[role].detail}</span>
                    <Select className="new-scan-role-select" data-inherited={selection ? undefined : "true"} aria-label={`${roleInfo[role].name} model`} searchable value={selectedValue} disabled={busy || !chosenModel}
                      onValueChange={(value) => {
                        const choice = roleOptions.find((option) => option.value === value)?.choice;
                        setRoleSelections((current) => {
                          const next = {...current};
                          if (choice) next[role] = choice;
                          else delete next[role];
                          return next;
                        });
                        setSelectedSetId("");
                      }} options={roleOptions} />
                    {selection && !readyProviders.includes(selection.provider) && <p className="helper new-scan-warning" role="status">Connect this provider in Settings or use the scan model.</p>}
                    {selection && modelErrors[selection.provider] && <p className="helper new-scan-warning" role="status">{modelErrors[selection.provider]}</p>}
                  </div>;
                })}
              </div></>}
            </section>
          )}
          <ErrorBanner id="new-scan-error" message={error} />
          <div className="settings-section-actions new-scan-actions">
            <Button type="button" className="button" onClick={onCancel} disabled={busy}>Cancel</Button>
            <Button type="submit" className="button primary" disabled={busy || choosing || !settings || !target || (prefill.unavailableModel && !chosenModel)}>
              <PlayFill size={12} />
              {busy ? "Starting…" : "Run scan"}
            </Button>
          </div>
        </div>
      </form>
      {/* Outside the form: its Enter must save the set, never start the scan. */}
      <Dialog open={setEditorOpen} onOpenChange={setSetEditorOpen} dismissible={!savingSet} initialFocus={setNameRef} className="run-setup-dialog is-small">
        <div className="run-setup-head">
          <DialogTitle className="dialog-title">Save as new set</DialogTitle>
          <button type="button" className="icon-button" aria-label="Close" disabled={savingSet} onClick={() => setSetEditorOpen(false)}><X size={12} /></button>
        </div>
        <form className="run-form" onSubmit={(event) => { event.preventDefault(); void saveCouncilSet(); }}>
          <label className="run-form-field">
            <span>Set name</span>
            <Input ref={setNameRef} value={setName} maxLength={80} disabled={savingSet} placeholder="e.g. Fast discovery, thorough validation" onChange={(event) => { setSetName(event.target.value); setSetError(null); }} />
          </label>
          <ErrorBanner message={setSaveError} />
          <div className="run-form-actions">
            <Button className="button" disabled={savingSet} onClick={() => setSetEditorOpen(false)}>Cancel</Button>
            <Button type="submit" className="button primary" disabled={!setName.trim() || savingSet}>{savingSet ? "Saving…" : "Save set"}</Button>
          </div>
        </form>
      </Dialog>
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
