import { afterEach, expect, test } from "bun:test";
import { mkdir, mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { LocalAttackPaths, findAttackPaths, supportedPaths } from "../src/core/attack-paths";
import type { AgentClient, AgentOptions } from "../src/harnesses/code-scanning/openai";
import type { PentestReportFinding, PentestRunDetail } from "../src/shared/pentest";

const homes: string[] = [];
afterEach(async () => { await Promise.all(homes.splice(0).map((home) => rm(home, { recursive: true, force: true }))); });

const finding = (id: string, impact: string, extra: Partial<PentestReportFinding> = {}): PentestReportFinding => ({
  id, title: `Finding ${id}`, vulnerability_class: "", endpoint: `/${id}`, steps: "", request_evidence: "", response_evidence: "", impact, confidence: "high",
  validation: "validated", validation_reason: "", severity: "high", cwe: "", validator_evidence: "", remediation: "", ...extra,
});
const LEAK = "Reading the `environment` file returned the signing key.";
const FORGE = "A token signed with the leaked key was accepted as the administrator.";
const findings = [finding("F001", LEAK), finding("F002", FORGE), finding("F003", "Prices can be negative.")];
const link = (quote: string, source: string) => ({ quote, source });
const path = (ids: string[], links: ReturnType<typeof link>[]) => ({ outcome: "Admin access", steps: ids.map((id) => ({ finding: id, gives: "a key" })), links });
const model = (...answers: unknown[]) => {
  const asked: AgentOptions<unknown>[] = [];
  const client: AgentClient = { run: async (options) => { asked.push(options as AgentOptions<unknown>); return options.schema.parse(answers[asked.length - 1]); } };
  return { client, asked };
};

test("a path needs known findings, one link per hand-off and quotes that are in the findings they name", () => {
  const good = path(["F001", "F002"], [link("reading the environment file returned the  signing key", "F001")]);
  expect(supportedPaths([
    good, good,
    path(["F001", "F002"], [link("The signing key was used to log in as the administrator.", "F002")]),
    path(["F001", "F002"], [link(LEAK, "F002")]),
    path(["F001", "F003"], [link(FORGE, "F002")]),
    path(["F001", "F009"], [link(LEAK, "F001")]),
    path(["F001", "F002"], []),
    path(["F001", "F001"], [link(LEAK, "F001")]),
    path(["F001", "F002"], [link("signing key", "F001")]),
  ], findings)).toEqual([good]);
});

type Role = "needed" | "optional" | "same_action" | "not_needed";
const review = (roles: Record<string, Role>, links: [string, string, string, string, string?][], outcome = "") => ({
  index: 0, steps: Object.entries(roles).map(([finding, role]) => ({ finding, role })),
  links: links.map(([from, to, verdict, quote, source = from]) => ({ from, to, verdict, quote, source })), outcome: { shown: !!outcome, quote: outcome, source: "F002" },
});
const three = path(["F001", "F002", "F003"], [link(LEAK, "F001"), link(FORGE, "F002")]);
const run = async (proposal: unknown, ...reviews: unknown[]) => {
  const { client, asked } = model({ paths: [proposal] }, { paths: reviews });
  const found = await findAttackPaths(findings, client, new AbortController().signal);
  expect(asked.every((options) => options.allowTools === false)).toBe(true);
  return found;
};

test("the second reading decides what was tested, with a sentence that must be there", async () => {
  const two = path(["F001", "F002"], [link(LEAK, "F001")]), needed = { F001: "needed", F002: "needed" } as const;
  const good = (await run(two, review(needed, [["F001", "F002", "tested", FORGE, "F002"]], FORGE))).paths[0]!;
  expect(good.links).toEqual([{ from: 0, to: 1, quote: FORGE, source: "F002", tested: true }]);
  expect(good.shown).toEqual({ quote: FORGE, source: "F002" });
  const invented = (await run(two, review(needed, [["F001", "F002", "tested", "The tester did all of this and it worked."]], "The administrator's account was taken over."))).paths[0]!;
  expect(invented.links).toEqual([{ from: 0, to: 1, quote: LEAK, source: "F001", tested: false }]);
  expect(invented.shown).toBeUndefined();
  expect(await run(two, review(needed, [["F001", "F002", "unsupported", LEAK]]))).toEqual({ paths: [], dropped: 1 });
  expect((await run(two)).paths).toEqual([]);
});

test("a step that is not needed goes, and the steps around it must still join", async () => {
  const roles = { F001: "needed", F002: "not_needed", F003: "needed" } as const;
  const joined = (await run(three, review(roles, [["F001", "F003", "described", LEAK]]))).paths[0]!;
  expect([joined.steps.map((step) => step.finding), joined.links.map(({ from, to }) => [from, to])]).toEqual([["F001", "F003"], [[0, 1]]]);
  expect((await run(three, review(roles, []))).paths).toEqual([]);
});

test("another way in and one action with the step before are kept as such, not as steps", async () => {
  const found = (await run(three, review({ F001: "optional", F002: "needed", F003: "same_action" }, [["F001", "F002", "described", LEAK]], FORGE))).paths[0]!;
  expect(found.steps.map((step) => step.role)).toEqual(["optional", "main", "same"]);
  expect(found.links.map(({ from, to }) => [from, to])).toEqual([[0, 1]]);
  // Without the other way in, one step is left: not a path.
  expect((await run(three, review({ F001: "optional", F002: "needed", F003: "same_action" }, []))).paths).toEqual([]);
});

test("paths are kept with the run until its report changes, and only confirmed findings are read", async () => {
  const home = await mkdtemp(join(tmpdir(), "openhack-paths-")); homes.push(home);
  const id = crypto.randomUUID(), runId = crypto.randomUUID();
  await mkdir(join(home, "pentests", id, "runs", runId), { recursive: true });
  let reported = [...findings, finding("F004", "Unsure", { validation: "uncertain" })];
  let state = "running";
  const { client, asked } = model({ paths: [path(["F001", "F002"], [link(FORGE, "F002")])] }, { paths: [review({ F001: "needed", F002: "needed" }, [["F001", "F002", "tested", FORGE, "F002"]])] });
  const service = new LocalAttackPaths({ home, client: async () => ({ client, model: "m" }), getRun: async () => ({ state, report: { findings: reported } }) as unknown as PentestRunDetail });
  expect(await service.get(id, runId)).toEqual({ state: "unavailable" });
  await expect(service.start(id, runId)).rejects.toThrow("finished run");
  state = "complete";
  expect(await service.get(id, runId)).toEqual({ state: "none" });
  expect(await service.start(id, runId)).toEqual({ state: "working" });
  while ((await service.get(id, runId)).state === "working") await Bun.sleep(5);
  expect(await service.get(id, runId)).toMatchObject({ state: "ready", model: "m", paths: [{ outcome: "Admin access" }] });
  expect(asked[0]!.prompt).not.toContain("F004");
  reported = [...reported, finding("F005", "New")];
  expect(await service.get(id, runId)).toEqual({ state: "none" });
});
