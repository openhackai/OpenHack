import { expect, test } from "bun:test";
import { parseReviews, splitLead } from "../web/src/validation-reviews";

test("reads the three reviews and why confirmation was withheld", () => {
  const parsed = parseReviews("Advocate: validated — One. Two.\nValidator: uncertain — Only `a. B` here.\nJudge: validated — Yes. It holds.\nConfirmation withheld: the validator did not agree.");
  expect(parsed?.reviews).toEqual([
    { role: "advocate", verdict: "validated", lead: "One.", rest: "Two." },
    { role: "validator", verdict: "uncertain", lead: "Only `a. B` here.", rest: "" },
    { role: "judge", verdict: "validated", lead: "Yes.", rest: "It holds." },
  ]);
  expect(parsed?.withheld).toBe("the validator did not agree.");
});

test("leaves any other reason alone", () => {
  expect(parseReviews("Queued for independent validation and judging.")).toBeNull();
  expect(parseReviews("Judge: validated — Alone.")).toBeNull();
});

test("a short form, a file name or a list does not lose text", () => {
  expect(splitLead("Input, e.g. `x`, reaches route.ts unchecked. `y` too.")).toEqual(["Input, e.g. `x`, reaches route.ts unchecked.", "`y` too."]);
  expect(splitLead("Points:\n- one\n- two")).toEqual(["Points:", "- one\n- two"]);
  expect(splitLead("")).toEqual(["", ""]);
});

test("formatting and links are never cut in two", () => {
  expect(splitLead("**The guard is missing. This path is unprotected.** More here.")).toEqual(["**The guard is missing. This path is unprotected.** More here.", ""]);
  expect(splitLead("**Missing.** See it. Then fix it.")).toEqual(["**Missing.** See it.", "Then fix it."]);
  expect(splitLead("See [the guard. It is missing](https://example.com). Then fix it.")).toEqual(["See [the guard. It is missing](https://example.com).", "Then fix it."]);
  expect(splitLead("It is *never. Ever* checked. Then fix it.")).toEqual(["It is *never. Ever* checked.", "Then fix it."]);
  expect(splitLead("Price is 2 * 3 here. Then fix it.")).toEqual(["Price is 2 * 3 here.", "Then fix it."]);
});
