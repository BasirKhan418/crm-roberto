/**
 * M05/B5 §2: schedules the site reminders of an assignment in the ScheduledNotification outbox.
 * scheduleForAssignment() computes every reminder from now on (lib/reminders/constants.ts planAssignmentReminders:
 * each day × start/departure time × offset × channel of the project's effective rules, past instants skipped, days
 * of an approved full-day absence skipped), upserts them by dedupeKey (idempotent; a cancelled row comes back when
 * it applies again; sent / sending / failed rows are never touched) and cancels the pending rows of the assignment
 * that no longer apply (time or dates changed, rule changed, absence approved, assignment deleted).
 *
 * Registered on assignment and absence changes when this module is loaded (the repositories load it lazily,
 * M05-D18 pattern). Assignment reminders always go to the planned person (M05-D21). Server-only.
 */
import mongoose from "mongoose";

import ConnectDb from "@/db/connectDb";
import AbsenceRequest from "@/db/models/AbsenceRequest";
import Project from "@/db/models/Project";
import ProjectAssignment from "@/db/models/ProjectAssignment";
import ScheduledNotification from "@/db/models/ScheduledNotification";
import User from "@/db/models/User";
import { onAbsenceChange } from "@/db/repository/absence";
import { listAssignmentsInRange, onAssignmentChange, type AssignmentRow } from "@/db/repository/assignment";
import { effectiveRules, isSmsEnabled } from "@/db/repository/reminder-rule";
import { businessToday } from "@/lib/calendar/view";
import { translate } from "@/lib/i18n/messages";
import { localeOf, type NotifyLocale } from "@/lib/notifications/notify";
import { dateToDay, dayToDate } from "@/lib/planning/constants";
import { fullAbsentDays, planAssignmentReminders, type PlannedReminder } from "@/lib/reminders/constants";

type ObjectIdT = mongoose.Types.ObjectId;
type IdLike = ObjectIdT | string;

const toObjectId = (value: IdLike) => (typeof value === "string" ? new mongoose.Types.ObjectId(value) : value);

export const ASSIGNMENT_SOURCE = "assignment";

export type ScheduleResult = { scheduled: number; cancelled: number };

/** Short localized day, e.g. "Mon 7 Dec" / "lun. 7 déc." (the day string is a calendar date, formatted in UTC). */
export function formatReminderDay(day: string, locale: NotifyLocale): string {
  return new Intl.DateTimeFormat(locale === "fr" ? "fr-FR" : "en-GB", { weekday: "short", day: "numeric", month: "short", timeZone: "UTC" }).format(dayToDate(day));
}

export function assignmentReminderPayload(reminder: Pick<PlannedReminder, "event" | "time" | "day">, project: { number: string; name: string }, locale: NotifyLocale, assignmentId: string) {
  const titleKey = reminder.event === "assignment_departure" ? "siteReminders.notification.departureTitle" : "siteReminders.notification.startTitle";
  return {
    title: translate(locale, titleKey, { time: reminder.time, number: project.number }),
    body: translate(locale, "siteReminders.notification.message", { name: project.name, day: formatReminderDay(reminder.day, locale) }),
    url: "/field",
    tag: `assign:${assignmentId}:${reminder.day}`,
  };
}

/** Cancels the pending reminders of an assignment, except `keep` (dedupe keys still wanted). */
async function cancelPending(companyId: ObjectIdT, assignmentId: ObjectIdT, keep: string[] = []): Promise<number> {
  const result = await ScheduledNotification.updateMany(
    { companyId, sourceType: ASSIGNMENT_SOURCE, sourceId: assignmentId, status: "pending", ...(keep.length ? { dedupeKey: { $nin: keep } } : {}) },
    { $set: { status: "cancelled", lastError: "no_longer_applies" } }
  );
  return result.modifiedCount;
}

/** Days of the assignment covered by an approved full-day absence of the person. */
async function absentDaysOf(companyId: ObjectIdT, row: Pick<AssignmentRow, "userId" | "startDate" | "endDate">): Promise<Set<string>> {
  const from = dateToDay(row.startDate);
  const to = dateToDay(row.endDate);
  const absences = await AbsenceRequest.find({ companyId, userId: row.userId, status: "approved", startDate: { $lte: row.endDate }, endDate: { $gte: row.startDate } })
    .select("startDate endDate halfDayStart halfDayEnd")
    .lean<Array<{ startDate: Date; endDate: Date; halfDayStart?: boolean; halfDayEnd?: boolean }>>();
  const days = new Set<string>();
  for (const absence of absences) {
    for (const day of fullAbsentDays({ startDay: dateToDay(absence.startDate), endDay: dateToDay(absence.endDate), halfDayStart: absence.halfDayStart, halfDayEnd: absence.halfDayEnd }, from, to)) days.add(day);
  }
  return days;
}

export async function scheduleForAssignment(companyIdLike: IdLike, assignmentIdLike: IdLike, options: { now?: Date } = {}): Promise<ScheduleResult> {
  await ConnectDb();
  const companyId = toObjectId(companyIdLike);
  const assignmentId = toObjectId(assignmentIdLike);
  const now = options.now ?? new Date();

  const row = await ProjectAssignment.findOne({ _id: assignmentId, companyId }).lean<AssignmentRow | null>();
  if (!row || row.deletedAt) return { scheduled: 0, cancelled: await cancelPending(companyId, assignmentId) };
  const project = await Project.findOne({ _id: row.projectId, companyId })
    .select("number name status deletedAt")
    .lean<{ number?: string; name?: string; status?: string; deletedAt?: Date | null } | null>();
  if (!project || project.deletedAt || project.status === "completed" || project.status === "cancelled") {
    return { scheduled: 0, cancelled: await cancelPending(companyId, assignmentId) };
  }
  const user = await User.findOne({ _id: row.userId, companyId }).select("locale").lean<{ locale?: string | null } | null>();
  if (!user) return { scheduled: 0, cancelled: await cancelPending(companyId, assignmentId) };

  const [rules, smsAllowed, absentDays] = await Promise.all([effectiveRules(companyId, row.projectId), isSmsEnabled(companyId), absentDaysOf(companyId, row)]);
  const planned = planAssignmentReminders({
    assignment: { id: String(row._id), startDay: dateToDay(row.startDate), endDay: dateToDay(row.endDate), startTime: row.startTime, departureTime: row.departureTime },
    rules,
    absentDays,
    now,
    smsAllowed,
  });
  const keys = planned.map((reminder) => reminder.dedupeKey);
  const cancelled = await cancelPending(companyId, assignmentId, keys);
  if (planned.length === 0) return { scheduled: 0, cancelled };

  const locale = localeOf(user.locale);
  const names = { number: project.number ?? "", name: project.name ?? "" };
  const existing = await ScheduledNotification.find({ companyId, dedupeKey: { $in: keys } })
    .select("dedupeKey status")
    .lean<Array<{ dedupeKey: string; status: string }>>();
  const statusByKey = new Map(existing.map((item) => [item.dedupeKey, item.status]));

  const fields = (reminder: PlannedReminder) => ({
    userId: row.userId,
    channel: reminder.channel,
    sendAt: reminder.sendAt,
    payload: assignmentReminderPayload(reminder, names, locale, String(row._id)),
    sourceType: ASSIGNMENT_SOURCE,
    sourceId: row._id,
    event: reminder.event,
    day: reminder.day,
    offsetMinutes: reminder.offsetMinutes,
  });

  const updates = planned.filter((reminder) => {
    const status = statusByKey.get(reminder.dedupeKey);
    return status === "pending" || status === "cancelled";
  });
  const inserts = planned.filter((reminder) => !statusByKey.has(reminder.dedupeKey));
  if (updates.length > 0) {
    await ScheduledNotification.bulkWrite(
      updates.map((reminder) => ({
        updateOne: {
          // Only rows still pending or cancelled: a row claimed meanwhile (sending / sent) is left alone.
          filter: { companyId, dedupeKey: reminder.dedupeKey, status: { $in: ["pending", "cancelled"] } },
          update: { $set: { ...fields(reminder), status: "pending", lastError: null } },
        },
      })),
      { ordered: false }
    );
  }
  if (inserts.length > 0) {
    try {
      await ScheduledNotification.insertMany(
        inserts.map((reminder) => ({ companyId, dedupeKey: reminder.dedupeKey, status: "pending", ...fields(reminder) })),
        { ordered: false }
      );
    } catch (error) {
      // A concurrent scheduling of the same assignment inserted some keys first: they are equivalent rows.
      if ((error as { code?: number })?.code !== 11000 && !String((error as Error)?.message ?? "").includes("E11000")) throw error;
    }
  }
  return { scheduled: planned.length, cancelled };
}

/** Re-plans every assignment of `userId` overlapping [from, to] (absence approved, rejected or cancelled). */
export async function rescheduleUserRange(companyId: IdLike, userId: IdLike, from: string, to: string, options: { now?: Date } = {}): Promise<number> {
  const rows = await listAssignmentsInRange({ companyId, from, to, userId: String(userId) });
  for (const row of rows) await scheduleForAssignment(companyId, row._id, options);
  return rows.length;
}

/**
 * Re-plans the assignments that still have days ahead, for the whole company or one project (reminder rules
 * changed). Sequential: bounded by the number of current and future assignments.
 */
export async function rescheduleScope(companyIdLike: IdLike, projectId: IdLike | null, options: { now?: Date } = {}): Promise<number> {
  await ConnectDb();
  const companyId = toObjectId(companyIdLike);
  const today = dayToDate(businessToday(options.now ?? new Date()));
  const rows = await ProjectAssignment.find({ companyId, deletedAt: null, endDate: { $gte: today }, ...(projectId ? { projectId: toObjectId(projectId) } : {}) })
    .select("_id")
    .lean<Array<{ _id: ObjectIdT }>>();
  for (const row of rows) await scheduleForAssignment(companyId, row._id, options);
  return rows.length;
}

onAssignmentChange(async (companyId, change) => {
  await scheduleForAssignment(companyId, change.assignment._id);
});

onAbsenceChange(async (companyId, change) => {
  await rescheduleUserRange(companyId, change.absence.userId, dateToDay(change.absence.startDate), dateToDay(change.absence.endDate));
});
