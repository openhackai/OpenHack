import { constants } from "node:fs";
import { open } from "node:fs/promises";
import { join } from "node:path";
import { z } from "zod";
import { atomicJson, dataHome, isMissing, privateDirectory, processLock, regularDirectory } from "./files";
import { LEGACY_CUSTOM_ID } from "../shared/providers";

export const credentialProviders = ["openai", "anthropic", "morph", "silkcompute"] as const;
/** A key slot: one of the fixed API providers, or `custom:<endpoint id>`. */
export type CredentialProvider = typeof credentialProviders[number] | `custom:${string}`;
/** Saved keys, keyed by slot. Custom endpoints appear as `custom:<id>`. */
export type ApiCredentials = { openai?: string; anthropic?: string; morph?: string; silkcompute?: string } & Record<string, string | undefined>;
/** The environment variable that overrides each saved key. Custom endpoints have none. */
export const credentialVariables: Record<string, string> = { openai: "OPENAI_API_KEY", anthropic: "ANTHROPIC_API_KEY", morph: "MORPH_API_KEY", silkcompute: "SILK_API_KEY" };
const slotSchema = z.string().refine(value => (credentialProviders as readonly string[]).includes(value) || /^custom:[a-f0-9-]{36}$/.test(value), "Unknown credential slot.");
const keySchema = z.string().trim().min(1).max(8192).regex(/^[^\s\u0000-\u001f\u007f]+$/);
const slotName = (key: string) => (credentialProviders as readonly string[]).includes(key) || /^custom:[a-f0-9-]{36}$/.test(key);
const credentialsSchema = z.record(z.string(), keySchema);

/** For internal provider setup only. Never put this result in an API response, report, or log. */
export async function readCredentials(home?: string): Promise<ApiCredentials> {
  const directory = dataHome(home);
  try {
    await regularDirectory(directory);
    const file = await open(join(directory, "credentials.json"), constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
    try {
      const info = await file.stat();
      if (!info.isFile()) throw new Error("Saved credentials must be a regular file.");
      if (process.platform !== "win32" && (info.mode & 0o077) !== 0) throw new Error("Saved credentials must have owner-only permissions (chmod 600).");
      if (info.size > 20_000) throw new Error("Saved credentials file is invalid. Reconfigure your API connections.");
      const text = await file.readFile("utf8");
      try {
        const all = credentialsSchema.parse(JSON.parse(text));
        // The key of the early single custom endpoint moves to that endpoint's slot.
        const legacy = `custom:${LEGACY_CUSTOM_ID}`;
        if (all.custom && !all[legacy]) all[legacy] = all.custom;
        // Keep only recognised slots; an orphaned key is dropped, not fatal.
        return Object.fromEntries(Object.entries(all).filter(([key]) => slotName(key)));
      }
      catch { throw new Error("Saved credentials file is invalid. Reconfigure your API connections."); }
    } finally { await file.close(); }
  } catch (error) { if (isMissing(error)) return {}; throw error; }
}

/** A nonempty environment key wins without mutating either source. */
export function effectiveCredentials(saved: ApiCredentials = {}, env: NodeJS.ProcessEnv = process.env): ApiCredentials {
  return {
    ...saved,
    openai: env.OPENAI_API_KEY?.trim() || saved.openai,
    anthropic: env.ANTHROPIC_API_KEY?.trim() || saved.anthropic,
    morph: env.MORPH_API_KEY?.trim() || saved.morph,
    silkcompute: env.SILK_API_KEY?.trim() || saved.silkcompute,
  };
}

export async function saveCredential(home: string | undefined, provider: CredentialProvider, key: string): Promise<void> {
  slotSchema.parse(provider);
  const parsed = keySchema.safeParse(key);
  if (!parsed.success) throw new Error("Enter a nonempty API key without whitespace or control characters.");
  const directory = dataHome(home);
  await privateDirectory(directory);
  const release = await processLock(join(directory, "credentials.lock"));
  try {
    const credentials = await readCredentials(directory);
    await atomicJson(join(directory, "credentials.json"), {...credentials, [provider]: parsed.data}, { durable: true });
  } finally { await release(); }
}

export async function removeCredential(home: string | undefined, provider: CredentialProvider): Promise<void> {
  slotSchema.parse(provider);
  const directory = dataHome(home);
  await privateDirectory(directory);
  const release = await processLock(join(directory, "credentials.lock"));
  try {
    const credentials = await readCredentials(directory);
    delete credentials[provider];
    await atomicJson(join(directory, "credentials.json"), credentials, { durable: true });
  } finally { await release(); }
}
