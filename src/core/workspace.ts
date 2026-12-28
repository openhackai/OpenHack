import { realpath, stat } from "node:fs/promises";
import { join, resolve } from "node:path";
import { z } from "zod";
import { reasoningEfforts, type AgentClient } from "../harnesses/code-scanning/openai";
import { createClient, defaultModel, providerStatuses, requireProvider } from "../providers";
import { KeyRejectedError, checkEndpointKey, listProviderModels, morphCatalog, morphPrices, silkComputePrices } from "../providers/models";
import { ANTHROPIC_BASE_URL, LEGACY_CUSTOM_ID, MORPH_BASE_URL, SILKCOMPUTE_BASE_URL, canRunPentests, customEndpointSchema, customKeyName, providerLabel, customRef, customRefId, isCustomRef, isOpenCodeGoEndpoint } from "../shared/providers";
import type { CustomEndpoint, ProviderModel, ProviderRef } from "../shared/providers";
import { initializeExecution, newReport, scan, ScanControl, type ScanLimits } from "../harnesses/code-scanning/scanner";

/** A scan's spend limit when Settings has none. */
const DEFAULT_SCAN_USD = 50;
import { Store, projectStores } from "../harnesses/code-scanning/store";
import { activeRoleModels, scanRoles, stateFor, type Report, type ScanRole, type ScanRoleModels, type TriageMap } from "../harnesses/code-scanning/types";
import type { ScanHistoryEntry } from "../harnesses/code-scanning/export";
import { AUTO_RESUME_LIMIT, shouldAutoResume } from "../harnesses/code-scanning/outcome";
import { coverageSummary } from "../harnesses/code-scanning/coverage";
import { settingsSchema, settingsPatchSchema, startScanSchema, triagePatchSchema, type FindingRecord, type ProjectSettings, type RepositoryHost, type Settings, type SettingsView, type StartScanInput, type TriagePatch } from "../shared/contracts";
import { readCredentials, effectiveCredentials, saveCredential, removeCredential as deleteSavedCredential, type ApiCredentials, type CredentialProvider } from "./credentials";
import { LocalChats } from "./chats";
import { repositoryHost } from "./repository-host";
import { LocalPentests, type PentestModel, type PentestsOptions } from "../harnesses/pentest/pentests";
import { OpenHackAccount, type AccountOptions } from "./account";

/** Sign-in with OpenHack and its pentest mailbox stay hidden until OPENHACK_ACCOUNT=1: the hosted side is not live yet. */
/** Only a settings file that is not readable JSON stops OpenHack; the message says which file and both ways out. */
const invalidSettings = (home: string) => `Saved OpenHack settings are invalid. Fix ${join(home, "settings.json")}, or delete it to start again with the default settings.`;
export function accountEnabled(env: NodeJS.ProcessEnv = process.env): boolean {
  return env.OPENHACK_ACCOUNT?.trim() === "1";
}
import type { ChatAsk } from "../shared/chat";
import { atomicJson, dataHome, isMissing, privateDirectory, processLock, readRegular, regularDirectory } from "./files";

export interface WorkspaceOptions {
  home?: string;
  clientFactory?: (settings: Settings, credentials: ApiCredentials) => AgentClient;
  /** Lists a provider's models; tests pass a fake so they never reach a provider. */
  listModels?: typeof listProviderModels;
  /** Checks an endpoint key directly where its model list is public (OpenRouter). Off when listModels is faked. */
  checkEndpointKey?: typeof checkEndpointKey;
  /** Overrides for the pentest harness (tests use a fake harness). */
  pentests?: Partial<Omit<PentestsOptions, "home">>;
  /** Overrides for the OpenHack account (tests use a fake app). Giving them turns the account on. */
  account?: Omit<AccountOptions, "home">;
  /** Scan-limit overrides merged over the computed limits; tests use it to shorten retry delays. */
  limitsOverride?: Partial<ScanLimits>;
}
interface ActiveScan { report: Report; abort: AbortController; control: ScanControl; done: Promise<Report> }

/** Shared local scanner service. Reports persist independently of the dashboard process. */
export class LocalWorkspace {
  readonly home: string;
  private active = new Map<string, ActiveScan>();
  private completions = new Map<string, Promise<Report>>();
  private readonly clientFactory: (settings: Settings, credentials: ApiCredentials) => AgentClient;
  private readonly checkProvider: boolean;
  private readonly limitsOverride?: Partial<ScanLimits>;
  private readonly modelLister: typeof listProviderModels;
  private readonly checkEndpointKey?: typeof checkEndpointKey;
  private operations: Promise<unknown> = Promise.resolve();
  private closing = false;

  get activeScanCount(): number { return this.active.size + (this.pentests?.activeCount ?? 0); }

  private readonly chats: LocalChats;
  /** Pentests run the Python pentest harness; they use the OpenAI API key and OpenAI model from settings. */
  readonly pentests: LocalPentests;
  /** The optional OpenHack sign-in; it only unlocks hosted extras such as pentest inbox addresses. */
  /** The optional OpenHack account: off unless OPENHACK_ACCOUNT=1 (its hosted mailbox is not live yet). */
  readonly account?: OpenHackAccount;

  constructor(options: WorkspaceOptions = {}) {
    this.home = dataHome(options.home);
    this.clientFactory = options.clientFactory ?? createClient;
    this.checkProvider = !options.clientFactory;
    this.limitsOverride = options.limitsOverride;
    this.modelLister = options.listModels ?? listProviderModels;
    this.checkEndpointKey = options.checkEndpointKey ?? (options.listModels ? undefined : checkEndpointKey);
    if (options.account || accountEnabled()) this.account = new OpenHackAccount({ home: this.home, ...options.account });
    const account = this.account;
    this.pentests = new LocalPentests({
      home: this.home,
      model: choice => this.pentestModel(choice),
      ...(account ? { mailbox: (count: number, label: string) => account.requestMailbox(count, label) } : {}),
      defaults: async () => (await this.getConfiguration()).pentestDefaults,
      ...options.pentests,
    });
    this.chats = new LocalChats({
      home: this.home,
      client: (provider, model) => this.chatClient(provider, model),
      actions: {
        listScans: () => this.listScans(),
        getScan: id => this.getScan(id),
        startScan: input => this.startScan(input),
        resumeScan: id => this.resumeScan(id),
        cancelScan: id => this.cancelScan(id),
        listFindings: () => this.listFindings(),
        getFinding: (scanId, findingId) => this.getFinding(scanId, findingId),
        updateFinding: (scanId, findingId, patch) => this.updateFinding(scanId, findingId, patch),
        getSettings: () => this.getSettings(),
        updateSettings: patch => this.updateSettings(patch),
        refreshProviders: () => this.refreshProviders(),
        listModels: provider => this.listModels(provider),
        pentests: this.pentests,
      },
    });
  }
  /** Scan settings with the chosen provider and model (else that provider's saved model). */
  /**
   * A custom endpoint that cannot list its models has none until the person types one. Says so by
   * name, instead of the settings check below refusing an empty model as invalid request data.
   */
  private requireModel(provider: ProviderRef, model: string | undefined, settings: Pick<Settings, "customEndpoints">): void {
    if (model?.trim()) return;
    throw new Error(`${providerLabel(provider, settings.customEndpoints ?? [])} requires a model. Enter its model ID in Settings, under Providers.`);
  }
  private async chatClient(providerRaw: ChatAsk["provider"], model?: string) {
    const provider = providerRaw as ProviderRef;
    if (this.closing) throw new Error("The scanner is shutting down.");
    const current = await this.getConfiguration();
    const switched = provider !== current.provider;
    const chosen = model ?? (switched ? await this.modelFor(provider, current) : current.model);
    // Reasoning effort belongs to the configured provider's model; drop it for any other.
    const keepReasoning = !switched && chosen === current.model;
    this.requireModel(provider, chosen, current);
    const settings = settingsSchema.parse({...current, provider, model: chosen, ...(keepReasoning ? {} : {reasoning: undefined})});
    const credentials = await readCredentials(this.home);
    if (this.checkProvider) await requireProvider(settings.provider, credentials, settings.customEndpoints ?? []);
    return {client: this.clientFactory(settings, effectiveCredentials(credentials)), settings};
  }
  /** The endpoint a custom provider ref points to, from the current settings. */
  private endpointForRef(ref: ProviderRef, settings: Settings): CustomEndpoint | undefined {
    return isCustomRef(ref) ? settings.customEndpoints?.find(e => e.id === customRefId(ref)) : undefined;
  }
  /** The saved key slot for a provider ref: the ref itself for the API providers, custom:<id> for endpoints. */
  private keyForRef(ref: ProviderRef, credentials: ApiCredentials): string | undefined {
    if (ref === "openai" || ref === "anthropic" || ref === "morph" || ref === "silkcompute") return credentials[ref];
    if (isCustomRef(ref)) return credentials[customKeyName(customRefId(ref))];
    return undefined;
  }
  /** A provider's saved model, else the first model it lists (live), else the built-in default. */
  private async modelFor(provider: ProviderRef, current: Settings): Promise<string> {
    return current.models?.[provider] ?? await this.defaultModelFor(provider, current);
  }
  private async defaultModelFor(provider: ProviderRef, settings?: Settings): Promise<string> {
    if (!this.checkProvider) return isCustomRef(provider) ? "" : defaultModel(provider);
    const listed = await this.listModels(provider, false, settings).catch(() => []);
    return listed[0]?.id ?? (isCustomRef(provider) ? "" : defaultModel(provider));
  }
  private modelCache = new Map<ProviderRef, {expires: number; pending: Promise<ProviderModel[]>}>();
  /** Live model list for a provider (API, or the signed-in CLI), cached for five minutes. */
  async listModels(provider: ProviderRef, refresh = false, settings?: Settings): Promise<ProviderModel[]> {
    const cached = this.modelCache.get(provider);
    if (!refresh && cached && cached.expires > Date.now()) return cached.pending;
    const credentials = effectiveCredentials(await readCredentials(this.home));
    const key = this.keyForRef(provider, credentials);
    const endpoint = this.endpointForRef(provider, settings ?? await this.getConfiguration());
    const pending = this.modelLister(provider, {key, endpoint});
    this.modelCache.set(provider, {expires: Date.now() + 5 * 60_000, pending});
    pending.catch(() => { if (this.modelCache.get(provider)?.pending === pending) this.modelCache.delete(provider); });
    return pending;
  }
  /**
   * The model pentests run on: the default provider when it can run them (OpenAI,
   * Anthropic, Morph, Silk Compute or a custom endpoint), else the first of those that is connected.
   */
  private async pentestModel(choice?: {provider: string; name: string}): Promise<PentestModel> {
    const settings = await this.getConfiguration();
    const saved = await readCredentials(this.home);
    const credentials = effectiveCredentials(saved);
    const endpoints = settings.customEndpoints ?? [];
    const statuses = await providerStatuses(false, saved, endpoints);
    const ready = (ref: ProviderRef) => !!statuses.find(status => status.id === ref)?.ready;
    const supported: ProviderRef[] = ["openai", "anthropic", "morph", "silkcompute", ...endpoints.map(e => customRef(e.id))];
    const candidates = supported.filter((ref) => canRunPentests(ref, endpoints));
    let provider: ProviderRef | undefined;
    let model: string | undefined;
    if (choice) {
      // A pentest's own model: used as chosen, never swapped for another behind the user's back.
      const ref = choice.provider as ProviderRef;
      const name = providerLabel(ref, endpoints);
      if (!supported.includes(ref)) return {ok: false, detail: `This pentest runs on ${name}, which is no longer set up. Set it up again in Settings, or start a new pentest with another model.`};
      if (!candidates.includes(ref)) return {ok: false, detail: `${name} is unavailable for pentests. Choose a different provider.`};
      if (!ready(ref)) return {ok: false, detail: `This pentest runs on ${name}, which is not connected. Connect it in Settings.`};
      provider = ref;
      model = choice.name;
    } else {
      provider = candidates.includes(settings.provider) && ready(settings.provider) ? settings.provider : candidates.find(ready);
      if (!provider) return {ok: false, detail: "Connect OpenAI, Anthropic, Morph, Silk Compute or a supported custom endpoint in Settings to run pentests."};
      model = settings.models?.[provider] ?? (provider === settings.provider ? settings.model : undefined) ?? await this.defaultModelFor(provider, settings);
    }
    if (!model) return {ok: false, detail: "Choose a model for the endpoint in Settings."};
    if (provider === "openai") {
      // Opt-in for organizations approved for OpenAI's Daybreak program (e.g. daybreak_blue): an explicit
      // program fails for organizations without it, so it is never sent unless this is set.
      const program = process.env.OPENHACK_OPENAI_CYBER_PROGRAM?.trim();
      const accessProgram = program && /^[a-z_]{1,40}$/.test(program) ? program : undefined;
      return {ok: true, label: "the OpenAI API", ref: provider, model, api: "responses", key: credentials.openai!, reasoningEffort: "high", ...(accessProgram ? {accessProgram} : {})};
    }
    if (provider === "anthropic") {
      // The engine reaches Anthropic through its OpenAI-compatible Chat Completions endpoint. That layer
      // ignores reasoning_effort (thinking is on by default on Claude 5+), so none is sent; the engine's
      // chat_completions adapter already falls back to an in-prompt schema when structured output is refused.
      return {ok: true, label: "the Anthropic API", ref: provider, model, api: "chat_completions", baseUrl: ANTHROPIC_BASE_URL, key: credentials.anthropic!};
    }
    if (provider === "morph") {
      // Morph publishes its prices, so the spend limit applies to every Morph model.
      const prices = await morphCatalog().then(catalog => morphPrices(catalog, model)).catch(() => undefined);
      return {ok: true, label: "Morph", ref: provider, model, api: "chat_completions", baseUrl: MORPH_BASE_URL, key: credentials.morph!, ...(prices ? {prices} : {})};
    }
    if (provider === "silkcompute") {
      const prices = await silkComputePrices(credentials.silkcompute, model);
      return {ok: true, label: "Silk Compute", ref: provider, model, api: "chat_completions", baseUrl: SILKCOMPUTE_BASE_URL, key: credentials.silkcompute!, ...(prices ? {prices} : {})};
    }
    const endpoint = endpoints.find(e => e.id === customRefId(provider))!;
    return {
      ok: true, label: endpoint.name, ref: provider, model, api: endpoint.api, baseUrl: endpoint.baseUrl, key: credentials[customKeyName(endpoint.id)] ?? "",
      ...(endpoint.auth === "header" ? {authHeader: endpoint.header} : {}), ...(endpoint.auth === "none" ? {noAuth: true} : {}),
    };
  }
  listChats() { return this.chats.list(); }
  getChat(id: string) { return this.chats.get(id); }
  createChat(input: ChatAsk) { return this.chats.create(input); }
  sendChatMessage(id: string, input: ChatAsk) { return this.chats.send(id, input); }
  decideChatAction(id: string, actionId: string, input: unknown) { return this.chats.decide(id, actionId, input); }
  stopChat(id: string) { return this.chats.stop(id); }
  deleteChat(id: string) { return this.chats.remove(id); }
  private exclusive<T>(operation: () => Promise<T>): Promise<T> {
    const next = this.operations.then(operation, operation);
    this.operations = next.catch(() => {});
    return next;
  }
  async getConfiguration(): Promise<Settings> {
    let persisted: unknown = {};
    try {
      await regularDirectory(this.home);
      const text = await readRegular(join(this.home, "settings.json"), 64 * 1024);
      try { persisted = JSON.parse(text); }
      catch { throw new Error(invalidSettings(this.home)); }
    }
    catch (error) { if (!isMissing(error)) throw error; }
    const reasoning = reasoningEfforts.find(value => value === process.env.OPENAI_REASONING_EFFORT);
    if (!persisted || typeof persisted !== "object" || Array.isArray(persisted)) throw new Error(invalidSettings(this.home));
    const raw: Record<string, unknown> = {...persisted};
    // An early build had one custom endpoint: a `custom` block, provider `custom`, and its model under `custom`.
    const legacyCustom = raw.custom as { name?: string; baseUrl?: string; api?: string; auth?: string; header?: string } | undefined;
    delete raw.custom;
    const legacyRef = `custom:${LEGACY_CUSTOM_ID}`;
    // Checked once: an early endpoint that no longer parses is left out instead of failing every attempt below.
    const legacyEndpoint = customEndpointSchema.safeParse({ id: LEGACY_CUSTOM_ID, name: legacyCustom?.name, baseUrl: legacyCustom?.baseUrl, api: legacyCustom?.api === "responses" ? "responses" : "chat_completions", auth: ["bearer", "header", "none"].includes(legacyCustom?.auth ?? "") ? legacyCustom?.auth : "bearer", header: legacyCustom?.header ?? "" }).data;
    // Without a usable endpoint the old provider cannot be carried over; it is then left out like any other it does not know.
    if (raw.provider === "custom" && legacyEndpoint) raw.provider = legacyRef;
    if (raw.models && typeof raw.models === "object" && !Array.isArray(raw.models) && "custom" in raw.models) {
      const { custom, ...rest } = raw.models as Record<string, unknown>;
      raw.models = {[legacyRef]: custom, ...rest};
    }
    // A settings file from another version can hold a setting this one does not know, or a value outside
    // today's limits. Each setting is read on its own: one that does not fit is left out and its default
    // used, so an old file never stops OpenHack from starting.
    const saved: z.infer<typeof settingsPatchSchema> = {};
    const ignored: string[] = [];
    const fields = settingsPatchSchema.shape as Record<string, z.ZodType>;
    for (const [key, value] of Object.entries(raw)) {
      const parsed = fields[key]?.safeParse(value);
      if (parsed?.success) (saved as Record<string, unknown>)[key] = parsed.data;
      else ignored.push(key);
    }
    if (ignored.length) this.warnIgnoredSettings(ignored);
    // A model was saved for its provider. When that provider cannot be loaded, the model goes with it
    // instead of being handed to the default provider.
    if (ignored.includes("provider")) delete saved.model;
    // Settings saved before the scan limits existed carry the old default of 4 agents, written by
    // OpenHack rather than chosen: they move to the new ceiling.
    if (saved.maxScanUsd === undefined && saved.workers === 4) saved.workers = 32;
    const build = (from: z.infer<typeof settingsPatchSchema>) => {
      const provider: ProviderRef = from.provider ?? "openai";
      const defaults: Settings = {provider, model: isCustomRef(provider) ? "" : defaultModel(provider), workers: 32, maxScanUsd: DEFAULT_SCAN_USD, steps: 20, context: "", port: 6969, reasoning: provider === "openai" ? reasoning : undefined};
      const merged = {...defaults, ...from};
      // Older settings had one model; it belongs to the saved provider.
      const models = {[merged.provider]: merged.model, ...merged.models};
      // The early single `custom` endpoint becomes the first saved endpoint.
      const customEndpoints = (merged.customEndpoints ?? (legacyEndpoint ? [legacyEndpoint] : undefined))?.map(endpoint =>
        endpoint.name === "OpenCode Go" && isOpenCodeGoEndpoint(endpoint.baseUrl) ? { ...endpoint, name: "OpenCode" } : endpoint);
      return settingsSchema.safeParse({...merged, models, model: models[merged.provider] ?? merged.model, reasoning: merged.reasoning ?? undefined, customEndpoints});
    };
    const settings = build(saved);
    if (settings.success) return settings.data;
    // What was saved does not fit together (a custom provider with no model, an endpoint that no longer
    // parses): keep the plain settings and return to the default provider.
    const { provider: _provider, model: _model, models: _models, customEndpoints: _endpoints, ...plain } = saved;
    this.warnIgnoredSettings(["provider"]);
    const fallback = build(plain);
    if (fallback.success) return fallback.data;
    // Nothing saved could be used; the defaults always can.
    return settingsSchema.parse({provider: "openai", model: defaultModel("openai"), models: {openai: defaultModel("openai")}, workers: 32, maxScanUsd: DEFAULT_SCAN_USD, steps: 20, context: "", port: 6969});
  }
  private warnedSettings = new Set<string>();
  /** Says once which saved settings were left out; the file itself is not changed until settings are next saved. */
  private warnIgnoredSettings(keys: string[]): void {
    const fresh = keys.filter(key => !this.warnedSettings.has(key));
    if (!fresh.length) return;
    for (const key of fresh) this.warnedSettings.add(key);
    // Only OpenHack's own setting names are printed. A name it does not know is the file's content, so it is counted, not shown.
    const known = fresh.filter(key => key in settingsPatchSchema.shape);
    const unknown = fresh.length - known.length;
    const parts = [...(known.length ? [`could not use the saved ${known.join(", ")} and used the default`] : []), ...(unknown ? [`left out ${unknown} saved setting${unknown === 1 ? "" : "s"} this version does not have`] : [])];
    console.error(`OpenHack ${parts.join(", and ")}. Check Settings.`);
  }
  async getSettings(): Promise<SettingsView> { return this.settingsView(await this.getConfiguration()); }
  async updateSettings(patch: z.infer<typeof settingsPatchSchema>): Promise<SettingsView> {
    const valid = settingsPatchSchema.parse(patch);
    await privateDirectory(this.home);
    const release = await processLock(join(this.home, "settings.lock"));
    try {
      const current = await this.getConfiguration();
      const switched = valid.provider !== undefined && valid.provider !== current.provider;
      const provider = valid.provider ?? current.provider;
      const models = {...current.models, ...valid.models};
      // The default provider's model is `model`; each provider keeps its own in `models`.
      const customEndpoints = valid.customEndpoints ?? current.customEndpoints ?? [];
      const model = valid.model ?? models[provider] ?? (switched ? await this.defaultModelFor(provider, {...current, customEndpoints}) : current.model);
      this.requireModel(provider, model, {customEndpoints});
      models[provider] = model;
      const merged = {...current, ...(switched ? {reasoning: undefined} : {}), ...valid, provider, model, models, customEndpoints};
      // A changed set of endpoints re-lists their models.
      if (valid.customEndpoints !== undefined) for (const [key] of this.modelCache) if (isCustomRef(key)) this.modelCache.delete(key);
      const settings = settingsSchema.parse({...merged, reasoning: merged.reasoning ?? undefined});
      await atomicJson(join(this.home, "settings.json"), {...settings, reasoning: settings.reasoning ?? null}, { durable: true });
      return this.settingsView(settings);
    } finally { await release(); }
  }
  private async settingsView(settings: Settings): Promise<SettingsView> {
    const credentials = await readCredentials(this.home);
    const effective = effectiveCredentials(credentials);
    const apiKeyConfigured = (settings.provider === "openai" || settings.provider === "anthropic" || settings.provider === "morph" || settings.provider === "silkcompute") && !!effective[settings.provider];
    return {...settings, home: this.home, apiKeyConfigured, providers: await providerStatuses(false, credentials, settings.customEndpoints ?? [])};
  }
  /**
   * Checks a key before it is saved by listing the provider's models with it.
   * Only a key the provider refuses fails (KeyRejectedError); a provider that
   * cannot be reached or cannot list models is not proof the key is bad.
   */
  async verifyCredential(provider: CredentialProvider, key: string): Promise<void> {
    const endpoint = this.endpointForRef(provider as ProviderRef, await this.getConfiguration());
    if (isCustomRef(provider) && (!endpoint || endpoint.auth === "none")) return;
    try { await this.modelLister(provider as ProviderRef, {key, endpoint}); }
    catch (failure) { if (failure instanceof KeyRejectedError) throw failure; }
    // A public model list (OpenRouter) says nothing about the key: check it where the provider can.
    if (endpoint && this.checkEndpointKey) await this.checkEndpointKey(endpoint, key);
  }
  async configureCredential(provider: CredentialProvider, key: string): Promise<SettingsView> {
    await saveCredential(this.home, provider, key);
    this.modelCache.delete(provider);
    return this.getSettings();
  }
  async removeCredential(provider: CredentialProvider): Promise<SettingsView> {
    await deleteSavedCredential(this.home, provider);
    this.modelCache.delete(provider);
    return this.getSettings();
  }
  async refreshProviders() {
    return providerStatuses(true, await readCredentials(this.home), (await this.getConfiguration()).customEndpoints ?? []);
  }
  private async visible(report: Report, store: Store): Promise<Report> {
    const local = this.active.get(report.id);
    if (local) return structuredClone(local.report);
    if (report.state === "running" && !(await store.isRunning(report.id))) {
      return {...report, state: "cancelled", phase: "Scan interrupted", error: "The scan process stopped. Resume to retry unfinished work."};
    }
    return report;
  }
  /** Only a folder scanned before is a project, so no other path can be read or written here. */
  private async projectStore(root: string): Promise<Store> {
    const store = (await projectStores(this.home)).find(item => item.root === root);
    if (!store) throw new Error("Project not found.");
    return store;
  }
  async getProjectSettings(root: string): Promise<ProjectSettings> {
    return (await this.projectStore(root)).settings();
  }
  async updateProjectSettings(root: string, settings: ProjectSettings): Promise<ProjectSettings> {
    return (await this.projectStore(root)).saveSettings(settings);
  }
  private readonly hosts = new Map<string, {at: number; host: ReturnType<typeof repositoryHost>}>();
  /** Where each project's repository is hosted, by folder. Kept for a minute: the dashboard asks with every refresh. */
  async repositoryHosts(roots: string[]): Promise<Record<string, RepositoryHost>> {
    const found = await Promise.all([...new Set(roots)].map(async root => {
      let known = this.hosts.get(root);
      if (!known || Date.now() - known.at > 60_000) this.hosts.set(root, known = {at: Date.now(), host: repositoryHost(root)});
      return [root, await known.host] as const;
    }));
    return Object.fromEntries(found.flatMap(([root, host]) => host ? [[root, host]] : []));
  }
  async listScans(root?: string): Promise<Report[]> {
    const stores = root ? [new Store(await realpath(root), this.home)] : await projectStores(this.home);
    const groups = await Promise.all(stores.map(async store => Promise.all((await store.history()).map(report => this.visible(report, store)))));
    return groups.flat().sort((a, b) => b.startedAt.localeCompare(a.startedAt));
  }
  async getScan(id: string): Promise<Report> {
    const active = this.active.get(id);
    if (active) return structuredClone(active.report);
    const report = (await this.listScans()).find(scan => scan.id === id);
    if (!report) throw new Error(`Scan ${id} not found.`);
    return report;
  }
  async listFindings(root?: string): Promise<FindingRecord[]> {
    const latest = new Map<string, Report>();
    const reports = await this.listScans(root);
    // Running scans are excluded: the council can still reject their candidates.
    // Keep the previous finished findings visible until a new scan completes.
    const settled = reports.filter(report => report.state !== "running");
    for (const report of settled) if (!latest.has(report.root) && (report.state === "complete" || report.findings.length > 0)) latest.set(report.root, report);
    for (const report of settled) if (!latest.has(report.root)) latest.set(report.root, report);
    const groups = await Promise.all([...latest.values()].map(async report => {
      const triage = await new Store(report.root, this.home).triage();
      return report.findings.map(finding => ({...finding, ...stateFor(finding.id, triage), key: `${report.id}:${finding.id}`, scanId: report.id, project: report.project, root: report.root}));
    }));
    return groups.flat();
  }
  async listScanFindings(scanId: string): Promise<FindingRecord[]> {
    const report = await this.getScan(scanId);
    const triage = await new Store(report.root, this.home).triage();
    return report.findings.map(finding => ({...finding, ...stateFor(finding.id, triage), key: `${report.id}:${finding.id}`, scanId: report.id, project: report.project, root: report.root}));
  }
  /** Every saved scan with its findings and their triage, for the history export. */
  async scanHistory(): Promise<ScanHistoryEntry[]> {
    const reports = await this.listScans();
    const triage = new Map<string, Promise<TriageMap>>();
    for (const report of reports) if (!triage.has(report.root)) triage.set(report.root, new Store(report.root, this.home).triage());
    return Promise.all(reports.map(async report => {
      const saved = await triage.get(report.root)!;
      return { scan: report, findings: report.findings.map(finding => ({...finding, ...stateFor(finding.id, saved), key: `${report.id}:${finding.id}`, scanId: report.id, project: report.project, root: report.root})) };
    }));
  }
  async getFinding(scanId: string, findingId: string): Promise<FindingRecord> {
    const report = await this.getScan(scanId), finding = report.findings.find(item => item.id === findingId)
      ?? report.findings.flatMap(item => item.duplicateReports ?? []).find(item => item.id === findingId);
    if (!finding) throw new Error(`Finding ${findingId} not found.`);
    const triage = await new Store(report.root, this.home).triage();
    return {...finding, ...stateFor(findingId, triage), key: `${scanId}:${findingId}`, scanId, project: report.project, root: report.root};
  }
  async updateFinding(scanId: string, findingId: string, patch: TriagePatch): Promise<FindingRecord> {
    const valid = triagePatchSchema.parse(patch), report = await this.getScan(scanId);
    const finding = report.findings.find(item => item.id === findingId)
      ?? report.findings.flatMap(item => item.duplicateReports ?? []).find(item => item.id === findingId);
    if (!finding) throw new Error(`Finding ${findingId} not found.`);
    const triage = await new Store(report.root, this.home).update([findingId], valid);
    return {...finding, ...stateFor(findingId, triage), key: `${scanId}:${findingId}`, scanId, project: report.project, root: report.root};
  }
  async startScan(input: StartScanInput): Promise<Report> {
    const valid = startScanSchema.parse(input);
    return this.exclusive(async () => {
      if (this.closing) throw new Error("The scanner is shutting down.");
      const root = await realpath(resolve(valid.path)).catch((error: NodeJS.ErrnoException) => {
        if (error.code === "ENOENT" || error.code === "ENOTDIR") throw new Error(`No folder at ${valid.path}.`);
        if (error.code === "EACCES" || error.code === "EPERM") throw new Error(`OpenHack can't read ${valid.path}.`);
        throw error;
      });
      if (!(await stat(root)).isDirectory()) throw new Error("Scan path must be a directory.");
      const current = await this.getConfiguration();
      const switched = valid.provider !== undefined && valid.provider !== current.provider;
      const {fallback, roleModels, ...scanOptions} = valid;
      const merged = {...current, ...(switched ? {model: await this.modelFor(valid.provider!, current), reasoning: undefined} : {}), ...scanOptions};
      this.requireModel(merged.provider, merged.model, merged);
      const settings = settingsSchema.parse({...merged, reasoning: merged.reasoning ?? undefined});
      if (fallback && fallback.provider === settings.provider && fallback.model === settings.model) throw new Error("Choose a different fallback model or provider.");
      if (fallback) this.requireModel(fallback.provider, fallback.model, settings);
      const credentials = await readCredentials(this.home);
      if (fallback && this.checkProvider) await requireProvider(fallback.provider, credentials, settings.customEndpoints ?? []);
      const clients = await this.scanClients(settings, roleModels, credentials);
      const report = newReport(root, settings.model);
      report.provider = settings.provider;
      report.fallback = fallback;
      report.roleModels = roleModels;
      const store = new Store(root, this.home);
      // Instructions given for this scan alone replace the saved ones, the project's included.
      const project = valid.context === undefined ? (await store.settings()).context.trim() : "";
      const context = project ? [settings.context.trim(), `About this project:\n${project}`].filter(Boolean).join("\n\n") : settings.context;
      initializeExecution(report, {...settings, context});
      await store.save(report);
      this.launch(report, settings, clients.client, await this.scanLimits(settings, roleModels), false, clients.roleClients);
      return structuredClone(report);
    });
  }
  async resumeScan(id: string, options: {steps?: number; auto?: boolean; attempts?: number; fallback?: boolean} = {}): Promise<Report> {
    const valid = z.object({steps: z.number().int().min(1).max(30).optional(), auto: z.boolean().optional(), attempts: z.number().int().nonnegative().optional(), fallback: z.boolean().optional()}).strict().parse(options);
    return this.exclusive(async () => {
      if (this.closing) throw new Error("The scanner is shutting down.");
      if (this.active.has(id)) throw new Error("This scan is already running.");
      const report = await this.getScan(id), store = new Store(report.root, this.home);
      if (await store.isRunning(id)) throw new Error("This scan is running in another process.");
      if (report.state === "complete") throw new Error("This scan is already complete. Start a new scan to review changes.");
      if (!report.execution || report.execution.planVersion !== 2) throw new Error("This scan has no resumable checkpoint. Start a new scan.");
      if (valid.fallback && (!report.fallback || report.fallbackUsed || report.state !== "partial" || coverageSummary(report).guardrail === 0)) throw new Error("No model guardrail fallback is available for this scan.");
      const settings = settingsSchema.parse({...await this.getConfiguration(), ...report.execution, context: "", provider: report.provider ?? "openai", model: report.model, reasoning: report.execution.reasoning, steps: valid.steps ?? report.execution.steps});
      // `context` above is unused: a resumed scan reads the instructions saved with it, which can be longer than a setting.
      const credentials = await readCredentials(this.home);
      // The fallback takes over source review only. Every other role keeps the provider the user chose for it.
      const roleModels = activeRoleModels({...report, fallbackUsed: valid.fallback || report.fallbackUsed});
      const clients = await this.scanClients(settings, roleModels, credentials);
      if (valid.fallback) report.fallbackUsed = true;
      report.execution.steps = settings.steps;
      // An automatic resume carries the running attempt count; a manual one is a fresh decision, so the budget resets.
      // The fallback starts without the user, so it stays inside the allowance the scan already has.
      const automatic = valid.auto === true || valid.fallback === true;
      if (!valid.fallback) report.autoResumeAttempts = valid.auto ? valid.attempts : 0;
      if (!automatic) report.autoResumeSpentUsd = 0;
      report.state = "running"; report.phase = valid.fallback ? "Resuming with fallback model" : valid.auto ? `Auto-resuming scan · attempt ${valid.attempts}/${AUTO_RESUME_LIMIT}` : "Resuming scan"; report.finishedAt = undefined; report.error = undefined; report.paused = undefined; report.providerWait = undefined;
      this.launch(report, settings, clients.client, {...await this.scanLimits(settings, roleModels), autoResume: automatic}, automatic, clients.roleClients);
      return structuredClone(report);
    });
  }
  private async scanClients(settings: Settings, roleModels: ScanRoleModels | undefined, credentials: ApiCredentials) {
    if (this.checkProvider) await requireProvider(settings.provider, credentials, settings.customEndpoints ?? []);
    const saved = effectiveCredentials(credentials);
    const client = this.clientFactory(settings, saved);
    const roleClients: Partial<Record<ScanRole, AgentClient>> = {};
    for (const role of scanRoles) {
      const choice = roleModels?.[role];
      if (!choice) continue;
      this.requireModel(choice.provider, choice.model, settings);
      if (this.checkProvider) await requireProvider(choice.provider, credentials, settings.customEndpoints ?? []);
      roleClients[role] = this.clientFactory({...settings, ...choice,
        reasoning: choice.provider === settings.provider && choice.model === settings.model ? settings.reasoning : undefined}, saved);
    }
    return {client, roleClients};
  }
  /**
   * The ceilings a scan runs under: Codex and Claude Code run a program per agent, so they
   * get at most 8 at once; the spend limit applies where the model's prices are known.
   */
  private async scanLimits(settings: Settings, roleModels?: ScanRoleModels): Promise<ScanLimits> {
    const choices = [{provider: settings.provider, model: settings.model}, ...scanRoles.flatMap(role => roleModels?.[role] ? [roleModels[role]!] : [])];
    const cli = choices.some(choice => choice.provider === "codex" || choice.provider === "claude-code");
    const catalog = choices.some(choice => choice.provider === "morph")
      ? (this.checkProvider ? morphCatalog().catch(() => []) : Promise.resolve([])) : undefined;
    const priceCache = new Map<string, Promise<ScanLimits["prices"]>>();
    const priceFor = (provider: ProviderRef, model: string) => {
      const key = `${provider}\0${model}`;
      if (!priceCache.has(key)) priceCache.set(key, provider === "morph" ? catalog!.then(items => morphPrices(items, model))
        : provider === "silkcompute" ? readCredentials(this.home).then(saved => silkComputePrices(effectiveCredentials(saved).silkcompute, model))
        : provider === "codex" || provider === "claude-code" ? Promise.resolve(undefined)
        : this.pentests.priceFor(model));
      return priceCache.get(key)!;
    };
    const prices = await priceFor(settings.provider, settings.model);
    const rolePrices: ScanLimits["rolePrices"] = {};
    for (const role of scanRoles) {
      const choice = roleModels?.[role];
      if (choice) rolePrices[role] = await priceFor(choice.provider, choice.model);
    }
    return {...(cli ? {maxConcurrent: 8} : {}), spendUsd: settings.maxScanUsd ?? DEFAULT_SCAN_USD, ...(prices ? {prices} : {}), rolePrices, ...this.limitsOverride};
  }
  private launch(report: Report, settings: Settings, client: AgentClient, limits: ScanLimits = {}, automatic = false, roleClients?: Partial<Record<ScanRole, AgentClient>>): void {
    const abort = new AbortController(), control = new ScanControl();
    const store = new Store(report.root, this.home);
    const entry: ActiveScan = {report, abort, control, done: Promise.resolve(report)};
    this.active.set(report.id, entry);
    entry.done = scan({report, store, client, roleClients, signal: abort.signal, control, ...settings, limits, onChange() {}})
      .catch(error => {
        // Lock acquisition can fail before the scanner's own error handler. Never overwrite another owner's report.
        report.state = "failed"; report.phase = "Scan could not start";
        report.error = error instanceof Error ? error.message : "Scan failed.";
        throw error;
      })
      .finally(() => { this.active.delete(report.id); });
    // One completion follows every automatic retry. The CLI must not shut down after the first partial run.
    if (!automatic || !this.completions.has(report.id)) {
      const completion = this.completeScan(entry);
      this.completions.set(report.id, completion);
      // Background failures are observed even when a dashboard caller does not await the scan.
      const clear = () => { if (this.completions.get(report.id) === completion) this.completions.delete(report.id); };
      void completion.then(clear, clear);
    }
  }
  /**
   * After a scan settles, resume it automatically when it finished partial for a reason resuming can clear — a failed
   * agent, incomplete coverage or an unfinished duplicate comparison — but never a spend-limit pause, and never past
   * AUTO_RESUME_LIMIT attempts. Runs after launch() has cleared the active entry, so resumeScan can re-acquire the scan.
   */
  private async completeScan(initial: ActiveScan): Promise<Report> {
    let entry = initial;
    while (true) {
      const report = await entry.done;
      if (!this.closing && report.state === "partial" && !report.paused && report.fallback && !report.fallbackUsed && coverageSummary(report).guardrail > 0) {
        try {
          await this.resumeScan(report.id, {fallback: true});
          entry = this.active.get(report.id)!;
          continue;
        } catch {
          // A removed provider or another owner leaves the original partial result available.
          return report;
        }
      }
      if (this.closing || !shouldAutoResume(report)) return report;
      try {
        await this.resumeScan(report.id, {auto: true, attempts: (report.autoResumeAttempts ?? 0) + 1});
      } catch {
        // A manual resume, cancel or shutdown may have raced us. Leave the saved result in place.
        return report;
      }
      entry = this.active.get(report.id)!;
    }
  }
  async waitForScan(id: string): Promise<Report> {
    const completion = this.completions.get(id);
    return completion ? structuredClone(await completion) : this.getScan(id);
  }
  async cancelScan(id: string): Promise<Report> {
    const active = this.active.get(id);
    if (!active) {
      const report = await this.getScan(id);
      if (report.state === "running") throw new Error("This scan belongs to another process. Stop it from its original terminal.");
      throw new Error("This scan is not running.");
    }
    active.abort.abort(new Error("Scan cancelled by the user."));
    return structuredClone(await active.done);
  }
  async recheckScan(id: string): Promise<Report> {
    const active = this.active.get(id);
    if (active?.report.state === "running" && active.report.providerWait) {
      active.control.recheck();
      return structuredClone(active.report);
    }
    const report = await this.getScan(id);
    const store = new Store(report.root, this.home);
    if (report.state !== "running" || !report.providerWait || !(await store.isRunning(id))) {
      throw new Error("This scan is not waiting for a provider.");
    }
    await store.requestRecheck(id);
    return report;
  }
  async shutdown(): Promise<void> {
    this.closing = true;
    await this.operations;
    const entries = [...this.active.values()];
    for (const entry of entries) entry.abort.abort(new Error("Scanner shutting down."));
    await Promise.allSettled([...entries.map(entry => entry.done), this.chats.shutdown(), this.pentests.shutdown()]);
    this.account?.shutdown();
  }
}
