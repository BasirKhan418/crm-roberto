/**
 * M03/B3: calendar reminder pass (cron every minute, QA A-01, GET /api/cron/calendar-reminders).
 * - Appointment reminders: (start − minutesBefore) ≤ now and sentAt null → in-app (Notification calendar_reminder
 *   + bell ActivityLog) and/or email, to attendees and the creator. Events that started more than 24 h ago are ignored.
 * - Tasks due within 24 h: task_due_soon once (dueSoonNotifiedAt). Overdue tasks: task_overdue once per
 *   Europe/Luxembourg day (overdueNotifiedOn).
 * Every send is claimed first with a conditional update (sentAt: null / marker ≠ today), so two concurrent or
 * repeated runs never double-send. Wrapped in the optional Redis lock "cron:calendar-reminders" (M03-D1).
 * Only active companies with businessCenter on, and active users.
 */
import mongoose from "mongoose";

import ConnectDb from "@/db/connectDb";
import CalendarEvent from "@/db/models/CalendarEvent";
import Team from "@/db/models/Team";
import { expandOccurrences } from "@/lib/calendar/recurrence";
import Company from "@/db/models/Company";
import Notification from "@/db/models/Notification";
import Task from "@/db/models/Task";
import User from "@/db/models/User";
import { createActivityLog } from "@/db/repository/activity";
import type { CalendarEventRow } from "@/db/repository/calendar";
import { notifyTaskUsers } from "@/db/repository/task";
import { appBaseUrl } from "@/lib/app-url";
import { getManyCompanyEntitlements } from "@/lib/modules/entitlements";
import { withOptionalLock } from "@/lib/cron/optional-lock";
import { timeUntil, timeUntilTexts } from "@/lib/calendar/time-until";
import { sendCalendarReminder } from "@/lib/email";
import { runEtancheitePasses } from "@/lib/etancheite/daily-passes";
import { runFleetDeadlinePass } from "@/lib/fleet/deadline-pass";
import { runDeparturePass } from "@/db/repository/hr-departure";
import { runHrDeadlinePass } from "@/lib/hr/deadline-pass";
import { runVehicleReminderPass } from "@/lib/vehicles/reminder-pass";
import { translate } from "@/lib/i18n/messages";
import { OPEN_TASK_STATUSES } from "@/lib/tasks/constants";
import { BUSINESS_TIME_ZONE, dayBounds, zonedParts } from "@/lib/tasks/dates";

type ObjectIdT = mongoose.Types.ObjectId;

export type CalendarReminderTotals = {
  locked: boolean;
  skippedLocked: boolean;
  eventReminders: number;
  inApp: number;
  emails: number;
  dueSoon: number;
  overdue: number;
  vehicleReminders?: number;
  fleetDeadlines?: number;
  hrDeadlines?: number;
  // Client spec 21 Dec 2026: counts of the waterproofing reminder passes (lib/etancheite/daily-passes.ts).
  etancheite?: Record<string, number>;
  failed: number;
};

const BATCH = 500;
const HOUR_MS = 60 * 60 * 1000;
const MAX_LEAD_MINUTES = 40320;

type Recipient = { _id: ObjectIdT; name?: string | null; email?: string | null; locale?: string | null };

/** Companies (of the given ids) that are active and have the Business Center switched on. */
async function enabledCompanies(ids: ObjectIdT[]): Promise<Map<string, string>> {
  if (ids.length === 0) return new Map();
  const rows = await Company.find({ _id: { $in: ids }, status: { $ne: "suspended" }, deletedAt: null })
    .select("_id name status deletedAt featureFlags")
    .lean<Array<{ _id: ObjectIdT; name?: string; status?: string; deletedAt?: Date | null; featureFlags?: Record<string, boolean> }>>();
  // M09-D12: Business Center from the entitlements (batch loader; legacy flags for companies without a subscription).
  const entitlements = await getManyCompanyEntitlements(
    rows.map((row) => row._id),
    { companies: rows }
  );
  return new Map(
    rows.filter((row) => entitlements.get(String(row._id))?.featureFlags.businessCenter === true).map((row) => [String(row._id), row.name ?? ""])
  );
}

const uniqueIds = (values: unknown[]) => [...new Set(values.filter(Boolean).map(String))].map((id) => new mongoose.Types.ObjectId(id));

function formatWhen(event: Pick<CalendarEventRow, "start" | "allDay">, locale: "en" | "fr"): string {
  const options: Intl.DateTimeFormatOptions = event.allDay
    ? { dateStyle: "full", timeZone: "UTC" }
    : { dateStyle: "full", timeStyle: "short", timeZone: BUSINESS_TIME_ZONE };
  return new Intl.DateTimeFormat(locale === "en" ? "en-GB" : "fr-FR", options).format(new Date(event.start));
}

async function sendEventReminders(now: Date, totals: CalendarReminderTotals) {
  const candidates = await CalendarEvent.find({
    deletedAt: null,
    "reminders.sentAt": null,
    // Repeating internal events are handled per occurrence below.
    recurrence: null,
    start: { $gte: new Date(now.getTime() - 24 * HOUR_MS), $lte: new Date(now.getTime() + MAX_LEAD_MINUTES * 60 * 1000) },
  })
    .sort({ start: 1 })
    .limit(BATCH)
    .select("_id companyId title location start end allDay attendeeUserIds createdBy reminders scope teamIds allStaff")
    .lean<CalendarEventRow[]>();
  const companies = await enabledCompanies(uniqueIds(candidates.map((event) => event.companyId)));

  for (const event of candidates) {
    const companyName = companies.get(String(event.companyId));
    if (companyName === undefined) continue;
    for (const [index, reminder] of (event.reminders ?? []).entries()) {
      if (reminder.sentAt) continue;
      if (new Date(event.start).getTime() - reminder.minutesBefore * 60 * 1000 > now.getTime()) continue;
      // Claim the reminder (only one run wins), and only while the start has not moved.
      // `$type: "null"`, not `: null`: on an array path MongoDB also reads "reminders.<i>.sentAt" as the field "<i>"
      // of every element, which is missing, and `null` matches missing, so every concurrent run would win the claim.
      const claim = await CalendarEvent.updateOne(
        { _id: event._id, companyId: event.companyId, deletedAt: null, start: event.start, [`reminders.${index}.sentAt`]: { $type: "null" } },
        { $set: { [`reminders.${index}.sentAt`]: now } }
      );
      if (claim.modifiedCount !== 1) continue;
      totals.eventReminders += 1;
      await deliverEventReminder(event, reminder.channels ?? [], companyName, totals, now);
    }
  }
  await sendRecurringEventReminders(now, totals);
}

/**
 * Universal Planning spec (18 Dec 2026): repeating internal events. Each reminder remembers the START of the occurrence
 * it was last sent for (`sentAt` = that start), so every occurrence is reminded once, and a run that lost the claim
 * (the value changed) never sends it twice.
 */
async function sendRecurringEventReminders(now: Date, totals: CalendarReminderTotals) {
  const candidates = await CalendarEvent.find({
    deletedAt: null,
    "recurrence.frequency": { $type: "string" },
    "reminders.0": { $exists: true },
    start: { $lte: new Date(now.getTime() + MAX_LEAD_MINUTES * 60 * 1000) },
    $or: [{ "recurrence.until": null }, { "recurrence.until": { $gte: new Date(now.getTime() - 48 * HOUR_MS) } }],
  })
    .limit(BATCH)
    .select("_id companyId title location start end allDay attendeeUserIds createdBy reminders scope teamIds allStaff recurrence")
    .lean<CalendarEventRow[]>();
  if (candidates.length === 0) return;
  const companies = await enabledCompanies(uniqueIds(candidates.map((event) => event.companyId)));
  for (const event of candidates) {
    const companyName = companies.get(String(event.companyId));
    if (companyName === undefined) continue;
    const occurrences = expandOccurrences(
      { start: new Date(event.start), end: new Date(event.end ?? event.start), allDay: Boolean(event.allDay), recurrence: event.recurrence ?? null },
      new Date(now.getTime() - 24 * HOUR_MS),
      new Date(now.getTime() + MAX_LEAD_MINUTES * 60 * 1000)
    );
    for (const [index, reminder] of (event.reminders ?? []).entries()) {
      const lastSent = reminder.sentAt ? new Date(reminder.sentAt).getTime() : null;
      // The latest occurrence whose reminder time has come and that was not reminded yet.
      const due = occurrences.filter((occurrence) => occurrence.start.getTime() - reminder.minutesBefore * 60 * 1000 <= now.getTime() && (lastSent === null || occurrence.start.getTime() > lastSent)).pop();
      if (!due) continue;
      const claim = await CalendarEvent.updateOne(
        { _id: event._id, companyId: event.companyId, deletedAt: null, [`reminders.${index}.sentAt`]: reminder.sentAt ? new Date(reminder.sentAt) : { $type: "null" } },
        { $set: { [`reminders.${index}.sentAt`]: due.start } }
      );
      if (claim.modifiedCount !== 1) continue;
      totals.eventReminders += 1;
      await deliverEventReminder({ ...event, start: due.start, end: due.end }, reminder.channels ?? [], companyName, totals, now);
    }
  }
}

/** Attendees and creator; for internal events also the members of the invited teams, or every member (all staff). */
async function reminderRecipientIds(event: CalendarEventRow): Promise<ObjectIdT[]> {
  const ids: unknown[] = [...(event.attendeeUserIds ?? []), event.createdBy];
  if (event.scope === "internal" && (event.teamIds ?? []).length > 0) {
    const teams = await Team.find({ _id: { $in: event.teamIds }, companyId: event.companyId }).select("memberUserIds leaderUserId").lean<Array<{ memberUserIds?: ObjectIdT[]; leaderUserId?: ObjectIdT | null }>>();
    for (const team of teams) ids.push(...(team.memberUserIds ?? []), team.leaderUserId);
  }
  return uniqueIds(ids);
}

async function deliverEventReminder(event: CalendarEventRow, channels: string[], companyName: string, totals: CalendarReminderTotals, sentAt: Date) {
  const everyone = event.scope === "internal" && event.allStaff;
  const recipients = await User.find({
    ...(everyone ? { role: { $nin: ["external_accountant", "super_admin"] } } : { _id: { $in: await reminderRecipientIds(event) } }),
    companyId: event.companyId,
    account_status: { $ne: "suspended" },
    accessRevokedAt: null,
    invitationStatus: { $ne: "revoked" },
  })
    .select("_id name email locale")
    .lean<Recipient[]>();
  const url = `${appBaseUrl()}/calendar?event=${String(event._id)}`;
  for (const recipient of recipients) {
    const locale = recipient.locale === "en" ? "en" : "fr";
    const when = formatWhen(event, locale);
    // QA A-11: time left from the moment this run sends (the pass runs every minute, so ≤ 1 minute late).
    const startsIn = timeUntilTexts(timeUntil(event, sentAt, locale), locale);
    try {
      if (channels.includes("in_app")) {
        await createActivityLog(
          String(recipient._id),
          { action: "calendar_reminder", entityType: "calendar", entityName: event.title, entityId: String(event._id), metadata: { start: new Date(event.start).toISOString() } },
          String(event.companyId)
        );
        await Notification.create({
          companyId: event.companyId,
          userId: recipient._id,
          type: "calendar_reminder",
          title: translate(locale, "calendar.notification.reminderTitle", { title: event.title }),
          message: translate(locale, "calendar.notification.reminderMessage", { startsIn: startsIn.short, when }),
        });
        totals.inApp += 1;
      }
      if (channels.includes("email") && recipient.email) {
        await sendCalendarReminder({
          to: recipient.email,
          recipientName: recipient.name ?? "",
          companyName,
          companyId: event.companyId,
          title: event.title,
          when,
          startsIn,
          location: event.location ?? null,
          url,
          locale,
        });
        totals.emails += 1;
      }
    } catch (error) {
      totals.failed += 1;
      console.error("[calendar reminders] delivery failed", { eventId: String(event._id), userId: String(recipient._id), error });
    }
  }
}

type TaskCandidate = { _id: ObjectIdT; companyId: ObjectIdT; title: string; assigneeId: ObjectIdT };

async function sendTaskReminders(now: Date, totals: CalendarReminderTotals) {
  const open = [...OPEN_TASK_STATUSES];
  const today = dayBounds(now);
  const parts = zonedParts(now);
  const todayKey = `${parts.year}-${String(parts.month).padStart(2, "0")}-${String(parts.day).padStart(2, "0")}`;

  const [dueSoon, overdue] = await Promise.all([
    Task.find({ deletedAt: null, status: { $in: open }, assigneeId: { $ne: null }, dueDate: { $gt: now, $lte: new Date(now.getTime() + 24 * HOUR_MS) }, dueSoonNotifiedAt: null })
      .limit(BATCH)
      .select("_id companyId title assigneeId")
      .lean<TaskCandidate[]>(),
    Task.find({ deletedAt: null, status: { $in: open }, assigneeId: { $ne: null }, dueDate: { $lt: today.start }, overdueNotifiedOn: { $ne: todayKey } })
      .limit(BATCH)
      .select("_id companyId title assigneeId")
      .lean<TaskCandidate[]>(),
  ]);
  const companies = await enabledCompanies(uniqueIds([...dueSoon, ...overdue].map((task) => task.companyId)));

  for (const task of dueSoon) {
    if (!companies.has(String(task.companyId))) continue;
    const claim = await Task.updateOne({ _id: task._id, companyId: task.companyId, dueSoonNotifiedAt: null }, { $set: { dueSoonNotifiedAt: now } });
    if (claim.modifiedCount !== 1) continue;
    await notifyTaskUsers({ companyId: task.companyId, task, type: "task_due_soon", userIds: [task.assigneeId], actorId: "" });
    totals.dueSoon += 1;
  }
  for (const task of overdue) {
    if (!companies.has(String(task.companyId))) continue;
    const claim = await Task.updateOne({ _id: task._id, companyId: task.companyId, overdueNotifiedOn: { $ne: todayKey } }, { $set: { overdueNotifiedOn: todayKey } });
    if (claim.modifiedCount !== 1) continue;
    await notifyTaskUsers({ companyId: task.companyId, task, type: "task_overdue", userIds: [task.assigneeId], actorId: "" });
    totals.overdue += 1;
  }
}

export async function runCalendarReminderPass(now: Date = new Date()): Promise<CalendarReminderTotals> {
  await ConnectDb();
  const totals: CalendarReminderTotals = { locked: false, skippedLocked: false, eventReminders: 0, inApp: 0, emails: 0, dueSoon: 0, overdue: 0, failed: 0 };
  const outcome = await withOptionalLock("cron:calendar-reminders", 600, async () => {
    await sendEventReminders(now, totals);
    await sendTaskReminders(now, totals);
    // Garage sector: vehicle maintenance reminders (bell + optional customer email).
    const vehicles = await runVehicleReminderPass(now);
    totals.vehicleReminders = vehicles.company + vehicles.customer;
    totals.failed += vehicles.failed;
    // Fleet & equipment: maintenance / inspection / insurance deadlines (bell to assigned employees and managers).
    const fleet = await runFleetDeadlinePass(now);
    totals.fleetDeadlines = fleet.notified;
    totals.failed += fleet.failed;
    // Human resources (29 Dec 2026): qualifications, health appointments, trial periods and contracts.
    const hr = await runHrDeadlinePass(now);
    totals.hrDeadlines = hr.notified;
    totals.failed += hr.failed;
    // People whose last day has passed: access to this company closed, teams left, HR told.
    totals.failed += (await runDeparturePass(now)).failed;
    // Client spec 21 Dec 2026: tender deadlines, company documents, client reports, retention, site sheets…
    const etancheite = await runEtancheitePasses(now);
    totals.etancheite = etancheite;
    totals.failed += etancheite.failed ?? 0;
  });
  if (!outcome.ran) totals.skippedLocked = true;
  else totals.locked = outcome.locked;
  return totals;
}
