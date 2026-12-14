import { z } from "zod";
import { customEndpointsSchema, providerIds, isCustomRef, type ProviderRef, type ProviderStatus } from "./providers";
import { reasoningEfforts } from "../harnesses/code-scanning/openai";
import type { Finding, Report, Status } from "../harnesses/code-scanning/types";
export type { Finding, Report, Severity, Status } from "../harnesses/code-scanning/types";

const modelSchema = z.string().trim().min(1).max(200);
const providerRefSchema = z.string().refine(value => (providerIds as readonly string[]).includes(value) || isCustomRef(value), "Unknown provider.").transform(value => value as ProviderRef);
export const settingsSchema = z.object({
  provider: providerRefSchema,
  model: modelSchema,
  /** Each provider ref's own default model; `model` is the default provider's. */
  models: z.record(z.string(), modelSchema).optional(),
  /** Saved custom OpenAI-compatible endpoints; each is the provider ref `custom:<id>`. */
  customEndpoints: customEndpointsSchema.optional(),
  workers: z.number().int().min(1).max(32),
  steps: z.number().int().min(1).max(30),
  reasoning: z.enum(reasoningEfforts).optional(),
  context: z.string().max(12000),
  port: z.number().int().min(1).max(65535),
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
export const startScanSchema = settingsSchema.omit({port: true, models: true, customEndpoints: true, onboarding: true}).partial().extend({path: z.string().trim().min(1).max(4096)}).strict();
export type StartScanInput = z.infer<typeof startScanSchema>;
export const triagePatchSchema = z.object({status: z.enum(["open", "resolved", "dismissed"]).optional(), note: z.string().max(10000).optional()}).strict().refine(value => value.status !== undefined || value.note !== undefined, "Provide status or note.");
export type TriagePatch = z.infer<typeof triagePatchSchema>;
export interface FindingRecord extends Finding { key: string; scanId: string; project: string; root: string; status: Status; note: string; updatedAt: string }
export interface ScansResponse { scans: Report[] }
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
