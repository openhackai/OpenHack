import { constants } from "node:fs";
import { open, unlink } from "node:fs/promises";
import { join } from "node:path";
import { z } from "zod";
import { atomicJson, dataHome, isMissing, privateDirectory, regularDirectory } from "./files";
import type { AccountView } from "../shared/account";

/**
 * The optional OpenHack account. OpenHack works without one; signing in only
 * unlocks services OpenHack hosts for the local app, today the mailbox that
 * gives a pentest its own inbox addresses.
 *
 * Sign-in is the OpenHack app's device flow: this process asks for a code, the
 * person approves it in their browser, and the app hands back a token for one
 * organization. The token is stored owner-only under the data folder and is
 * sent to the OpenHack app alone. It never goes to the dashboard page, a model,
 * a pentest sandbox, a report or a log.
 */

/** Where the OpenHack app is. OPENHACK_APP_URL points a development build at another one. */
export function accountBaseUrl(env: NodeJS.ProcessEnv = process.env): string {
  const raw = env.OPENHACK_APP_URL?.trim() || "https://app.openhack.com";
  let url: URL;
  try { url = new URL(raw); } catch { throw new Error("OPENHACK_APP_URL must be a URL."); }
  const local = ["localhost", "127.0.0.1", "[::1]"].includes(url.hostname);
  if (url.protocol !== "https:" && !(url.protocol === "http:" && local)) throw new Error("OPENHACK_APP_URL must use https.");
  return url.origin;
}

const savedSchema = z.object({
  /** The app that issued the token; it is never sent anywhere else. */
  baseUrl: z.string().url(),
  token: z.string().regex(/^openhack_[a-f0-9]{64}$/),
  email: z.string().max(320).optional(),
  name: z.string().max(200).optional(),
  organization: z.object({ id: z.string().max(64), name: z.string().max(255), slug: z.string().max(255).nullable() }).optional(),
  signedInAt: z.string(),
}).strict();
type Saved = z.infer<typeof savedSchema>;

/** Inbox addresses for one pentest run, and what reads their mail. Internal: the token is a secret. */
export interface MailboxGrant { url: string; token: string; addresses: string[]; expiresAt: string }

export class AccountError extends Error {
  constructor(message: string, readonly status = 400) { super(message); }
}

export interface AccountOptions {
  home?: string;
  baseUrl?: string;
  fetch?: typeof fetch;
  /** Seconds between checks while waiting for approval. */
  pollSeconds?: number;
}

interface Pending { deviceCode: string; userCode: string; verificationUrl: string; expiresAt: number; timer?: ReturnType<typeof setTimeout>; error?: string }

const text = (value: unknown, limit: number): string | undefined =>
  typeof value === "string" && value.trim() ? value.trim().slice(0, limit) : undefined;

export class OpenHackAccount {
  private readonly directory: string;
  private readonly fetcher: typeof fetch;
  private readonly pollMs: number;
  private pending?: Pending;
  private lastError?: string;
  /** Saving a sign-in and forgetting it run one at a time, so Cancel or Sign out always wins over a save in flight. */
  private writes: Promise<unknown> = Promise.resolve();

  constructor(private readonly options: AccountOptions = {}) {
    this.directory = dataHome(options.home);
    this.fetcher = options.fetch ?? fetch;
    this.pollMs = (options.pollSeconds ?? 3) * 1000;
  }

  private get baseUrl(): string { return this.options.baseUrl ?? accountBaseUrl(); }
  private get file(): string { return join(this.directory, "account.json"); }

  private async read(): Promise<Saved | undefined> {
    try {
      await regularDirectory(this.directory);
      const file = await open(this.file, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
      try {
        const info = await file.stat();
        if (!info.isFile() || info.size > 20_000) return undefined;
        if (process.platform !== "win32" && (info.mode & 0o077) !== 0) throw new Error("The saved OpenHack sign-in must have owner-only permissions (chmod 600).");
        const saved = savedSchema.safeParse(JSON.parse(await file.readFile("utf8")));
        // A sign-in belongs to the app that issued it: pointed at another app, this install is signed out.
        return saved.success && saved.data.baseUrl === this.baseUrl ? saved.data : undefined;
      } catch (error) {
        if (error instanceof SyntaxError) return undefined;
        throw error;
      } finally { await file.close(); }
    } catch (error) { if (isMissing(error)) return undefined; throw error; }
  }

  private async post(path: string, body: unknown, token?: string): Promise<{ status: number; data: Record<string, unknown> }> {
    let response: Response;
    try {
      response = await this.fetcher(`${this.baseUrl}${path}`, {
        method: "POST", redirect: "error", signal: AbortSignal.timeout(20_000),
        headers: { "Content-Type": "application/json", Accept: "application/json", ...(token ? { Authorization: `Bearer ${token}` } : {}) },
        body: JSON.stringify(body),
      });
    } catch { throw new AccountError("OpenHack could not be reached. Check your connection and try again.", 502); }
    const data = await response.json().catch(() => null) as unknown;
    return { status: response.status, data: data && typeof data === "object" ? data as Record<string, unknown> : {} };
  }

  /** What the dashboard may know: who is signed in, or the code waiting for approval. Never the token. */
  async view(): Promise<AccountView> {
    const saved = await this.read();
    if (saved) {
      return {
        signedIn: true, appUrl: this.baseUrl,
        ...(saved.email ? { email: saved.email } : {}), ...(saved.name ? { name: saved.name } : {}),
        ...(saved.organization ? { organization: saved.organization.name } : {}),
      };
    }
    const pending = this.pending;
    if (pending && pending.expiresAt > Date.now() && !pending.error) {
      return { signedIn: false, appUrl: this.baseUrl, pending: { userCode: pending.userCode, verificationUrl: pending.verificationUrl, expiresAt: new Date(pending.expiresAt).toISOString() } };
    }
    return { signedIn: false, appUrl: this.baseUrl, ...(this.lastError ? { error: this.lastError } : {}) };
  }

  /** Starts the device flow and returns the code to approve; approval is picked up in the background. */
  async startSignIn(): Promise<AccountView> {
    if (await this.read()) return this.view();
    this.cancelPending();
    this.lastError = undefined;
    const { status, data } = await this.post("/api/cli/auth", {});
    const deviceCode = typeof data.device_code === "string" && /^[a-f0-9]{64}$/.test(data.device_code) ? data.device_code : undefined;
    const userCode = typeof data.user_code === "string" && /^[A-Z0-9-]{4,12}$/.test(data.user_code) ? data.user_code : undefined;
    if (status === 429) throw new AccountError("Too many sign-in attempts. Wait a minute and try again.", 429);
    if (status !== 200 || !deviceCode || !userCode) throw new AccountError("OpenHack could not start the sign-in. Try again in a moment.", 502);
    // The approval page is built here from the code, on the app this install trusts: a link sent back is never opened.
    const verificationUrl = `${this.baseUrl}/cli/auth?code=${encodeURIComponent(userCode)}`;
    const seconds = typeof data.expires_in === "number" && data.expires_in > 0 ? Math.min(data.expires_in, 900) : 900;
    const pending: Pending = { deviceCode, userCode, verificationUrl, expiresAt: Date.now() + seconds * 1000 };
    this.pending = pending;
    this.schedule(pending);
    return this.view();
  }

  private schedule(pending: Pending): void {
    pending.timer = setTimeout(() => { void this.poll(pending); }, this.pollMs);
    pending.timer.unref?.();
  }

  private async poll(pending: Pending): Promise<void> {
    if (this.pending !== pending) return;
    if (pending.expiresAt <= Date.now()) return this.fail(pending, "The sign-in code expired. Start again.");
    let result: Awaited<ReturnType<OpenHackAccount["post"]>>;
    try { result = await this.post("/api/cli/auth/poll", { device_code: pending.deviceCode }); }
    catch { if (this.pending === pending) this.schedule(pending); return; }
    if (this.pending !== pending) return;
    const { status, data } = result;
    if (status === 200 && data.status === "approved" && typeof data.token === "string" && /^openhack_[a-f0-9]{64}$/.test(data.token)) {
      const user = data.user && typeof data.user === "object" ? data.user as Record<string, unknown> : {};
      const org = data.org && typeof data.org === "object" ? data.org as Record<string, unknown> : undefined;
      const name = [text(user.firstName, 100), text(user.lastName, 100)].filter(Boolean).join(" ");
      const organizationName = org ? text(org.name, 255) : undefined, organizationId = org ? text(org.id, 64) : undefined;
      const saved: Saved = {
        baseUrl: this.baseUrl, token: data.token, signedInAt: new Date().toISOString(),
        ...(text(user.email, 320) ? { email: text(user.email, 320) } : {}), ...(name ? { name } : {}),
        ...(organizationName && organizationId ? { organization: { id: organizationId, name: organizationName, slug: text(org!.slug, 255) ?? null } } : {}),
      };
      await this.serial(async () => {
        if (this.pending !== pending) return; // cancelled while the answer was on its way
        try {
          await privateDirectory(this.directory);
          await atomicJson(this.file, saved, { durable: true });
          if (this.pending === pending) this.pending = undefined;
        } catch { this.fail(pending, "The sign-in could not be saved. Check the OpenHack data directory and try again."); }
      });
      return;
    }
    if (status === 200 && data.status === "pending" || status === 429 || status >= 500) return this.schedule(pending);
    if (status === 403) return this.fail(pending, "Your access to that organization was removed. Choose another one and sign in again.");
    this.fail(pending, "The sign-in code expired or was already used. Start again.");
  }

  private fail(pending: Pending, message: string): void {
    if (this.pending !== pending) return;
    this.pending = undefined;
    this.lastError = message;
  }

  private cancelPending(): void {
    if (this.pending?.timer) clearTimeout(this.pending.timer);
    this.pending = undefined;
  }

  /** Forgets the sign-in on this machine. */
  async signOut(): Promise<AccountView> {
    this.cancelPending();
    this.lastError = undefined;
    // Queued behind any save in flight, so a sign-in approved just as Cancel was clicked is removed too.
    await this.serial(() => unlink(this.file).catch(error => { if (!isMissing(error)) throw error; }));
    return this.view();
  }

  private serial<T>(work: () => Promise<T>): Promise<T> {
    const next = this.writes.then(work, work);
    this.writes = next.catch(() => undefined);
    return next;
  }

  /**
   * Asks OpenHack for inbox addresses for one pentest run. Undefined when nobody
   * is signed in. The read token returned reads mail to these addresses only.
   */
  async requestMailbox(count: number, label: string): Promise<MailboxGrant | undefined> {
    const saved = await this.read();
    if (!saved) return undefined;
    const { status, data } = await this.post("/api/mailbox/addresses", { count, label }, saved.token);
    if (status === 401) {
      // The token expired or was revoked: this install is signed out, and says so.
      await unlink(this.file).catch(() => {});
      this.lastError = "Your OpenHack sign-in expired. Sign in again.";
      throw new AccountError("your OpenHack sign-in expired; sign in again in Settings");
    }
    if (status === 429) throw new AccountError("your organization has used today's inbox addresses");
    const domain = /^[a-z0-9][a-z0-9-]{0,63}@[a-z0-9.-]{1,180}$/;
    const addresses = Array.isArray(data.addresses) ? data.addresses.filter((item): item is string => typeof item === "string" && domain.test(item)) : [];
    if (status !== 201 || !addresses.length || typeof data.token !== "string" || !/^ohmb_[a-f0-9]{64}$/.test(data.token)) {
      throw new AccountError("the OpenHack mailbox is not available right now");
    }
    return {
      url: `${this.baseUrl}/api/mailbox/messages`, token: data.token, addresses: addresses.slice(0, count),
      expiresAt: typeof data.expiresAt === "string" ? data.expiresAt : "",
    };
  }

  shutdown(): void { this.cancelPending(); }
}
