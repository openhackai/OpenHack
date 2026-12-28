import type { ChatSummary } from "../../src/shared/chat";

export function groupChatsByDay(sessions: ChatSummary[], now = new Date()) {
  // A local day can be shorter or longer than 24 hours at a clock change.
  const midnight = (daysAgo: number) =>
    new Date(now.getFullYear(), now.getMonth(), now.getDate() - daysAgo).getTime();
  const today = midnight(0);
  const yesterday = midnight(1);
  const weekAgo = midnight(7);
  const thirtyDaysAgo = midnight(30);
  const label = (value: string) => {
    const time = new Date(value).getTime();
    if (time >= today) return "Today";
    if (time >= yesterday) return "Yesterday";
    if (time >= weekAgo) return "Previous 7 days";
    if (time >= thirtyDaysAgo) return "Previous 30 days";
    return "Older";
  };
  const groups: { label: string; items: ChatSummary[] }[] = [];
  for (const session of sessions) {
    const name = label(session.updatedAt);
    const group = groups.find((item) => item.label === name);
    if (group) group.items.push(session);
    else groups.push({ label: name, items: [session] });
  }
  return groups;
}
