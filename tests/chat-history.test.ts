import { expect, test } from "bun:test";
import { groupChatsByDay } from "../web/src/chat-history";

test("chat history uses local calendar days across both daylight saving changes", () => {
  const previous = process.env.TZ;
  process.env.TZ = "Europe/Berlin";
  try {
    const label = (now: Date, updatedAt: string) => groupChatsByDay([
      { id: "1", title: "Chat", updatedAt, messageCount: 1, pending: false },
    ], now)[0]?.label;

    // March 29 is 23 hours long. Late Saturday is still two days ago on Monday.
    expect(label(new Date(2026, 2, 30), "2026-03-28T23:30:00+01:00")).toBe("Previous 7 days");
    expect(label(new Date(2026, 3, 5), "2026-03-28T23:30:00+01:00")).toBe("Previous 30 days");
    // October 25 is 25 hours long. Its first hour belongs to the new day.
    expect(label(new Date(2026, 9, 26), "2026-10-25T00:30:00+02:00")).toBe("Yesterday");
    expect(label(new Date(2026, 10, 24), "2026-10-25T00:30:00+02:00")).toBe("Previous 30 days");
  } finally {
    if (previous === undefined) delete process.env.TZ;
    else process.env.TZ = previous;
  }
});
