/**
 * M05/B5 §4: construction reminder dispatcher (cron /api/cron/construction-reminders, every 5 minutes).
 *  1. Optional Redis lock "cron:construction-reminders" (240 s; M03-D1 pattern: unlocked when Redis is absent, the
 *     claims below keep it idempotent).
 *  2. Stale "sending" rows (a crashed run, > 10 min) go back to the queue (or fail after 3 attempts).
 *  3. Checklist reminders are computed now, not pre-scheduled (M05 §B5.2): for each active construction company,
 *     each project/day of the next 3 days with a start time, when the site's earliest start − offset is due and the
 *     site has not started, and the day's checklist is not completed → one row per recipient and channel
 *     (dedupeKey unique, so a site is reminded once per offset).
 *  4. Due rows (sendAt ≤ now + 30 s, oldest first, ≤ 500) are claimed one by one with an atomic
 *     findOneAndUpdate pending → sending (two overlapping runs never deliver a row twice), re-validated (assignment
 *     still active, project planned / in progress, person not absent, checklist still open, recipient active and
 *     accepting the channel), delivered, then marked sent / cancelled, or retried (+5 min, 3 attempts) / failed.
 *     No new claim after 40 s.
 * Delivery: push = bell entry + Notification + Web Push through notifyUsers (M05-D23), email =
 * sendConstructionReminder, sms = lib/sms/provider.ts (company option + phone + prefs.sms), in_app = bell only.
 * Server-only.
 */
import mongoose from "mongoose";

import ConnectDb from "@/db/connectDb";
import AbsenceRequest from "@/db/models/AbsenceRequest";
import Company from "@/db/models/Company";
import Project from "@/db/models/Project";
import ProjectAssignment from "@/db/models/ProjectAssignment";
import ProjectChecklist from "@/db/models/ProjectChecklist";
import ReminderRule from "@/db/models/ReminderRule";
import ScheduledNotification from "@/db/models/ScheduledNotification";
import User from "@/db/models/User";
import { isSmsEnabled, listCompanyRules } from "@/db/repository/reminder-rule";
import { appBaseUrl } from "@/lib/app-url";
import { addDays, businessToday, zonedWallTimeToUtc } from "@/lib/calendar/view";
import { DEFAULT_TEMPLATE_ITEMS } from "@/lib/checklists/constants";
import { withOptionalLock } from "@/lib/cron/optional-lock";
import { sendConstructionReminder } from "@/lib/email";
import { translate } from "@/lib/i18n/messages";
import { findCompaniesWithFeature } from "@/lib/modules/entitlements";
import { localeOf, notifyUsers } from "@/lib/notifications/notify";
import { managerIdsFor } from "@/lib/notifications/recipients";
import { dateToDay, dayToDate, eachDay } from "@/lib/planning/constants";
import {
  checklistDedupeKey,
  DISPATCH_CLAIM_BUDGET_MS,
  DISPATCH_CONCURRENCY,
  DISPATCH_LIMIT,
  DISPATCH_LOCK_KEY,
  DISPATCH_LOCK_TTL_SECONDS,
  DISPATCH_LOOKAHEAD_MS,
  DISPATCH_MAX_ATTEMPTS,
  DISPATCH_STALE_SENDING_MS,
  normalizeOffsets,
  retryDecision,
  type DeliveryChannel,
  type ReminderRuleValue,
} from "@/lib/reminders/constants";
import { getSmsProvider } from "@/lib/sms/provider";

type ObjectIdT = mongoose.Types.ObjectId;

export const CHECKLIST_SOURCE = "checklist";
/** Checklist reminders look this many days ahead (largest offset 2880 min = 2 days). */
const CHECKLIST_DAYS_AHEAD = 2;
const ACTIVE_PROJECT_STATUSES = ["planned", "in_progress"];

export type DispatchTotals = {
  ran: boolean;
  locked: boolean;
  skippedLocked: boolean;
  recovered: number;
  checklistQueued: number;
  claimed: number;
  sent: number;
  cancelled: number;
  retried: number;
  failed: number;
  stoppedEarly: boolean;
  durationMs: number;
};

type ScheduledRow = {
  _id: ObjectIdT;
  companyId: ObjectIdT;
  userId: ObjectIdT;
  channel: DeliveryChannel;
  sendAt: Date;
  dedupeKey: string;
  payload?: { title?: string; body?: string; url?: string; tag?: string | null };
  sourceType?: string | null;
  sourceId?: ObjectIdT | null;
  day?: string | null;
  attempts?: number;
};

type RecipientRow = {
  _id: ObjectIdT;
  name?: string;
  email?: string;
  locale?: string | null;
  phone?: string | null;
  account_status?: string;
  accessRevokedAt?: Date | null;
  invitationStatus?: string;
  notificationPrefs?: { push?: boolean; email?: boolean; sms?: boolean } | null;
};

type Outcome = { status: "sent" } | { status: "cancelled"; reason: string } | { status: "error"; reason: string };

const emptyTotals = (): DispatchTotals => ({
  ran: false,
  locked: false,
  skippedLocked: false,
  recovered: 0,
  checklistQueued: 0,
  claimed: 0,
  sent: 0,
  cancelled: 0,
  retried: 0,
  failed: 0,
  stoppedEarly: false,
  durationMs: 0,
});

const isDuplicateKeyError = (error: unknown) => (error as { code?: number })?.code === 11000 || String((error as Error)?.message ?? "").includes("E11000");

// ── 2. stale "sending" rows ────────────────────────────────────────────────────

async function recoverStale(now: Date): Promise<number> {
  const result = await ScheduledNotification.updateMany(
    { status: "sending", claimedAt: { $lt: new Date(now.getTime() - DISPATCH_STALE_SENDING_MS) } },
    [
      { $set: { attempts: { $add: [{ $ifNull: ["$attempts", 0] }, 1] } } },
      {
        $set: {
          status: { $cond: [{ $gte: ["$attempts", DISPATCH_MAX_ATTEMPTS] }, "failed", "pending"] },
          lastError: "stale_sending",
          sendAt: now,
          claimedAt: null,
        },
      },
    ],
    { updatePipeline: true }
  );
  return result.modifiedCount;
}

// ── 3. checklist reminders, computed at dispatch time ─────────────────────────

/** checklist_incomplete rule of each project (override, else company default). */
async function checklistRules(companyId: ObjectIdT, projectIds: ObjectIdT[]): Promise<(projectId: string) => ReminderRuleValue> {
  const companyRule = (await listCompanyRules(companyId)).find((rule) => rule.event === "checklist_incomplete")!;
  const overrides = await ReminderRule.find({ companyId, projectId: { $in: projectIds }, event: "checklist_incomplete" })
    .select("projectId offsetsMinutes channels recipients isActive")
    .lean<Array<{ projectId: ObjectIdT; offsetsMinutes?: number[]; channels?: ReminderRuleValue["channels"]; recipients?: ReminderRuleValue["recipients"]; isActive?: boolean }>>();
  const byProject = new Map(
    overrides.map((row) => [
      String(row.projectId),
      {
        event: "checklist_incomplete" as const,
        offsetsMinutes: normalizeOffsets(row.offsetsMinutes ?? companyRule.offsetsMinutes),
        channels: row.channels ?? companyRule.channels,
        recipients: row.recipients ?? companyRule.recipients,
        isActive: row.isActive !== false,
      },
    ])
  );
  return (projectId) => byProject.get(projectId) ?? companyRule;
}

async function queueChecklistRemindersFor(companyId: ObjectIdT, now: Date): Promise<number> {
  const today = businessToday(now);
  const days = eachDay(today, addDays(today, CHECKLIST_DAYS_AHEAD));
  const assignments = await ProjectAssignment.find({
    companyId,
    deletedAt: null,
    startDate: { $lte: dayToDate(days[days.length - 1]) },
    endDate: { $gte: dayToDate(today) },
    startTime: { $ne: null },
  })
    .select("projectId userId startDate endDate startTime")
    .lean<Array<{ projectId: ObjectIdT; userId: ObjectIdT; startDate: Date; endDate: Date; startTime: string }>>();
  if (assignments.length === 0) return 0;

  // project/day → earliest start + people planned that day.
  const sites = new Map<string, { projectId: string; day: string; start: string; userIds: Set<string> }>();
  for (const assignment of assignments) {
    const from = dateToDay(assignment.startDate);
    const to = dateToDay(assignment.endDate);
    for (const day of days) {
      if (day < from || day > to) continue;
      const key = `${assignment.projectId}:${day}`;
      const site = sites.get(key) ?? { projectId: String(assignment.projectId), day, start: assignment.startTime, userIds: new Set<string>() };
      if (assignment.startTime < site.start) site.start = assignment.startTime;
      site.userIds.add(String(assignment.userId));
      sites.set(key, site);
    }
  }

  const due = [...sites.values()].filter((site) => zonedWallTimeToUtc(site.day, site.start).getTime() > now.getTime());
  if (due.length === 0) return 0;
  const projectIds = [...new Set(due.map((site) => site.projectId))].map((id) => new mongoose.Types.ObjectId(id));
  const projects = await Project.find({ companyId, _id: { $in: projectIds }, deletedAt: null, status: { $in: ACTIVE_PROJECT_STATUSES } })
    .select("number name supervisorId")
    .lean<Array<{ _id: ObjectIdT; number?: string; name?: string; supervisorId?: ObjectIdT | null }>>();
  const projectById = new Map(projects.map((project) => [String(project._id), project]));
  if (projectById.size === 0) return 0;

  const checklists = await ProjectChecklist.find({ companyId, projectId: { $in: projectIds }, date: { $in: days.map(dayToDate) } })
    .select("projectId date status items.required items.confirmed")
    .lean<Array<{ projectId: ObjectIdT; date: Date; status: string; items?: Array<{ required?: boolean; confirmed?: boolean }> }>>();
  const checklistOf = new Map(checklists.map((checklist) => [`${checklist.projectId}:${dateToDay(checklist.date)}`, checklist]));
  const ruleOf = await checklistRules(companyId, projectIds);
  const smsAllowed = await isSmsEnabled(companyId);
  const defaultRequired = DEFAULT_TEMPLATE_ITEMS.length;
  let managers: string[] | null = null;

  const rows: Array<Record<string, unknown> & { userId: ObjectIdT }> = [];
  for (const site of due) {
    const project = projectById.get(site.projectId);
    if (!project) continue;
    const checklist = checklistOf.get(`${site.projectId}:${site.day}`);
    if (checklist?.status === "completed") continue;
    const rule = ruleOf(site.projectId);
    if (!rule.isActive) continue;
    const start = zonedWallTimeToUtc(site.day, site.start);
    const missing = checklist ? (checklist.items ?? []).filter((item) => item.required !== false && !item.confirmed).length : defaultRequired;

    let recipients: string[] = [];
    if (rule.recipients === "assignees") recipients = [...site.userIds];
    else if (rule.recipients === "supervisor" && project.supervisorId) recipients = [String(project.supervisorId)];
    if (recipients.length === 0) {
      // "managers", or a site without a supervisor: the planning managers.
      managers ??= await managerIdsFor(companyId, "planning");
      recipients = managers;
    }
    for (const offsetMinutes of normalizeOffsets(rule.offsetsMinutes)) {
      const sendAt = new Date(start.getTime() - offsetMinutes * 60_000);
      if (sendAt.getTime() > now.getTime() + DISPATCH_LOOKAHEAD_MS) continue;
      for (const channel of rule.channels) {
        if (channel === "sms" && !smsAllowed) continue;
        for (const userId of recipients) {
          rows.push({
            companyId,
            userId: new mongoose.Types.ObjectId(userId),
            channel,
            sendAt,
            status: "pending",
            dedupeKey: checklistDedupeKey(site.projectId, site.day, offsetMinutes, channel, userId),
            // sourceId = the project (the checklist may not exist yet); the day says which checklist.
            sourceType: CHECKLIST_SOURCE,
            sourceId: project._id,
            event: "checklist_incomplete",
            day: site.day,
            offsetMinutes,
            payload: { title: "", body: "", url: `/projects/${site.projectId}`, tag: `checklist:${site.projectId}:${site.day}` },
            __text: { number: project.number ?? "", name: project.name ?? "", missing, time: site.start },
          });
        }
      }
    }
  }
  if (rows.length === 0) return 0;

  // Texts in each recipient's language.
  const users = await User.find({ companyId, _id: { $in: [...new Set(rows.map((row) => String(row.userId)))].map((id) => new mongoose.Types.ObjectId(id)) } })
    .select("locale")
    .lean<Array<{ _id: ObjectIdT; locale?: string | null }>>();
  const localeOfUser = new Map(users.map((user) => [String(user._id), localeOf(user.locale)]));
  const documents = rows
    .filter((row) => localeOfUser.has(String(row.userId)))
    .map(({ __text, ...row }) => {
      const text = __text as { number: string; name: string; missing: number; time: string };
      const locale = localeOfUser.get(String(row.userId)) ?? "fr";
      const payload = row.payload as Record<string, unknown>;
      return {
        ...row,
        payload: {
          ...payload,
          title: translate(locale, "checklists.notification.reminderTitle", { number: text.number }),
          body: translate(locale, "checklists.notification.reminderMessage", { name: text.name, missing: text.missing, time: text.time }),
        },
      };
    });
  if (documents.length === 0) return 0;
  try {
    const inserted = await ScheduledNotification.insertMany(documents, { ordered: false });
    return inserted.length;
  } catch (error) {
    if (!isDuplicateKeyError(error)) throw error;
    // Already queued by a previous (or concurrent) run: only the new keys were inserted.
    return Number((error as { insertedDocs?: unknown[] }).insertedDocs?.length ?? (error as { result?: { insertedCount?: number } }).result?.insertedCount ?? 0);
  }
}

async function queueChecklistReminders(now: Date): Promise<number> {
  // M09-D12: construction from the entitlements (legacy flag or subscription).
  const companies = (await findCompaniesWithFeature({ feature: "construction", filter: { deletedAt: null, status: { $ne: "suspended" } }, select: "_id", now })).map(
    (row) => row.company
  );
  let queued = 0;
  for (const company of companies) {
    try {
      queued += await queueChecklistRemindersFor(company._id, now);
    } catch (error) {
      console.error("[construction-reminders] checklist pass failed", { companyId: String(company._id), error });
    }
  }
  return queued;
}

// ── 4. delivery ───────────────────────────────────────────────────────────────

const companyNames = new Map<string, string>();
async function companyNameOf(companyId: ObjectIdT): Promise<string> {
  const key = String(companyId);
  if (!companyNames.has(key)) {
    const company = await Company.findOne({ _id: companyId }).select("name").lean<{ name?: string } | null>();
    companyNames.set(key, company?.name ?? "");
    if (companyNames.size > 1000) companyNames.clear();
  }
  return companyNames.get(key) ?? "";
}

/** Is the reminder still relevant? (assignment active, project planned/in progress, person not absent, checklist open) */
async function stillApplies(row: ScheduledRow): Promise<string | null> {
  if (row.sourceType === "assignment" && row.sourceId) {
    const assignment = await ProjectAssignment.findOne({ _id: row.sourceId, companyId: row.companyId }).select("projectId userId deletedAt").lean<{ projectId: ObjectIdT; userId: ObjectIdT; deletedAt?: Date | null } | null>();
    if (!assignment || assignment.deletedAt || String(assignment.userId) !== String(row.userId)) return "assignment_removed";
    const project = await Project.findOne({ _id: assignment.projectId, companyId: row.companyId }).select("status deletedAt").lean<{ status?: string; deletedAt?: Date | null } | null>();
    if (!project || project.deletedAt || !ACTIVE_PROJECT_STATUSES.includes(project.status ?? "")) return "project_not_active";
    if (row.day) {
      const day = dayToDate(row.day);
      const absent = await AbsenceRequest.findOne({ companyId: row.companyId, userId: row.userId, status: "approved", startDate: { $lte: day }, endDate: { $gte: day } })
        .select("startDate endDate halfDayStart halfDayEnd")
        .lean<{ startDate: Date; endDate: Date; halfDayStart?: boolean; halfDayEnd?: boolean } | null>();
      const halfDay = absent && ((absent.halfDayStart && dateToDay(absent.startDate) === row.day) || (absent.halfDayEnd && dateToDay(absent.endDate) === row.day));
      if (absent && !halfDay) return "absent";
    }
  }
  if (row.sourceType === CHECKLIST_SOURCE && row.sourceId && row.day) {
    const completed = await ProjectChecklist.exists({ companyId: row.companyId, projectId: row.sourceId, date: dayToDate(row.day), status: "completed" });
    if (completed) return "checklist_completed";
  }
  return null;
}

async function deliver(row: ScheduledRow): Promise<Outcome> {
  const user = await User.findOne({ _id: row.userId, companyId: row.companyId })
    .select("name email locale phone account_status accessRevokedAt invitationStatus notificationPrefs")
    .lean<RecipientRow | null>();
  if (!user || user.account_status === "suspended" || user.accessRevokedAt || user.invitationStatus === "revoked") return { status: "cancelled", reason: "recipient_inactive" };
  const stale = await stillApplies(row);
  if (stale) return { status: "cancelled", reason: stale };

  const title = row.payload?.title || "ROBY-HUB";
  const body = row.payload?.body ?? "";
  const url = row.payload?.url || "/field";
  const locale = localeOf(user.locale);

  if (row.channel === "push" || row.channel === "in_app") {
    const isChecklist = row.sourceType === CHECKLIST_SOURCE;
    const result = await notifyUsers({
      companyId: row.companyId,
      userIds: [row.userId],
      type: isChecklist ? "checklist_reminder" : "assignment_reminder",
      entityType: isChecklist ? "checklist" : "assignment",
      entityId: row.sourceId ?? row._id,
      entityName: title,
      metadata: { ...(isChecklist && row.sourceId ? { projectId: String(row.sourceId) } : {}), day: row.day ?? null },
      link: url,
      title: () => title,
      message: () => body,
      push: row.channel === "push",
    });
    // M05-D38: the recipient was checked active just above with the notifier's own criteria (activeRecipients), so
    // 0 notified means the notifier failed (it swallows errors, e.g. a transient database error): retry like an email
    // failure (+5 min, failed at 3). A recipient deactivated in between is cancelled by the check above on the retry.
    return result.notified > 0 ? { status: "sent" } : { status: "error", reason: "notify_failed" };
  }

  if (row.channel === "email") {
    if (user.notificationPrefs?.email === false) return { status: "cancelled", reason: "opted_out" };
    if (!user.email) return { status: "cancelled", reason: "no_email" };
    try {
      await sendConstructionReminder({ to: user.email, recipientName: user.name ?? "", companyName: await companyNameOf(row.companyId), companyId: row.companyId, title, body, url: `${appBaseUrl()}${url}`, locale });
      return { status: "sent" };
    } catch (error) {
      return { status: "error", reason: error instanceof Error ? error.message.slice(0, 200) : "email_failed" };
    }
  }

  // sms
  if (user.notificationPrefs?.sms !== true) return { status: "cancelled", reason: "opted_out" };
  if (!user.phone) return { status: "cancelled", reason: "no_phone" };
  if (!(await isSmsEnabled(row.companyId))) return { status: "cancelled", reason: "sms_not_enabled" };
  const result = await getSmsProvider().send(user.phone, `${title}: ${body}`);
  if (result.ok) return { status: "sent" };
  if (result.error === "sms_disabled") return { status: "cancelled", reason: "sms_disabled" };
  return { status: "error", reason: result.error };
}

async function finish(row: ScheduledRow, outcome: Outcome, now: Date, totals: DispatchTotals) {
  const filter = { _id: row._id, status: "sending" };
  if (outcome.status === "sent") {
    totals.sent += 1;
    await ScheduledNotification.updateOne(filter, { $set: { status: "sent", sentAt: new Date(), lastError: null, claimedAt: null }, $inc: { attempts: 1 } });
    return;
  }
  if (outcome.status === "cancelled") {
    totals.cancelled += 1;
    await ScheduledNotification.updateOne(filter, { $set: { status: "cancelled", lastError: outcome.reason, claimedAt: null } });
    return;
  }
  const attempts = (row.attempts ?? 0) + 1;
  const next = retryDecision(attempts, now);
  if (next.status === "pending") totals.retried += 1;
  else totals.failed += 1;
  await ScheduledNotification.updateOne(filter, {
    $set: { status: next.status, lastError: outcome.reason, claimedAt: null, ...(next.status === "pending" ? { sendAt: next.sendAt } : {}) },
    $inc: { attempts: 1 },
  });
}

async function dispatch(now: Date, limit: number, claimBudgetMs: number): Promise<DispatchTotals> {
  const totals = emptyTotals();
  const started = performance.now();
  totals.recovered = await recoverStale(now);
  totals.checklistQueued = await queueChecklistReminders(now);

  const horizon = new Date(now.getTime() + DISPATCH_LOOKAHEAD_MS);
  let reserved = 0;
  const worker = async () => {
    while (reserved < limit) {
      if (performance.now() - started > claimBudgetMs) {
        totals.stoppedEarly = true;
        return;
      }
      reserved += 1;
      // Sort on sendAt only: the {status, sendAt} index serves it (an _id tie-break would add a blocking SORT that
      // fetches every due row on each claim, O(n²) over a 500-row run; M05/T2 index test).
      const row = await ScheduledNotification.findOneAndUpdate(
        { status: "pending", sendAt: { $lte: horizon } },
        { $set: { status: "sending", claimedAt: now } },
        { sort: { sendAt: 1 }, returnDocument: "after" }
      ).lean<ScheduledRow | null>();
      if (!row) {
        reserved = limit;
        return;
      }
      totals.claimed += 1;
      let outcome: Outcome;
      try {
        outcome = await deliver(row);
      } catch (error) {
        outcome = { status: "error", reason: error instanceof Error ? error.message.slice(0, 200) : "delivery_failed" };
      }
      try {
        await finish(row, outcome, now, totals);
      } catch (error) {
        console.error("[construction-reminders] could not record the outcome", { id: String(row._id), error });
      }
    }
  };
  await Promise.all(Array.from({ length: DISPATCH_CONCURRENCY }, worker));
  totals.ran = true;
  totals.durationMs = Math.round(performance.now() - started);
  return totals;
}

/** One dispatcher run. `now` is overridable for tests (asOf on the cron route, NODE_ENV=test only). */
export async function runConstructionReminders(options: { now?: Date; limit?: number; claimBudgetMs?: number } = {}): Promise<DispatchTotals> {
  await ConnectDb();
  const now = options.now ?? new Date();
  const outcome = await withOptionalLock(DISPATCH_LOCK_KEY, DISPATCH_LOCK_TTL_SECONDS, () =>
    dispatch(now, options.limit ?? DISPATCH_LIMIT, options.claimBudgetMs ?? DISPATCH_CLAIM_BUDGET_MS)
  );
  if (!outcome.ran) return { ...emptyTotals(), skippedLocked: true };
  return { ...outcome.result, locked: outcome.locked };
}
