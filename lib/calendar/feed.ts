/**
 * M03/B3: unified calendar feed: manual events + computed deadlines (never copied into CalendarEvent).
 * One query per source (companyId + date range + projection, bounded), run with Promise.all. Each source needs
 * the view permission of its module and its feature (lib/calendar/feed-rules.ts). No money in any item.
 * Tasks: non-managers only see their own (assigned) tasks. Events: attendee or creator, unless manager/admin.
 */
import mongoose from "mongoose";

import ConnectDb from "@/db/connectDb";
import { withCompanyTerms } from "@/lib/terminology-server";
import CalendarEvent from "@/db/models/CalendarEvent";
import Expense from "@/db/models/Expense";
import Interaction from "@/db/models/Interaction";
import Invoice from "@/db/models/Invoice";
import Project from "@/db/models/Project";
import Quote from "@/db/models/Quote";
import Supplier from "@/db/models/Supplier";
import Task from "@/db/models/Task";
import WorkshopResource from "@/db/models/WorkshopResource";
import AbsenceRequest from "@/db/models/AbsenceRequest";
import User from "@/db/models/User";
import { eventVisibilityFilter, type CalendarEventRow } from "@/db/repository/calendar";
import { loadCompanyPlanningContext } from "@/db/repository/planning-settings";
import { plannableUserFilter } from "@/db/repository/planning";
import { teamIdsOfUser } from "@/db/repository/team";
import { absenceVisibleTo, visibleAbsenceType } from "@/lib/absences/privacy";
import { canSeeTeamAbsences } from "@/lib/absences/rules";
import { expandOccurrences } from "@/lib/calendar/recurrence";
import { INTERNAL_CATEGORY_DEFAULTS, isBuiltInCategory } from "@/lib/planning/resources";
import { projectVisibilityFilter } from "@/db/repository/project";
import type { CompanyFeatureFlags } from "@/lib/company-features";
import { translate } from "@/lib/i18n/messages";
import { getEffectiveModulePermissions } from "@/lib/role-matrix";
import { OPEN_TASK_STATUSES, seesAllTasks } from "@/lib/tasks/constants";
import { scopedFilter, type TenantScope } from "@/lib/tenant";

import {
  allowedCalendarSources,
  deadlineDay,
  quoteExpiryDate,
  SOURCE_COLOR,
  type CalendarModuleKey,
  type CalendarSource,
} from "./feed-rules";

type ObjectIdT = mongoose.Types.ObjectId;

export type CalendarItem = {
  /** "<source>-<record id>" (also the ICS UID before "@roby.lu"). */
  id: string;
  source: CalendarSource;
  title: string;
  start: string;
  end: string;
  allDay: boolean;
  /** In-app path of the underlying record. */
  link: string;
  /** Longer text for the tooltip when the title is shortened (a project's number and full name). */
  hint?: string;
  color: string;
  /** Computed deadlines are always read-only; events are editable by their creator or calendar:manage. */
  readOnly: boolean;
  recordId: string;
  /** Only for source "event": the editable fields. */
  event?: {
    type: string;
    description: string | null;
    location: string | null;
    attendeeUserIds: string[];
    clientId: string | null;
    projectId: string | null;
    /** Garage sector: vehicle, bay / lift, intervention, last confirmation sent to the customer. */
    vehicleId?: string | null;
    resourceId?: string | null;
    interventionType?: string | null;
    confirmationSentAt?: string | null;
    reminders: Array<{ minutesBefore: number; channels: string[] }>;
    createdBy: string;
    /** Universal Planning spec (18 Dec 2026): internal events and bookings. */
    scope?: "general" | "internal";
    category?: string | null;
    teamIds?: string[];
    allStaff?: boolean;
    visibility?: string;
    blocksAvailability?: boolean;
    recurrence?: { frequency: string; interval: number; until: string | null } | null;
    resourceIds?: string[];
    departmentKey?: string | null;
    estimatedMinutes?: number | null;
    /** Repeating internal events: the series' first start / end (an occurrence is edited through its series). */
    seriesStart?: string;
    seriesEnd?: string;
  };
  /** Internal agenda: the category of an internal event (colour, filter chip). */
  category?: string | null;
  /** Absence items: the person, the half days and whether the viewer may see the type. */
  absence?: { userId: string; status: string; type: string | null; halfDayStart: boolean; halfDayEnd: boolean };
};

export type CalendarAccessContext = {
  view: Record<CalendarModuleKey, boolean>;
  manage: Record<CalendarModuleKey, boolean>;
  /** Follow-ups of a supplier without a contact record. */
  viewSuppliers?: boolean;
  /** Universal Planning spec §3.2 / A04: sees the TYPE of others' absences (absences:manage or a read-only observer). */
  seeAbsenceTypes?: boolean;
};

const MODULES: CalendarModuleKey[] = ["calendar", "quotes", "invoices", "tasks", "expenses", "clients", "projects"];
const SOURCE_LIMIT = 1000;
const DAY_MS = 24 * 60 * 60 * 1000;
/** Quotes older than this cannot expire inside the window (validity is capped well below it). */
const MAX_QUOTE_VALIDITY_DAYS = 400;

/** view/manage per module for the caller (role matrix + overrides), resolved once per request. */
export async function resolveCalendarAccess(params: { companyId: string; role: string | null | undefined; featureFlags: CompanyFeatureFlags }): Promise<CalendarAccessContext> {
  const entries = await Promise.all(
    MODULES.map(async (moduleKey) => [moduleKey, await getEffectiveModulePermissions({ companyId: params.companyId, role: params.role, moduleKey, featureFlags: params.featureFlags })] as const)
  );
  const view = {} as Record<CalendarModuleKey, boolean>;
  const manage = {} as Record<CalendarModuleKey, boolean>;
  for (const [moduleKey, permissions] of entries) {
    view[moduleKey] = Boolean(permissions.canView);
    manage[moduleKey] = Boolean(permissions.canManage);
  }
  const [suppliers, absences] = await Promise.all([
    getEffectiveModulePermissions({ companyId: params.companyId, role: params.role, moduleKey: "suppliers", featureFlags: params.featureFlags }),
    getEffectiveModulePermissions({ companyId: params.companyId, role: params.role, moduleKey: "absences", featureFlags: params.featureFlags }),
  ]);
  return { view, manage, viewSuppliers: Boolean(suppliers.canView), seeAbsenceTypes: canSeeTeamAbsences(absences) };
}

type Ctx = {
  companyId: ObjectIdT;
  scope: TenantScope;
  userId: string;
  role: string;
  access: CalendarAccessContext;
  from: Date;
  to: Date;
  /** Managers only: narrow events/tasks to one user. */
  filterUserId: string | null;
  /** M03-D59: only items of this (visible) project; sources without a project link are skipped. */
  projectId: ObjectIdT | null;
  locale: "en" | "fr";
  /** Internal agenda: the caller's teams (participants visibility), the company's categories and birthday setting. */
  myTeamIds: ObjectIdT[];
  customCategories: Array<{ key: string; color: string }>;
  birthdays: "everyone" | "managers" | "off";
};

/** M03-D59: sources that carry a project link (follow-ups have none). */
export const PROJECT_LINKED_SOURCES: readonly CalendarSource[] = ["event", "quote_expiry", "invoice_due", "task_due", "supplier_payment_due", "project_start", "project_end"];

const iso = (date: Date) => date.toISOString();

/**
 * M03/T7: code-unit order. The sort keys are ASCII (ISO dates, lowercase source names with "_", `<source>-<hex id>`),
 * for which this equals the former localeCompare order, without an ICU collation call per comparison.
 */
function compareAscii(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

function deadlineItem(source: CalendarSource, recordId: unknown, title: string, date: Date, link: string): CalendarItem {
  const day = deadlineDay(date);
  return {
    id: `${source}-${String(recordId)}`,
    source,
    title,
    start: iso(day),
    end: iso(day),
    allDay: true,
    link,
    color: SOURCE_COLOR[source],
    readOnly: true,
    recordId: String(recordId),
  };
}

const inRange = (ctx: Ctx) => ({ $gte: ctx.from, $lt: ctx.to });

const SHORT_NAME_MAX = 32;

/** A project name short enough for a calendar chip (cut at a word, with « … »). */
export function shortName(name: string): string {
  const text = name.replace(/\s+/g, " ").trim();
  if (text.length <= SHORT_NAME_MAX) return text;
  const cut = text.slice(0, SHORT_NAME_MAX);
  // Cut ends a word when the next character is a space; otherwise go back to the last space (if not too far).
  const space = text[SHORT_NAME_MAX] === " " ? SHORT_NAME_MAX : cut.lastIndexOf(" ");
  return `${(space > SHORT_NAME_MAX / 2 ? cut.slice(0, space) : cut).replace(/[\s,;:·-]+$/, "")}…`;
}

async function eventItems(ctx: Ctx): Promise<CalendarItem[]> {
  // The General agenda: client appointments and bookings. Internal events have their own source; equipment
  // reservations made in the planning stay in the planning (Universal Planning spec §2: no duplicate entries).
  const filter: Record<string, unknown> = { companyId: ctx.companyId, deletedAt: null, start: { $lt: ctx.to }, end: { $gte: ctx.from }, scope: { $ne: "internal" }, type: { $ne: "reservation" } };
  if (ctx.projectId) filter.projectId = ctx.projectId;
  const and: Record<string, unknown>[] = [];
  const canManage = ctx.access.manage.calendar;
  const visibility = eventVisibilityFilter({ userId: ctx.userId, role: ctx.role, canManage });
  if (visibility) and.push(visibility);
  else if (ctx.filterUserId) {
    const user = new mongoose.Types.ObjectId(ctx.filterUserId);
    and.push({ $or: [{ attendeeUserIds: user }, { createdBy: user }] });
  }
  if (and.length) filter.$and = and;
  const rows = await CalendarEvent.find(filter)
    .sort({ start: 1 })
    .limit(SOURCE_LIMIT)
    .select("_id title description location type start end allDay attendeeUserIds clientId projectId vehicleId resourceId resourceIds teamIds departmentKey estimatedMinutes interventionType confirmationSentAt reminders createdBy")
    .lean<CalendarEventRow[]>();
  return rows.map((row) => ({
    id: `event-${String(row._id)}`,
    source: "event",
    title: row.title,
    start: iso(new Date(row.start)),
    end: iso(new Date(row.end)),
    allDay: Boolean(row.allDay),
    link: `/calendar?event=${String(row._id)}`,
    color: SOURCE_COLOR.event,
    readOnly: !(canManage || String(row.createdBy) === ctx.userId),
    recordId: String(row._id),
    event: {
      type: row.type,
      description: row.description ?? null,
      location: row.location ?? null,
      attendeeUserIds: (row.attendeeUserIds ?? []).map(String),
      clientId: row.clientId ? String(row.clientId) : null,
      projectId: row.projectId ? String(row.projectId) : null,
      vehicleId: row.vehicleId ? String(row.vehicleId) : null,
      resourceId: row.resourceId ? String(row.resourceId) : null,
      interventionType: row.interventionType ?? null,
      confirmationSentAt: row.confirmationSentAt ? new Date(row.confirmationSentAt).toISOString() : null,
      reminders: (row.reminders ?? []).map((reminder) => ({ minutesBefore: reminder.minutesBefore, channels: [...reminder.channels] })),
      createdBy: String(row.createdBy),
      scope: "general",
      resourceIds: (row.resourceIds ?? []).map(String),
      teamIds: (row.teamIds ?? []).map(String),
      departmentKey: row.departmentKey ?? null,
      estimatedMinutes: row.estimatedMinutes ?? null,
    },
  }));
}

// ── Internal agenda (Universal Planning spec 18 Dec 2026, §3) ────────────────

/** Colour token of an internal category (built-in default, the company's own, else slate). */
function categoryColor(category: string | null | undefined, custom: ReadonlyArray<{ key: string; color: string }>): string {
  if (category && isBuiltInCategory(category)) return INTERNAL_CATEGORY_DEFAULTS[category].color;
  return custom.find((row) => row.key === category)?.color ?? "slate";
}

async function internalEventItems(ctx: Ctx): Promise<CalendarItem[]> {
  // A repeating event may have started long before the range: its repeats are bounded by `until` (or open).
  const filter: Record<string, unknown> = {
    companyId: ctx.companyId,
    deletedAt: null,
    scope: "internal",
    start: { $lt: ctx.to },
    $or: [{ end: { $gte: ctx.from } }, { "recurrence.frequency": { $type: "string" }, $or: [{ "recurrence.until": null }, { "recurrence.until": { $gte: new Date(ctx.from.getTime() - DAY_MS) } }] }],
  };
  const and: Record<string, unknown>[] = [];
  const canManage = ctx.access.manage.calendar;
  const visibility = eventVisibilityFilter({ userId: ctx.userId, role: ctx.role, canManage }, ctx.myTeamIds);
  if (visibility) and.push(visibility);
  else if (ctx.filterUserId) {
    const user = new mongoose.Types.ObjectId(ctx.filterUserId);
    const teams = await teamIdsOfUser(ctx.companyId, ctx.filterUserId);
    and.push({ $or: [{ attendeeUserIds: user }, { createdBy: user }, { allStaff: true }, ...(teams.length ? [{ teamIds: { $in: teams } }] : [])] });
  }
  if (and.length) filter.$and = and;
  const rows = await CalendarEvent.find(filter)
    .sort({ start: 1 })
    .limit(SOURCE_LIMIT)
    .select("_id title description location type start end allDay attendeeUserIds clientId projectId reminders createdBy scope category teamIds allStaff visibility blocksAvailability recurrence")
    .lean<CalendarEventRow[]>();
  const items: CalendarItem[] = [];
  for (const row of rows) {
    const occurrences = expandOccurrences({ start: new Date(row.start), end: new Date(row.end), allDay: Boolean(row.allDay), recurrence: row.recurrence ?? null }, ctx.from, ctx.to);
    for (const occurrence of occurrences) {
      items.push({
        // One record = one id; a repeat adds its day so every occurrence stays distinct (the record id stays the same).
        id: row.recurrence ? `internal_event-${String(row._id)}-${occurrence.day}` : `internal_event-${String(row._id)}`,
        source: "internal_event",
        title: row.title,
        start: iso(occurrence.start),
        end: iso(occurrence.end),
        allDay: Boolean(row.allDay),
        link: `/calendar?event=${String(row._id)}`,
        color: categoryColor(row.category, ctx.customCategories),
        readOnly: !(canManage || String(row.createdBy) === ctx.userId),
        recordId: String(row._id),
        category: row.category ?? "other",
        event: {
          type: row.type,
          description: row.description ?? null,
          location: row.location ?? null,
          attendeeUserIds: (row.attendeeUserIds ?? []).map(String),
          clientId: row.clientId ? String(row.clientId) : null,
          projectId: row.projectId ? String(row.projectId) : null,
          reminders: (row.reminders ?? []).map((reminder) => ({ minutesBefore: reminder.minutesBefore, channels: [...reminder.channels] })),
          createdBy: String(row.createdBy),
          scope: "internal",
          category: row.category ?? "other",
          teamIds: (row.teamIds ?? []).map(String),
          allStaff: Boolean(row.allStaff),
          visibility: row.visibility ?? "company",
          blocksAvailability: Boolean(row.blocksAvailability),
          // The series' own dates: an occurrence is edited through its series.
          seriesStart: iso(new Date(row.start)),
          seriesEnd: iso(new Date(row.end)),
          recurrence: row.recurrence
            ? { frequency: row.recurrence.frequency, interval: row.recurrence.interval ?? 1, until: row.recurrence.until ? new Date(row.recurrence.until).toISOString().slice(0, 10) : null }
            : null,
        },
      });
    }
  }
  return items;
}

/**
 * The staff's absences, READ from the absence requests (never copied): approved ones for everyone, pending ones for
 * the person and the reviewers; rejected and cancelled ones disappear. The type is masked (« Indisponible ») for
 * whoever may not see it; reason, note and attachment are never read here (A04).
 */
async function absenceItems(ctx: Ctx): Promise<CalendarItem[]> {
  const filter: Record<string, unknown> = {
    companyId: ctx.companyId,
    status: { $in: ["approved", "pending"] },
    startDate: { $lt: ctx.to },
    // Stored at 00:00 UTC of its last day, an absence still covers that whole day.
    endDate: { $gte: new Date(ctx.from.getTime() - DAY_MS) },
  };
  filter.userId = ctx.filterUserId ? new mongoose.Types.ObjectId(ctx.filterUserId) : { $ne: null };
  const rows = await AbsenceRequest.find(filter)
    .sort({ startDate: 1 })
    .limit(SOURCE_LIMIT)
    .select("_id userId type status startDate endDate halfDayStart halfDayEnd")
    .lean<Array<{ _id: ObjectIdT; userId: ObjectIdT; type: string; status: string; startDate: Date; endDate: Date; halfDayStart?: boolean; halfDayEnd?: boolean }>>();
  const viewer = { userId: ctx.userId, canSeeTeamAbsences: Boolean(ctx.access.seeAbsenceTypes) };
  const visible = rows.filter((row) => absenceVisibleTo(viewer, { userId: String(row.userId), status: row.status }));
  const userIds = [...new Set(visible.map((row) => String(row.userId)))].map((id) => new mongoose.Types.ObjectId(id));
  const users = userIds.length ? await User.find({ _id: { $in: userIds }, companyId: ctx.companyId }).select("_id name").lean<Array<{ _id: ObjectIdT; name?: string }>>() : [];
  const names = new Map(users.map((user) => [String(user._id), user.name ?? ""]));
  return visible
    .filter((row) => names.has(String(row.userId)))
    .filter((row) => new Date(row.endDate).getTime() + DAY_MS > ctx.from.getTime())
    .map((row) => {
      const type = visibleAbsenceType(viewer, { userId: String(row.userId), type: row.type });
      const what = type ? translate(ctx.locale, `absences.types.${type}`) : translate(ctx.locale, "agenda.items.unavailable");
      const half = row.halfDayStart || row.halfDayEnd ? ` (${translate(ctx.locale, "agenda.items.halfDay")})` : "";
      const pending = row.status === "pending" ? ` · ${translate(ctx.locale, "absences.statuses.pending")}` : "";
      return {
        id: `absence-${String(row._id)}`,
        source: "absence" as const,
        title: `${names.get(String(row.userId))} – ${what}${half}${pending}`,
        start: iso(new Date(row.startDate)),
        end: iso(new Date(row.endDate)),
        allDay: true,
        link: "/team/absences",
        color: SOURCE_COLOR.absence,
        readOnly: true,
        recordId: String(row._id),
        absence: { userId: String(row.userId), status: row.status, type, halfDayStart: Boolean(row.halfDayStart), halfDayEnd: Boolean(row.halfDayEnd) },
      };
    });
}

/** Birthdays (day and month only, never the year), per the company setting: everyone, managers only or off. */
async function birthdayItems(ctx: Ctx): Promise<CalendarItem[]> {
  if (ctx.birthdays === "off") return [];
  if (ctx.birthdays === "managers" && !(ctx.access.manage.calendar || ctx.access.seeAbsenceTypes)) return [];
  const filter: Record<string, unknown> = { ...plannableUserFilter(ctx.companyId), birthDate: { $type: "date" } };
  if (ctx.filterUserId) filter._id = new mongoose.Types.ObjectId(ctx.filterUserId);
  const users = await User.find(filter).select("_id name birthDate").limit(SOURCE_LIMIT).lean<Array<{ _id: ObjectIdT; name?: string; birthDate: Date }>>();
  const items: CalendarItem[] = [];
  const firstYear = ctx.from.getUTCFullYear();
  const lastYear = ctx.to.getUTCFullYear();
  for (const user of users) {
    const birth = new Date(user.birthDate);
    const month = birth.getUTCMonth();
    const date = birth.getUTCDate();
    for (let year = firstYear; year <= lastYear; year += 1) {
      const lastOfMonth = new Date(Date.UTC(year, month + 1, 0)).getUTCDate();
      const day = new Date(Date.UTC(year, month, Math.min(date, lastOfMonth)));
      if (day.getTime() + DAY_MS <= ctx.from.getTime() || day.getTime() >= ctx.to.getTime()) continue;
      items.push({
        id: `birthday-${String(user._id)}-${year}`,
        source: "birthday",
        title: translate(ctx.locale, "agenda.items.birthday", { name: user.name ?? "" }),
        start: iso(day),
        end: iso(day),
        allDay: true,
        link: "/calendar",
        color: SOURCE_COLOR.birthday,
        readOnly: true,
        recordId: String(user._id),
      });
    }
  }
  return items;
}

async function quoteExpiryItems(ctx: Ctx): Promise<CalendarItem[]> {
  const earliest = new Date(ctx.from.getTime() - MAX_QUOTE_VALIDITY_DAYS * DAY_MS);
  const rows = await Quote.find(scopedFilter(ctx.scope, "user", { status: "sent", date: { $gte: earliest, $lt: ctx.to }, ...(ctx.projectId ? { projectId: ctx.projectId } : {}) }))
    .sort({ date: 1 })
    .limit(SOURCE_LIMIT * 5)
    .select("_id quoteNumber date validityDays")
    .lean<Array<{ _id: ObjectIdT; quoteNumber?: string; date: Date; validityDays?: number }>>();
  return rows
    .map((row) => ({ row, expiry: quoteExpiryDate(row.date, row.validityDays) }))
    .filter(({ expiry }) => expiry.getTime() >= ctx.from.getTime() && expiry.getTime() < ctx.to.getTime())
    .slice(0, SOURCE_LIMIT)
    .map(({ row, expiry }) =>
      deadlineItem("quote_expiry", row._id, translate(ctx.locale, "calendar.items.quoteExpiry", { number: row.quoteNumber ?? "" }), expiry, `/quotes/${String(row._id)}`)
    );
}

async function invoiceDueItems(ctx: Ctx): Promise<CalendarItem[]> {
  const rows = await Invoice.find(scopedFilter(ctx.scope, "userId", { status: { $in: ["unpaid", "partial_paid", "overdue"] }, dueDate: inRange(ctx), ...(ctx.projectId ? { projectId: ctx.projectId } : {}) }))
    .sort({ dueDate: 1 })
    .limit(SOURCE_LIMIT)
    .select("_id invoiceNumber dueDate")
    .lean<Array<{ _id: ObjectIdT; invoiceNumber?: string; dueDate: Date }>>();
  return rows.map((row) =>
    deadlineItem("invoice_due", row._id, translate(ctx.locale, "calendar.items.invoiceDue", { number: row.invoiceNumber ?? "" }), row.dueDate, `/invoices/${String(row._id)}`)
  );
}

async function taskDueItems(ctx: Ctx): Promise<CalendarItem[]> {
  const filter: Record<string, unknown> = { companyId: ctx.companyId, deletedAt: null, status: { $in: [...OPEN_TASK_STATUSES] }, dueDate: inRange(ctx) };
  if (ctx.projectId) filter.projectId = ctx.projectId;
  if (!seesAllTasks(ctx.role, ctx.access.manage.tasks)) filter.assigneeId = new mongoose.Types.ObjectId(ctx.userId);
  else if (ctx.filterUserId) filter.assigneeId = new mongoose.Types.ObjectId(ctx.filterUserId);
  const rows = await Task.find(filter)
    .sort({ dueDate: 1 })
    .limit(SOURCE_LIMIT)
    .select("_id title dueDate")
    .lean<Array<{ _id: ObjectIdT; title: string; dueDate: Date }>>();
  return rows.map((row) =>
    deadlineItem("task_due", row._id, translate(ctx.locale, "calendar.items.taskDue", { title: row.title }), row.dueDate, `/tasks?task=${String(row._id)}`)
  );
}

async function supplierPaymentItems(ctx: Ctx): Promise<CalendarItem[]> {
  // Client report 27 Dec 2026 BUG-07: a draft is not owed yet.
  const rows = await Expense.find({ companyId: ctx.companyId, deletedAt: null, status: { $ne: "draft" }, paymentStatus: "unpaid", dueDate: inRange(ctx), ...(ctx.projectId ? { projectId: String(ctx.projectId) } : {}) })
    .sort({ dueDate: 1 })
    .limit(SOURCE_LIMIT)
    .select("_id dueDate supplierId supplierRef")
    .lean<Array<{ _id: ObjectIdT; dueDate: Date; supplierId?: ObjectIdT | null; supplierRef?: string | null }>>();
  const supplierIds = [...new Set(rows.map((row) => row.supplierId).filter(Boolean).map(String))];
  const suppliers = supplierIds.length
    ? await Supplier.find(scopedFilter(ctx.scope, "user", { _id: { $in: supplierIds.map((id) => new mongoose.Types.ObjectId(id)) } }))
        .select("_id fullName companyName")
        .lean<Array<{ _id: ObjectIdT; fullName?: string; companyName?: string }>>()
    : [];
  const names = new Map(suppliers.map((row) => [String(row._id), row.companyName || row.fullName || ""]));
  return rows.map((row) => {
    const name = (row.supplierId && names.get(String(row.supplierId))) || row.supplierRef || "";
    return deadlineItem("supplier_payment_due", row._id, translate(ctx.locale, "calendar.items.supplierPayment", { name }), row.dueDate, `/expenses/${String(row._id)}`);
  });
}

async function followUpItems(ctx: Ctx): Promise<CalendarItem[]> {
  const readable = ctx.access.viewSuppliers ? {} : { clientId: { $ne: null } };
  const rows = await Interaction.find(scopedFilter(ctx.scope, "user", { followUpDate: inRange(ctx), ...readable }))
    .sort({ followUpDate: 1 })
    .limit(SOURCE_LIMIT)
    .select("_id title clientId supplierId followUpDate")
    .lean<Array<{ _id: ObjectIdT; title?: string; clientId?: ObjectIdT | null; supplierId?: ObjectIdT | null; followUpDate: Date }>>();
  return rows.map((row) =>
    deadlineItem(
      "follow_up",
      row._id,
      translate(ctx.locale, "calendar.items.followUp", { title: row.title ?? "" }),
      row.followUpDate,
      row.clientId ? `/clients/${String(row.clientId)}` : row.supplierId ? `/suppliers/${String(row.supplierId)}` : "/clients"
    )
  );
}

async function projectItems(ctx: Ctx, sources: Set<CalendarSource>): Promise<CalendarItem[]> {
  const or: Record<string, unknown>[] = [];
  if (sources.has("project_start")) or.push({ startDate: inRange(ctx) }, { "repairOrder.arrivalAt": inRange(ctx) });
  if (sources.has("project_end")) or.push({ endDate: inRange(ctx) }, { "repairOrder.expectedCompletionAt": inRange(ctx) }, { "repairOrder.pickupAt": inRange(ctx) });
  const filter: Record<string, unknown> = { companyId: ctx.companyId, deletedAt: null, status: { $ne: "cancelled" } };
  if (ctx.projectId) filter._id = ctx.projectId;
  const and: Record<string, unknown>[] = [{ $or: or }];
  const visibility = projectVisibilityFilter({ userId: ctx.userId, role: ctx.role, canManage: ctx.access.manage.projects });
  if (visibility) and.push(visibility);
  filter.$and = and;
  const rows = await Project.find(filter)
    .limit(SOURCE_LIMIT)
    .select("_id number name startDate endDate repairOrder.arrivalAt repairOrder.expectedCompletionAt repairOrder.pickupAt repairOrder.resourceId vehicleSnapshot.plate")
    .lean<
      Array<{
        _id: ObjectIdT;
        number: string;
        name: string;
        startDate?: Date | null;
        endDate?: Date | null;
        repairOrder?: { arrivalAt?: Date | null; expectedCompletionAt?: Date | null; pickupAt?: Date | null; resourceId?: ObjectIdT | null } | null;
        vehicleSnapshot?: { plate?: string | null } | null;
      }>
    >();
  const items: CalendarItem[] = [];
  const within = (date?: Date | null) => Boolean(date) && new Date(date as Date) >= ctx.from && new Date(date as Date) < ctx.to;
  // Garage QA report 18 Dec 2026 (G3): the repair order's arrival, planned end and pickup (with the bay booked).
  const resourceIds = [...new Set(rows.map((row) => row.repairOrder?.resourceId).filter(Boolean).map(String))].map((id) => new mongoose.Types.ObjectId(id));
  const bays = resourceIds.length
    ? new Map((await WorkshopResource.find({ companyId: ctx.companyId, _id: { $in: resourceIds } }).select("_id name").lean<Array<{ _id: ObjectIdT; name: string }>>()).map((bay) => [String(bay._id), bay.name]))
    : new Map<string, string>();
  const timed = (source: CalendarSource, key: string, row: (typeof rows)[number], title: string, at: Date, hint: string): CalendarItem => {
    const start = new Date(at);
    return { id: `${source}-${key}-${String(row._id)}`, source, title, start: iso(start), end: iso(new Date(start.getTime() + 30 * 60 * 1000)), allDay: false, link: `/projects/${String(row._id)}`, color: SOURCE_COLOR[source], readOnly: true, recordId: String(row._id), hint };
  };
  for (const row of rows) {
    const order = row.repairOrder;
    if (order && (order.arrivalAt || order.expectedCompletionAt || order.pickupAt)) {
      const bay = order.resourceId ? bays.get(String(order.resourceId)) ?? null : null;
      const label = shortName(row.vehicleSnapshot?.plate ? `${row.vehicleSnapshot.plate} · ${row.name || row.number}` : row.name || row.number);
      const hint = [row.number, row.name, bay].filter(Boolean).join(" · ");
      const withBay = (text: string) => (bay ? `${text} (${bay})` : text);
      if (sources.has("project_start") && within(order.arrivalAt)) items.push(timed("project_start", "arrival", row, withBay(translate(ctx.locale, "calendar.items.vehicleArrival", { name: label })), order.arrivalAt as Date, hint));
      if (sources.has("project_end") && within(order.expectedCompletionAt)) items.push(timed("project_end", "expected", row, withBay(translate(ctx.locale, "calendar.items.repairExpectedEnd", { name: label })), order.expectedCompletionAt as Date, hint));
      if (sources.has("project_end") && within(order.pickupAt)) items.push(timed("project_end", "pickup", row, translate(ctx.locale, "calendar.items.vehiclePickup", { name: label }), order.pickupAt as Date, hint));
    }
    // Test report v3 I13: a short name in the chip (« Début du chantier : Toiture Muller »), the number and full name
    // in the tooltip.
    const label = shortName(row.name || row.number);
    const hint = `${row.number} · ${row.name}`;
    // Garage browser re-test 19 Dec 2026 (G3): an order with garage dates shows its arrival / expected end / pickup,
    // not a second plain « start / end » item on the same day.
    if (sources.has("project_start") && within(row.startDate) && !order?.arrivalAt) {
      items.push({ ...deadlineItem("project_start", row._id, translate(ctx.locale, "calendar.items.projectStart", { name: label }), row.startDate as Date, `/projects/${String(row._id)}`), hint });
    }
    if (sources.has("project_end") && within(row.endDate) && !order?.expectedCompletionAt && !order?.pickupAt) {
      items.push({ ...deadlineItem("project_end", row._id, translate(ctx.locale, "calendar.items.projectEnd", { name: label }), row.endDate as Date, `/projects/${String(row._id)}`), hint });
    }
  }
  return items;
}

export async function buildCalendarFeed(params: {
  companyId: string | ObjectIdT;
  scope: TenantScope;
  userId: string;
  role: string | null | undefined;
  access: CalendarAccessContext;
  featureFlags: Partial<CompanyFeatureFlags>;
  from: Date;
  to: Date;
  sources?: readonly CalendarSource[] | null;
  /** Narrow events/tasks to one user; ignored for callers who only see their own. */
  userFilter?: string | null;
  /** M03-D59: one project (the caller must already have been checked to see it). */
  projectId?: string | null;
  locale?: "en" | "fr";
}): Promise<{ items: CalendarItem[]; sources: CalendarSource[] }> {
  await ConnectDb();
  const projectId = params.projectId && /^[a-f0-9]{24}$/i.test(params.projectId) ? new mongoose.Types.ObjectId(params.projectId) : null;
  const sources = allowedCalendarSources({ requested: params.sources, canView: (module) => params.access.view[module], featureFlags: params.featureFlags }).filter(
    (source) => !projectId || PROJECT_LINKED_SOURCES.includes(source)
  );
  const ctx: Ctx = {
    companyId: typeof params.companyId === "string" ? new mongoose.Types.ObjectId(params.companyId) : params.companyId,
    scope: params.scope,
    userId: params.userId,
    role: String(params.role ?? ""),
    access: params.access,
    from: params.from,
    to: params.to,
    filterUserId: params.userFilter && /^[a-f0-9]{24}$/i.test(params.userFilter) ? params.userFilter : null,
    projectId,
    locale: params.locale === "en" ? "en" : "fr",
    myTeamIds: [],
    customCategories: [],
    birthdays: "everyone",
  };
  const wanted = new Set(sources);
  if (wanted.has("internal_event") || wanted.has("birthday")) {
    const [teams, context] = await Promise.all([teamIdsOfUser(ctx.companyId, ctx.userId), loadCompanyPlanningContext(ctx.companyId)]);
    ctx.myTeamIds = teams;
    ctx.customCategories = context.agenda.customCategories;
    ctx.birthdays = context.agenda.birthdays;
  }
  // Test report v3 I13: the texts in the company's own words (« Début du chantier », not « du projet »). The jobs start
  // inside the terms context so every translate() they make sees it.
  const items = await withCompanyTerms(ctx.companyId, async () => {
    const jobs: Array<Promise<CalendarItem[]>> = [];
    if (wanted.has("event")) jobs.push(eventItems(ctx));
    if (wanted.has("quote_expiry")) jobs.push(quoteExpiryItems(ctx));
    if (wanted.has("invoice_due")) jobs.push(invoiceDueItems(ctx));
    if (wanted.has("task_due")) jobs.push(taskDueItems(ctx));
    if (wanted.has("supplier_payment_due")) jobs.push(supplierPaymentItems(ctx));
    if (wanted.has("follow_up")) jobs.push(followUpItems(ctx));
    if (wanted.has("project_start") || wanted.has("project_end")) jobs.push(projectItems(ctx, wanted));
    if (wanted.has("internal_event")) jobs.push(internalEventItems(ctx));
    if (wanted.has("absence")) jobs.push(absenceItems(ctx));
    if (wanted.has("birthday")) jobs.push(birthdayItems(ctx));
    return (await Promise.all(jobs)).flat();
  });
  items.sort((a, b) => compareAscii(a.start, b.start) || compareAscii(a.source, b.source) || compareAscii(a.id, b.id));
  return { items, sources };
}
