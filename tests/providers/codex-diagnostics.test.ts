import { describe, expect, test } from "bun:test";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { inspectEvent, type CodexFailureDiagnostic } from "../../src/providers/cli-protocol";
import { runCli } from "../../src/providers/cli-process";
import { CodexClient } from "../../src/providers/subscription";
import { z } from "zod";

function inspect(value: unknown) {
  const diagnostics: CodexFailureDiagnostic[] = [];
  let failure: unknown;
  try { inspectEvent("codex", JSON.stringify(value), item => diagnostics.push(item)); }
  catch (error) { failure = error; }
  return {diagnostics, failure};
}

describe("safe Codex failure diagnostics", () => {
  test("classifies error and turn.failed using bounded fields only", () => {
    for (const type of ["error", "turn.failed"] as const) {
      const {diagnostics, failure} = inspect({type, error: {status: 429, code: "rate_limit_exceeded", message: "secret-token prompt target source"}, prompt: "secret-token"});
      expect(diagnostics).toEqual([{event: type, status: 429, statusSource: "structured", errorClass: "rate_limit", classificationSource: "structured"}]);
      if (type === "turn.failed") expect(String(failure)).toContain("could not complete");
      else expect(failure).toBeUndefined();
      expect(JSON.stringify(diagnostics)).not.toContain("secret-token");
    }
  });
  test("recognizes a narrowly formatted status and fixed class from message without copying it", () => {
    const {diagnostics} = inspect({type: "turn.failed", error: {message: "unexpected status 429: usage limit exceeded; sensitive-prompt"}});
    expect(diagnostics).toEqual([{event: "turn.failed", status: 429, statusSource: "heuristic", errorClass: "throttled", classificationSource: "heuristic"}]);
    expect(JSON.stringify(diagnostics)).not.toContain("sensitive-prompt");
  });
  test("rejects untrusted string fields and does not report nonfailure events", () => {
    for (const event of [
      {type: "thread.started", error: {status: 429, code: "rate_limit_exceeded"}},
      {type: "item.completed", item: {type: "error", message: "status 429"}},
      {type: "turn.completed", error: {status: 429}},
    ]) expect(inspect(event).diagnostics).toEqual([]);
    const {diagnostics} = inspect({type: "error", status: "429", error: {status: "429", code: "sk-sensitive-token", message: "source line 429 secret-token"}, request_id: "secret-token"});
    expect(diagnostics).toEqual([{event: "error", status: null, statusSource: "unknown", errorClass: "unknown", classificationSource: "unknown"}]);
    expect(JSON.stringify(diagnostics)).not.toContain("secret-token");
  });
  test("reporting failure cannot change provider behavior", () => {
    expect(() => inspectEvent("codex", '{"type":"turn.failed"}', () => {throw new Error("sink failed");})).toThrow("Codex could not complete");
    expect(() => inspectEvent("codex", '{"type":"item.started","item":{"type":"command_execution"}}', () => {})).toThrow("native tool");
  });
  test("client enables only opt-in sanitized diagnostics, preserving the generic failure", async () => {
    const previous = process.env.OPENHACK_CODEX_DIAGNOSTICS;
    const log = console.error;
    const lines: string[] = [];
    console.error = (...args: unknown[]) => { lines.push(args.map(String).join(" ")); };
    try {
      for (const enabled of [false, true]) {
        if (enabled) process.env.OPENHACK_CODEX_DIAGNOSTICS = "1";
        else delete process.env.OPENHACK_CODEX_DIAGNOSTICS;
        const client = new CodexClient("test", undefined, {runner: async request => {
          if (request.args.includes("status")) return {stdout:"Logged in using ChatGPT", stderr:"", exitCode:0};
          request.onStdoutLine!(JSON.stringify({type:"turn.failed", error:{status:429, message:"usage limit secret-token prompt target"}}));
          throw new Error("unreachable");
        }});
        await expect(client.run({name:"test", prompt:"secret prompt", schema:z.object({answer:z.string()}), signal:new AbortController().signal, steps:0, onTool() {}, onEvent() {}, onUsage() {}})).rejects.toThrow("Codex could not complete");
        expect(lines.length).toBe(enabled ? 1 : 0);
      }
      expect(lines[0]).toBe('openhack.codex.failure {"event":"turn.failed","status":429,"statusSource":"structured","errorClass":"throttled","classificationSource":"heuristic"}');
      expect(lines.join(" ")).not.toContain("secret-token");
      expect(lines.join(" ")).not.toContain("secret prompt");
    } finally {
      console.error = log;
      if (previous === undefined) delete process.env.OPENHACK_CODEX_DIAGNOSTICS;
      else process.env.OPENHACK_CODEX_DIAGNOSTICS = previous;
    }
  });
  test("a known structured code outranks conflicting message text", () => {
    for (const [code, expected] of [["authentication_error", "authentication"], ["permission_denied", "permission"], ["server_error", "server_error"], ["rate_limit_exceeded", "rate_limit"]] as const) {
      const {diagnostics} = inspect({type: "turn.failed", error: {code, message: "too many requests: quota exceeded"}});
      expect(diagnostics).toEqual([{event: "turn.failed", status: null, errorClass: expected}]);
    }
    const {diagnostics} = inspect({type: "error", error: {code: "opaque-provider-code", message: "too many requests"}});
    expect(diagnostics).toEqual([{event: "error", status: null, errorClass: "unknown"}]);
  });
  test("a non-numeric early alias cannot hide a valid numeric status", () => {
    expect(inspect({type: "error", error: {status: "failed", status_code: 503}}).diagnostics).toEqual([{event: "error", status: 503, errorClass: "unknown"}]);
    expect(inspect({type: "error", status: "failed", error: {status_code: 401}}).diagnostics).toEqual([{event: "error", status: 401, errorClass: "unknown"}]);
    expect(inspect({type: "error", error: {status: "503", http_status: 429}}).diagnostics).toEqual([{event: "error", status: 429, errorClass: "unknown"}]);
    expect(inspect({type: "error", error: {status: 600, status_code: 99}}).diagnostics).toEqual([{event: "error", status: null, errorClass: "unknown"}]);
  });
  test("real subprocess stream captures only failure metadata and still stops the child", async () => {
    const dir = await mkdtemp(join(tmpdir(), "openhack-diagnostic-test-"));
    try {
      const event = JSON.stringify({type:"turn.failed", error:{status_code:503, code:"server_error", message:"secret-token prompt source"}});
      await writeFile(join(dir, "codex"), `#!/bin/sh\nprintf '%s\\n' '${event}'\nexec /bin/sleep 15\n`, {mode: 0o700});
      const diagnostics: CodexFailureDiagnostic[] = [];
      const start = Date.now();
      await expect(runCli({command:"codex", args:[], cwd:dir, env:{PATH:dir}, signal:new AbortController().signal, onStdoutLine: line => inspectEvent("codex", line, item => diagnostics.push(item))})).rejects.toThrow("Codex could not complete");
      expect(Date.now()-start).toBeLessThan(10000);
      expect(diagnostics).toEqual([{event:"turn.failed", status:503, statusSource:"structured", errorClass:"server_error", classificationSource:"structured"}]);
      expect(JSON.stringify(diagnostics)).not.toContain("secret-token");
    } finally { await rm(dir, {recursive:true, force:true}); }
  });
});
