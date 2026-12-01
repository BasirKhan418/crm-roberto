/**
 * M03/F3: list groups of the task pages (client-safe). Europe/Luxembourg days (M03-D17):
 * overdue (open and due before today) · today · this week (until Sunday) · later · no date · closed (done or
 * cancelled, whatever the date).
 */
import { BUSINESS_TIME_ZONE, dayBounds, dayStartOffset, zonedMidnight, zonedParts } from "@/lib/tasks/dates";

export const TASK_GROUPS = ["overdue", "today", "thisWeek", "later", "noDate", "closed"] as const;
export type TaskGroup = (typeof TASK_GROUPS)[number];

const WEEKDAY_INDEX: Record<string, number> = { Mon: 0, Tue: 1, Wed: 2, Thu: 3, Fri: 4, Sat: 5, Sun: 6 };

/** Start of next Monday (Luxembourg) = end of the current week. */
export function endOfWeek(now: Date): Date {
  const weekday = new Intl.DateTimeFormat("en-US", { weekday: "short", timeZone: BUSINESS_TIME_ZONE }).format(now);
  return dayStartOffset(now, 7 - (WEEKDAY_INDEX[weekday] ?? 0));
}

export function taskGroup(task: { dueDate?: string | Date | null; status: string }, now = new Date()): TaskGroup {
  if (task.status === "done" || task.status === "cancelled") return "closed";
  if (!task.dueDate) return "noDate";
  const at = new Date(task.dueDate).getTime();
  const { start, end } = dayBounds(now);
  if (at < start.getTime()) return "overdue";
  if (at < end.getTime()) return "today";
  if (at < endOfWeek(now).getTime()) return "thisWeek";
  return "later";
}

/** Monday 00:00 (Luxembourg) of the current week. */
export function startOfWeek(now: Date): Date {
  const weekday = new Intl.DateTimeFormat("en-US", { weekday: "short", timeZone: BUSINESS_TIME_ZONE }).format(now);
  return dayStartOffset(now, -(WEEKDAY_INDEX[weekday] ?? 0));
}

/** Supervision periods (M03 §6 F3): this week (Mon–Sun) or this month, Luxembourg days. */
export function supervisionPeriod(kind: "week" | "month", now = new Date()): { from: string; to: string } {
  if (kind === "week") return { from: startOfWeek(now).toISOString(), to: endOfWeek(now).toISOString() };
  const { year, month } = zonedParts(now);
  const from = zonedMidnight(year, month, 1);
  const to = month === 12 ? zonedMidnight(year + 1, 1, 1) : zonedMidnight(year, month + 1, 1);
  return { from: from.toISOString(), to: to.toISOString() };
}
