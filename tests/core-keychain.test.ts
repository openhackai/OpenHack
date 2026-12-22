import { expect, test } from "bun:test";
import { keychainAccount, keychainEnabled, keychainEnvironment, readKeychain, writeKeychain, type KeychainRunner } from "../src/core/keychain";

test("keychain is opt-in and maps to the platform command", async () => {
  expect(keychainEnabled({}, "linux")).toBe("none");
  expect(keychainEnabled({ OPENHACK_KEYCHAIN: "1" }, "linux")).toBe("linux");
  expect(keychainEnabled({ OPENHACK_KEYCHAIN: "1" }, "darwin")).toBe("macos");
  expect(keychainEnabled({ OPENHACK_KEYCHAIN: "1" }, "win32")).toBe("none");
});

test("reads and writes through the OS keychain tool", async () => {
  const calls: { command: string; args: string[]; input?: string }[] = [];
  const runner: KeychainRunner = async (command, args, input) => {
    calls.push({ command, args, input });
    if (args.includes("find-generic-password") || args[0] === "lookup") return { code: 0, stdout: '{"openai":"key"}\n', stderr: "" };
    return { code: 0, stdout: "", stderr: "" };
  };
  expect(await readKeychain({ runner, kind: "macos" })).toBe('{"openai":"key"}');
  expect(await readKeychain({ runner, kind: "linux" })).toBe('{"openai":"key"}');
  expect(await writeKeychain('{"openai":"key"}', { runner, kind: "linux" })).toBe(true);
  expect(await writeKeychain('{"openai":"key"}', { runner, kind: "macos" })).toBe(true);
  expect(calls[0]!.command).toBe("security");
  expect(calls[1]!.command).toBe("secret-tool");
  expect(calls[2]!.input).toBe('{"openai":"key"}');
  // macOS: the secret is never an argument; it travels on stdin to `security -i`.
  expect(calls[3]!.args).toEqual(["-i"]);
  expect(calls[3]!.input).toContain("-w openhack-base64:");
  expect(calls[3]!.input).not.toContain('{"openai":"key"}');
});

test("macOS reads both the base64 form and an item written before it", async () => {
  const stored = (text: string): KeychainRunner => async () => ({ code: 0, stdout: `${text}\n`, stderr: "" });
  const encoded = `openhack-base64:${Buffer.from('{"openai":"key"}').toString("base64")}`;
  expect(await readKeychain({ runner: stored(encoded), kind: "macos" })).toBe('{"openai":"key"}');
  expect(await readKeychain({ runner: stored('{"openai":"key"}'), kind: "macos" })).toBe('{"openai":"key"}');
});

test("the keychain tool keeps the session-bus environment secret-tool needs", () => {
  const env = keychainEnvironment({
    PATH: "/usr/bin", HOME: "/home/a",
    DBUS_SESSION_BUS_ADDRESS: "unix:path=/run/user/1000/bus", XDG_RUNTIME_DIR: "/run/user/1000", DISPLAY: ":0",
  });
  expect(env).toEqual({
    PATH: "/usr/bin", HOME: "/home/a", LANG: "C.UTF-8",
    DBUS_SESSION_BUS_ADDRESS: "unix:path=/run/user/1000/bus", XDG_RUNTIME_DIR: "/run/user/1000", DISPLAY: ":0",
  });
  expect(keychainEnvironment({})).toEqual({ PATH: "", HOME: "", LANG: "C.UTF-8" });
});

test("a missing keychain tool falls back without throwing", async () => {
  const runner: KeychainRunner = async () => ({ code: 1, stdout: "", stderr: "not found" });
  expect(await readKeychain({ runner, kind: "macos" })).toBeUndefined();
  expect(await writeKeychain("x", { runner, kind: "linux" })).toBe(false);
});

test("each workspace has its own keychain account", async () => {
  expect(keychainAccount("/tmp/workspace-a")).not.toBe(keychainAccount("/tmp/workspace-b"));
  expect(keychainAccount("/tmp/workspace-a")).toBe(keychainAccount("/tmp/workspace-a"));
  const calls: { command: string; args: string[]; input?: string }[] = [];
  const runner: KeychainRunner = async (command, args, input) => { calls.push({ command, args, input }); return { code: 0, stdout: "", stderr: "" }; };
  const account = keychainAccount("/tmp/workspace-a");
  await readKeychain({ runner, kind: "linux", account });
  await writeKeychain("x", { runner, kind: "macos", account });
  expect(calls[0]!.args).toContain(account);
  expect(calls[1]!.input).toContain(`-a ${account}`);
});
