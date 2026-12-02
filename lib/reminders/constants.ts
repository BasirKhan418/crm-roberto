/**
 * M05/B5: construction reminder rules and the pure scheduling maths (no DB). Days are "YYYY-MM-DD" Luxembourg dates,
 * times "HH:mm" Luxembourg wall times, converted with zonedWallTimeToUtc (DST-safe, M05-D3).
 */
import { zonedWallTimeToUtc } from "@/lib/calendar/view";
import { eachDay, isTimeString } from "@/lib/planning/constants";

export const REMINDER_EVENTS = ["assignment_start", "assignment_departure", "checklist_incomplete", "task_due"] as const;
export type ReminderEvent = (typeof REMINDER_EVENTS)[number];
/** Events configurable in M05 (task_due stays in the enum; M03's calendar pass already reminds due tasks, M05-D22). */
export const SITE_REMINDER_EVENTS = ["assignment_start", "assignment_departure", "checklist_incomplete"] as const;
export type SiteReminderEvent = (typeof SITE_REMINDER_EVENTS)[number];

export const REMINDER_CHANNELS = ["push", "email", "sms"] as const;
export type ReminderChannel = (typeof REMINDER_CHANNELS)[number];
export const DELIVERY_CHANNELS = ["push", "email", "sms", "in_app"] as const;
export type DeliveryChannel = (typeof DELIVERY_CHANNELS)[number];

export const REMINDER_RECIPIENTS = ["assignees", "supervisor", "managers"] as const;
export type ReminderRecipients = (typeof REMINDER_RECIPIENTS)[number];

export const SCHEDULED_STATUSES = ["pending", "sending", "sent", "failed", "cancelled"] as const;
export type ScheduledStatus = (typeof SCHEDULED_STATUSES)[number];

export const REMINDER_OFFSET_MIN = 5;
export const REMINDER_OFFSET_MAX = 2880;
export const REMINDER_OFFSETS_MAX_COUNT = 6;
/** UI presets: 30 min, 1 h, 2 h, 1 day. */
export const REMINDER_OFFSET_PRESETS = [30, 60, 120, 1440] as const;

/** Dispatcher limits (M05 §B5.4). */
export const DISPATCH_LIMIT = 500;
export const DISPATCH_CLAIM_BUDGET_MS = 40_000;
export const DISPATCH_LOOKAHEAD_MS = 30_000;
export const DISPATCH_MAX_ATTEMPTS = 3;
export const DISPATCH_RETRY_DELAY_MS = 5 * 60_000;
export const DISPATCH_CONCURRENCY = 10;
/** A row left in "sending" longer than this (crashed run) goes back to the queue. */
export const DISPATCH_STALE_SENDING_MS = 10 * 60_000;
export const DISPATCH_LOCK_KEY = "cron:construction-reminders";
export const DISPATCH_LOCK_TTL_SECONDS = 240;

export type ReminderRuleValue = {
  event: SiteReminderEvent;
  offsetsMinutes: number[];
  channels: ReminderChannel[];
  recipients: ReminderRecipients;
  isActive: boolean;
};

/** Company defaults created lazily (M05 §B5.1); departure reminders exist but start inactive. */
export const DEFAULT_REMINDER_RULES: Record<SiteReminderEvent, ReminderRuleValue> = {
  assignment_start: { event: "assignment_start", offsetsMinutes: [120, 60], channels: ["push", "email"], recipients: "assignees", isActive: true },
  assignment_departure: { event: "assignment_departure", offsetsMinutes: [60], channels: ["push"], recipients: "assignees", isActive: false },
  checklist_incomplete: { event: "checklist_incomplete", offsetsMinutes: [60], channels: ["push"], recipients: "supervisor", isActive: true },
};

export function isSiteReminderEvent(value: unknown): value is SiteReminderEvent {
  return typeof value === "string" && (SITE_REMINDER_EVENTS as readonly string[]).includes(value);
}

/** Offsets as stored: integers 5..2880, unique, largest first. */
export function normalizeOffsets(offsets: readonly number[]): number[] {
  return [...new Set(offsets.filter((value) => Number.isInteger(value) && value >= REMINDER_OFFSET_MIN && value <= REMINDER_OFFSET_MAX))].sort((a, b) => b - a);
}

const EVENT_KEY: Record<"assignment_start" | "assignment_departure", string> = { assignment_start: "start", assignment_departure: "departure" };

/** M05 §4.4 example "assign:<assignmentId>:start:-60:push:2026-12-02". */
export function assignmentDedupeKey(assignmentId: string, event: "assignment_start" | "assignment_departure", offsetMinutes: number, channel: DeliveryChannel, day: string): string {
  return `assign:${assignmentId}:${EVENT_KEY[event]}:-${offsetMinutes}:${channel}:${day}`;
}

/** One checklist reminder per site, day, offset, channel and recipient. */
export function checklistDedupeKey(projectId: string, day: string, offsetMinutes: number, channel: DeliveryChannel, userId: string): string {
  return `checklist:${projectId}:${day}:-${offsetMinutes}:${channel}:${userId}`;
}

/** Instant of a reminder: Luxembourg wall time of `day` + `time`, minus the offset. */
export function reminderSendAt(day: string, time: string, offsetMinutes: number): Date {
  return new Date(zonedWallTimeToUtc(day, time).getTime() - offsetMinutes * 60_000);
}

export type AssignmentForPlan = {
  id: string;
  startDay: string;
  endDay: string;
  startTime: string | null;
  departureTime: string | null;
};

export type PlannedReminder = {
  dedupeKey: string;
  event: "assignment_start" | "assignment_departure";
  day: string;
  time: string;
  offsetMinutes: number;
  channel: ReminderChannel;
  sendAt: Date;
};

/**
 * Every reminder an assignment needs from `now` on: each day × event (start time / departure time) × offset × channel
 * of the active rules. Past instants are skipped; absent days (approved full-day absence) are skipped; SMS only
 * when the company allows it. Pure: the caller upserts the result and cancels pending rows not in it.
 */
export function planAssignmentReminders(params: {
  assignment: AssignmentForPlan;
  rules: Partial<Record<SiteReminderEvent, ReminderRuleValue>>;
  absentDays: ReadonlySet<string>;
  now: Date;
  smsAllowed: boolean;
}): PlannedReminder[] {
  const { assignment, rules, absentDays, now } = params;
  const planned: PlannedReminder[] = [];
  const events = [
    ["assignment_start", assignment.startTime],
    ["assignment_departure", assignment.departureTime],
  ] as const;
  const days = eachDay(assignment.startDay, assignment.endDay);
  for (const [event, time] of events) {
    const rule = rules[event];
    if (!rule?.isActive || !isTimeString(time)) continue;
    const channels = rule.channels.filter((channel) => channel !== "sms" || params.smsAllowed);
    const offsets = normalizeOffsets(rule.offsetsMinutes);
    for (const day of days) {
      if (absentDays.has(day)) continue;
      for (const offsetMinutes of offsets) {
        const sendAt = reminderSendAt(day, time, offsetMinutes);
        if (sendAt.getTime() <= now.getTime()) continue;
        for (const channel of channels) {
          planned.push({ dedupeKey: assignmentDedupeKey(assignment.id, event, offsetMinutes, channel, day), event, day, time, offsetMinutes, channel, sendAt });
        }
      }
    }
  }
  return planned;
}

/** Full absent days of an approved absence inside [from, to] (half days keep their reminders). */
export function fullAbsentDays(absence: { startDay: string; endDay: string; halfDayStart?: boolean; halfDayEnd?: boolean }, from: string, to: string): string[] {
  return eachDay(absence.startDay, absence.endDay).filter((day) => {
    if (day < from || day > to) return false;
    if (day === absence.startDay && absence.halfDayStart) return false;
    if (day === absence.endDay && absence.halfDayEnd) return false;
    return true;
  });
}

/** Next attempt after a failed delivery: retry in 5 min up to 3 attempts, then failed. */
export function retryDecision(attempts: number, now: Date): { status: "pending"; sendAt: Date } | { status: "failed" } {
  return attempts < DISPATCH_MAX_ATTEMPTS ? { status: "pending", sendAt: new Date(now.getTime() + DISPATCH_RETRY_DELAY_MS) } : { status: "failed" };
}
