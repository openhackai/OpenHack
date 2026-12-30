import { z } from "zod";
import { customEndpointsSchema, providerIds, isCustomRef, type ProviderRef, type ProviderStatus } from "./providers";
import { reasoningEfforts } from "../harnesses/code-scanning/openai";
import { scanRoleModelsSchema, type Finding, type Report, type Status } from "../harnesses/code-scanning/types";
export type { Finding, Report, Severity, Status } from "../harnesses/code-scanning/types";

const modelSchema = z.string().trim().min(1).max(200);
const providerRefSchema = z.string().refine(value => (providerIds as readonly string[]).includes(value) || isCustomRef(value), "Unknown provider.").transform(value => value as ProviderRef);
export const councilSetSchema = z.object({
  id: z.string().uuid(),
  name: z.string().trim().min(1).max(80),
  roleModels: scanRoleModelsSchema,
}).strict();
export const settingsSchema = z.object({
  provider: providerRefSchema,
  model: modelSchema,
  /** Each provider ref's own default model; `model` is the default provider's. */
  models: z.record(z.string(), modelSchema).optional(),
  /** Saved custom OpenAI-compatible endpoints; each is the provider ref `custom:<id>`. */
  customEndpoints: customEndpointsSchema.optional(),
  /** Named per-role model choices for new scans; omitted roles use that scan's primary model. */
  councilSets: z.array(councilSetSchema).max(20).optional(),
  /** The most agents a scan runs at once; the scanner starts only as many as it has work for. */
  workers: z.number().int().min(1).max(100),
  /** The most a scan may spend on the model per run, where the model's prices are known. */
  maxScanUsd: z.number().min(1).max(1000).optional(),
  steps: z.number().int().min(1).max(30),
  reasoning: z.enum(reasoningEfforts).optional(),
  context: z.string().max(12000),
  /** Limits a new pentest starts with; each pentest can change its own. Unset fields use the engine's defaults. */
  pentestDefaults: z.object({
    minutes: z.number().min(10).max(480).optional(),
    usd: z.number().min(0.1).max(2000).optional(),
    maxRequestsPerSecond: z.number().min(0.1).max(100).optional(),
    /** No longer set from Settings; kept so earlier saved settings still load. */
    reconMinutes: z.number().min(0).max(60).optional(),
    poc: z.enum(["required", "attach", "off"]).optional(),
  }).strict().optional(),
  port: z.number().int().min(1).max(65535),
  /** Lets new pentests target this machine or a private network unless the pentest's own rules say otherwise. Off by default. */
  allowLocalTargets: z.boolean().optional(),
  /** Whether OpenHack checks GitHub for a newer version on its own. Unset means yes. */
  updateCheck: z.boolean().optional(),
  /** Whether the anonymous install and update event is sent. Unset means yes. */
  telemetry: z.boolean().optional(),
  /**
   * First-run setup, kept with the workspace so it resumes after a reload and
   * shows only once. `done` is set when the first scan starts or setup is skipped.
   */
  onboarding: z.object({
    done: z.boolean().optional(),
    /** -1 is the welcome; 0–3 are provider, model, project and review. */
    step: z.number().int().min(-1).max(3).optional(),
    provider: providerRefSchema.optional(),
    path: z.string().max(4096).optional(),
  }).strict().optional(),
});
export type Settings = z.infer<typeof settingsSchema>;
export interface SettingsView extends Settings { home: string; apiKeyConfigured: boolean; providers: ProviderStatus[] }
export const settingsPatchSchema = settingsSchema.partial().extend({reasoning: z.enum(reasoningEfforts).nullable().optional()}).strict();
export const scanFallbackSchema = z.object({provider: providerRefSchema, model: modelSchema}).strict();
export const startScanSchema = settingsSchema.omit({port: true, models: true, customEndpoints: true, councilSets: true, onboarding: true, pentestDefaults: true, updateCheck: true, telemetry: true}).partial().extend({path: z.string().trim().min(1).max(4096), fallback: scanFallbackSchema.optional(), roleModels: scanRoleModelsSchema.optional()}).strict();
/** What one project keeps between scans, beside its reports. `context` is added to the system instructions of every scan of it. */
export const projectSettingsSchema = z.object({context: z.string().max(12000).default("")});
export type ProjectSettings = z.infer<typeof projectSettingsSchema>;
export const projectSettingsPatchSchema = z.object({root: z.string().min(1).max(4096), context: z.string().max(12000)}).strict();
export interface ProjectSettingsResponse { project: ProjectSettings }
export type StartScanInput = z.infer<typeof startScanSchema>;
export const triagePatchSchema = z.object({status: z.enum(["open", "resolved", "dismissed"]).optional(), note: z.string().max(10000).optional()}).strict().refine(value => value.status !== undefined || value.note !== undefined, "Provide status or note.");
export type TriagePatch = z.infer<typeof triagePatchSchema>;
export interface FindingRecord extends Finding { key: string; scanId: string; project: string; root: string; status: Status; note: string; updatedAt: string }
/** Services whose logo stands for a project, from its Git origin. */
export type RepositoryHost = "github" | "gitlab" | "bitbucket" | "azure" | "gitea" | "codeberg";
/** `hosts` is by project folder; one without a known origin is left out. */
export interface ScansResponse { scans: Report[]; hosts?: Record<string, RepositoryHost> }
export interface ScanResponse { scan: Report }
export interface FindingsResponse { findings: FindingRecord[] }
export interface SettingsResponse { settings: SettingsView }
export interface ErrorResponse { error: string }
export interface SourceEditor { id: string; name: string; icon?: string }
export interface EditorInventory { editors: SourceEditor[]; automatic: string | null }
export interface DirectoryEntry { name: string; path: string }
export interface DirectoryListing { path: string; parent: string | null; directories: DirectoryEntry[]; truncated: boolean }
/** `path` is null when the user cancels the native folder chooser. */
export interface DirectoryPickResponse { path: string | null }
