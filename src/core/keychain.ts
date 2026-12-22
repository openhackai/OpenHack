import { createHash } from "node:crypto";
import { resolve } from "node:path";

/**
 * Optional operating-system keychain storage for saved API keys. Enabled with
 * OPENHACK_KEYCHAIN=1; when the keychain tool is missing the file store is used.
 * macOS: security; Linux: secret-tool (libsecret). Values stay out of argv on both.
 */
export type KeychainKind = "macos" | "linux" | "none";
export interface RunResult { code: number; stdout: string; stderr: string }
export type KeychainRunner = (command: string, args: string[], input?: string) => Promise<RunResult>;

export const KEYCHAIN_SERVICE = "OpenHack";
export const KEYCHAIN_ACCOUNT = "credentials";
/** Each resolved workspace gets its own keychain item, matching credentials.json and its lock. */
export function keychainAccount(workspace: string): string {
  const digest = createHash("sha256").update(resolve(workspace)).digest("hex").slice(0, 32);
  return `${KEYCHAIN_ACCOUNT}:${digest}`;
}
/** macOS writes through `security -i`, so the secret rides on stdin, base64-encoded. */
const KEYCHAIN_ENCODING = "openhack-base64:";
/** `security -i` reads a command line up to this length; a longer one is split and silently lost. */
const SECURITY_LINE_BYTES = 4095;

export function keychainEnabled(env: NodeJS.ProcessEnv = process.env, platform: NodeJS.Platform = process.platform): KeychainKind {
  if (!/^(1|true|on|yes)$/i.test(env.OPENHACK_KEYCHAIN ?? "")) return "none";
  if (platform === "darwin") return "macos";
  if (platform === "linux") return "linux";
  return "none";
}

/** The environment the keychain tool needs: secret-tool talks to the session bus, so its variables travel too. */
export function keychainEnvironment(env: NodeJS.ProcessEnv = process.env): Record<string, string> {
  const result: Record<string, string> = { PATH: env.PATH ?? "", HOME: env.HOME ?? "", LANG: "C.UTF-8" };
  for (const name of ["DBUS_SESSION_BUS_ADDRESS", "XDG_RUNTIME_DIR", "DISPLAY", "WAYLAND_DISPLAY"] as const) {
    if (env[name]) result[name] = env[name]!;
  }
  return result;
}

const defaultRunner: KeychainRunner = async (command, args, input) => {
  try {
    const child = Bun.spawn([command, ...args], {
      stdin: input === undefined ? "ignore" : "pipe",
      stdout: "pipe",
      stderr: "pipe",
      env: keychainEnvironment(),
    });
    if (input !== undefined && child.stdin) {
      child.stdin.write(input);
      child.stdin.end();
    }
    const [stdout, stderr, code] = await Promise.all([
      new Response(child.stdout).text(),
      new Response(child.stderr).text(),
      child.exited,
    ]);
    return { code, stdout, stderr };
  } catch {
    return { code: 127, stdout: "", stderr: "" };
  }
};

export interface KeychainOptions {
  runner?: KeychainRunner;
  kind?: KeychainKind;
  account?: string;
}

export async function readKeychain(options: KeychainOptions = {}): Promise<string | undefined> {
  const kind = options.kind ?? keychainEnabled();
  const run = options.runner ?? defaultRunner;
  const account = options.account ?? KEYCHAIN_ACCOUNT;
  if (kind === "none") return undefined;
  const result = kind === "macos"
    ? await run("security", ["find-generic-password", "-s", KEYCHAIN_SERVICE, "-a", account, "-w"])
    : await run("secret-tool", ["lookup", "service", KEYCHAIN_SERVICE, "username", account]);
  if (result.code !== 0) return undefined;
  const value = result.stdout.trim();
  if (!value) return undefined;
  if (kind === "macos" && value.startsWith(KEYCHAIN_ENCODING)) {
    // Base64 keeps the value ASCII: `security` hex-encodes anything else when it prints it back.
    return Buffer.from(value.slice(KEYCHAIN_ENCODING.length), "base64").toString("utf8");
  }
  return value;
}

export async function writeKeychain(secret: string, options: KeychainOptions = {}): Promise<boolean> {
  const kind = options.kind ?? keychainEnabled();
  const run = options.runner ?? defaultRunner;
  const account = options.account ?? KEYCHAIN_ACCOUNT;
  if (kind === "none") return false;
  if (kind === "linux") {
    const result = await run("secret-tool", ["store", "--label", "OpenHack credentials", "service", KEYCHAIN_SERVICE, "username", account], secret);
    return result.code === 0;
  }
  // No `-w` in argv: `security -i` reads the whole command, secret and all, on stdin.
  const value = KEYCHAIN_ENCODING + Buffer.from(secret, "utf8").toString("base64");
  const line = `add-generic-password -U -s ${KEYCHAIN_SERVICE} -a ${account} -w ${value}\n`;
  if (Buffer.byteLength(line) > SECURITY_LINE_BYTES) return false;
  return (await run("security", ["-i"], line)).code === 0;
}
