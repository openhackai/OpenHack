import { expect, test } from "bun:test";
import { RESULT_TONES, orderTasks, readableActivity, stageStatus, taskResult, taskSeconds, taskSubject, type Task } from "../web/src/scan-progress";

const task = (over: Partial<Task>): Task => ({
  id: "t", role: "judge", title: "Judge 557df912b86c", scope: ["src/a.ts"], state: "complete", elapsed: 3, duration: 0, files: 1, results: [], trace: [], ...over,
});
const verdict = (value: "validated" | "rejected" | "uncertain") => ({ verdict: value }) as Task["verdict"];
const titles = new Map([["557df912b86c", "Open redirect"]]);

test("a finished review shows its verdict, any other task shows its state", () => {
  expect(taskResult(task({ verdict: verdict("validated") }))).toBe("Validated");
  expect(RESULT_TONES[taskResult(task({ verdict: verdict("rejected") }))]).toBe("danger");
  expect(RESULT_TONES[taskResult(task({ verdict: verdict("uncertain") }))]).toBe("muted");
  expect(taskResult(task({ state: "running", verdict: verdict("validated") }))).toBe("Running");
  expect(RESULT_TONES[taskResult(task({ state: "queued" }))]).toBe("muted");
  expect(taskResult(task({ role: "research" }))).toBe("Done");
  // A finished stage is green; its finished tasks keep the text colour.
  expect(stageStatus([task({})], false)).toEqual({ label: "Done", tone: "success" });
  expect(RESULT_TONES.Done).toBe("plain");
});

test("a running task counts from its last start", () => {
  const trace = [{ at: "2026-01-01T00:00:00.000Z", actor: "t", text: "Started Judge." }];
  const now = Date.parse("2026-01-01T00:00:12.000Z");
  expect(taskSeconds(task({ state: "running", trace }), now)).toBe(15);
  expect(taskSeconds(task({ trace }), now)).toBe(3);
});

test("a stage without tasks is queued during a scan and not run afterwards", () => {
  expect(stageStatus([], true).label).toBe("Queued");
  expect(stageStatus([], false).label).toBe("Not run");
  expect(stageStatus([task({}), task({ state: "limited" })], false).label).toBe("Incomplete");
  expect(stageStatus([task({}), task({ state: "running" })], true).label).toBe("Running");
});

test("running tasks come first, then failed, waiting and finished ones", () => {
  const states: Task["state"][] = ["complete", "queued", "failed", "running"];
  expect(orderTasks(states.map((state) => task({ state }))).map((item) => item.state)).toEqual(["running", "failed", "queued", "complete"]);
});

test("tasks and activity use finding names instead of ids", () => {
  expect(taskSubject(task({ candidate: "557df912b86c" }), titles)).toEqual({ title: "Open redirect", source: "src/a.ts" });
  expect(taskSubject(task({ candidate: "000000000000", scope: ["a", "b"] }), titles)).toEqual({ title: "Judge 557df912b86c", source: "2 files" });
  expect(readableActivity("judge-557df912b86c: 557df912b86c · rejected", titles)).toBe("Judge: Open redirect · rejected");
  expect(readableActivity("coordinator: Scan finished", titles)).toBe("Scan finished");
});
