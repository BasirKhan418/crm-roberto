/**
 * Human resources (Roberto, 29 Dec 2026): what happens when someone leaves the company. Recording the last day takes the
 * person out of the planning after that day; the day after it, their access to THIS company is closed (the login and the
 * other companies of the person are never touched) and they leave the teams. The checklist follows what has to be
 * returned. Nothing of the past is changed or deleted, every step is audited, and cancelling the departure puts back
 * what still lies ahead. Every query is filtered by companyId. Server-only.
 */
import mongoose from "mongoose";

import ConnectDb from "@/db/connectDb";
import AbsenceRequest from "@/db/models/AbsenceRequest";
import CalendarEvent from "@/db/models/CalendarEvent";
import Company from "@/db/models/Company";
import Employee from "@/db/models/Employee";
import Project from "@/db/models/Project";
import ProjectAssignment from "@/db/models/ProjectAssignment";
import Task from "@/db/models/Task";
import Team from "@/db/models/Team";
import User from "@/db/models/User";
import WorkShift from "@/db/models/WorkShift";
import WorkshopResource from "@/db/models/WorkshopResource";
import { cancelAbsence, restoreAbsence } from "@/db/repository/absence";
import { deleteAssignment, endAssignment, restoreAssignment } from "@/db/repository/assignment";
import { recordAuditLog } from "@/db/repository/audit";
import { updateCompanyUser } from "@/db/repository/company";
import { auditEmployee, cancelEmployeeAbsence, dayOrNull, employeeExists, hrFail, hrManagerIds, isId, toId, type HrActor, type HrResult } from "@/db/repository/hr-employee";
import { checkUserLimit, USER_LIMIT_REACHED } from "@/db/repository/user-limit";
import { hereOn } from "@/db/repository/work-calendar";
import { addDays, businessToday, zonedWallTimeToUtc } from "@/lib/calendar/view";
import { assignFleetResource } from "@/lib/fleet/assignments";
import { fullName, RETURN_ITEMS_MAX, RETURN_KINDS, type AccessBlock, type ReturnKind, type ReturnStatus } from "@/lib/hr/constants";
import type { DepartureSummary, DepartureView } from "@/lib/hr/types";
import { translate } from "@/lib/i18n/messages";
import { notifyUsers } from "@/lib/notifications/notify";
import { invalidatePlanningCache } from "@/lib/planning/cache";
import { dateToDay, dayToDate } from "@/lib/planning/constants";
import { OPEN_TASK_STATUSES } from "@/lib/tasks/constants";

type ObjectIdT = mongoose.Types.ObjectId;
type Item = { _id?: ObjectIdT; resourceId?: ObjectIdT | null; kind?: ReturnKind | null; label?: string | null; status: ReturnStatus; note?: string | null; doneAt?: Date | null; doneBy?: ObjectIdT | null };
type Offboarding = {
  recordedAt: Date;
  recordedBy: ObjectIdT;
  processedAt?: Date | null;
  accessClosed?: "member" | "invitation" | null;
  accessClosedAt?: Date | null;
  accessBlocked?: AccessBlock | null;
  assignments?: Array<{ assignmentId: ObjectIdT; projectId: ObjectIdT; from: Date; to: Date; removed: boolean }>;
  eventIds?: ObjectIdT[];
  absences?: Array<{ absenceId: ObjectIdT; status: "pending" | "approved" }>;
  teams?: Array<{ teamId: ObjectIdT; member: boolean; leader: boolean }>;
  items?: Item[];
};
type Person = { _id: ObjectIdT; companyId: ObjectIdT; userId?: ObjectIdT | null; firstName: string; lastName?: string; startDate?: Date | null; leftAt?: Date | null; offboarding?: Offboarding | null };
type Account = { _id: ObjectIdT; role: string; account_status?: string; invitationStatus?: string; accessRevokedAt?: Date | null };
/** `isAdmin`: only an administrator closes the access of an administrator. */
export type DepartureActor = HrActor & { isAdmin: boolean };

const accountOf = (companyId: ObjectIdT, userId: ObjectIdT | null | undefined) =>
  userId ? User.findOne({ _id: userId, companyId }).select("_id role account_status invitationStatus accessRevokedAt").lean<Account | null>() : null;
const isOpen = (account: Account | null): account is Account => Boolean(account && account.account_status !== "suspended" && !account.accessRevokedAt && account.invitationStatus !== "revoked");
const isAdminRole = (role: string) => role === "administrator" || role === "super_admin";
/** The equipment this account holds now (assigned to it, or in its hands). */
const heldBy = (userId: unknown) => ({ archivedAt: null, $or: [{ assignedUserIds: userId }, { "currentAssignment.target": "user", "currentAssignment.userId": userId }] });
type Resource = { _id: ObjectIdT; name: string; reference?: string | null; assignedUserIds?: ObjectIdT[]; currentAssignment?: { target: string; userId?: ObjectIdT | null } | null };
const equipmentOf = (companyId: ObjectIdT, userId: ObjectIdT | null | undefined): Promise<Resource[]> =>
  userId ? WorkshopResource.find({ companyId, ...heldBy(userId) }).select("_id name reference assignedUserIds currentAssignment").sort({ name: 1 }).limit(RETURN_ITEMS_MAX).lean<Resource[]>().exec() : Promise.resolve([]);

const save = (person: Person, set: Record<string, unknown>) => Employee.updateOne({ _id: person._id, companyId: person.companyId }, { $set: set });

// ── planning ─────────────────────────────────────────────────────────────────

/** Takes the person out of what is planned after `lastDay`; days already passed stay as they were. */
async function releasePlanning(actor: HrActor, person: Person, lastDay: string, today: string): Promise<Pick<Offboarding, "assignments" | "eventIds" | "absences">> {
  const { companyId, userId } = person;
  const cut = lastDay >= today ? lastDay : addDays(today, -1);
  const done = { assignments: [] as NonNullable<Offboarding["assignments"]>, eventIds: [] as ObjectIdT[], absences: [] as NonNullable<Offboarding["absences"]> };
  const who = { actorId: actor.userId, ipAddress: actor.ipAddress ?? null };
  if (userId) {
    const rows = await ProjectAssignment.find({ companyId, userId, deletedAt: null, endDate: { $gt: dayToDate(cut) } }).select("_id projectId startDate endDate").lean<Array<{ _id: ObjectIdT; projectId: ObjectIdT; startDate: Date; endDate: Date }>>();
    for (const row of rows) {
      const target = { companyId, projectId: String(row.projectId), assignmentId: String(row._id), silent: true, ...who };
      const removed = dateToDay(row.startDate) > cut;
      const changed = removed ? (await deleteAssignment(target)).success : await endAssignment({ ...target, day: cut });
      if (changed) done.assignments.push({ assignmentId: row._id, projectId: row.projectId, from: removed ? row.startDate : dayToDate(addDays(cut, 1)), to: row.endDate, removed });
    }
    const events = await CalendarEvent.find({ companyId, deletedAt: null, attendeeUserIds: userId, start: { $gte: zonedWallTimeToUtc(addDays(cut, 1), "00:00") }, recurrence: null }).select("_id title").lean<Array<{ _id: ObjectIdT; title: string }>>();
    for (const event of events) {
      const changed = await CalendarEvent.updateOne({ _id: event._id, companyId, attendeeUserIds: userId }, { $pull: { attendeeUserIds: userId }, $set: { updatedBy: toId(actor.userId) } });
      if (changed.modifiedCount !== 1) continue;
      done.eventIds.push(event._id);
      await recordAuditLog({ entityType: "calendarEvent", entityId: String(event._id), companyId: String(companyId), action: "updated", performedBy: actor.userId, newValue: { title: event.title, attendeeRemoved: String(userId), departure: true }, ipAddress: actor.ipAddress ?? null });
    }
  }
  const absences = await AbsenceRequest.find({ companyId, status: { $in: ["pending", "approved"] }, startDate: { $gt: dayToDate(cut) }, $or: [{ employeeId: person._id }, ...(userId ? [{ userId }] : [])] })
    .select("_id status userId")
    .lean<Array<{ _id: ObjectIdT; status: "pending" | "approved"; userId?: ObjectIdT | null }>>();
  for (const row of absences) {
    const cancelled = row.userId
      ? await cancelAbsence({ companyId, actor: { userId: actor.userId, canManage: true, canSeeTeam: true }, id: String(row._id), note: translate("fr", "hr.departure.absenceNote"), silent: true, ipAddress: actor.ipAddress })
      : await cancelEmployeeAbsence(actor, String(person._id), String(row._id));
    if (cancelled.success) done.absences.push({ absenceId: row._id, status: row.status });
  }
  await invalidatePlanningCache(companyId);
  return done;
}

/** Puts back what the departure changed and that still lies ahead. */
async function restorePlanning(actor: HrActor, person: Person, steps: Offboarding, today: string): Promise<void> {
  const { companyId, userId } = person;
  const who = { actorId: actor.userId, ipAddress: actor.ipAddress ?? null };
  for (const row of steps.assignments ?? []) {
    if (dateToDay(row.to) < today) continue;
    await restoreAssignment({ companyId, projectId: String(row.projectId), assignmentId: String(row.assignmentId), endedOn: row.removed ? null : addDays(dateToDay(row.from), -1), endDay: dateToDay(row.to), ...who });
  }
  if (userId && steps.eventIds?.length) await CalendarEvent.updateMany({ companyId, _id: { $in: steps.eventIds }, deletedAt: null, end: { $gte: new Date() } }, { $addToSet: { attendeeUserIds: userId }, $set: { updatedBy: toId(actor.userId) } });
  for (const row of steps.absences ?? []) await restoreAbsence({ companyId, id: String(row.absenceId), status: row.status, ...who });
  for (const row of steps.teams ?? []) {
    if (!userId) break;
    if (row.member) await Team.updateOne({ _id: row.teamId, companyId }, { $addToSet: { memberUserIds: userId } });
    if (row.leader) await Team.updateOne({ _id: row.teamId, companyId, leaderUserId: null }, { $set: { leaderUserId: userId } });
  }
  await invalidatePlanningCache(companyId);
}

// ── access ───────────────────────────────────────────────────────────────────

async function accessBlock(companyId: ObjectIdT, account: Account, byAdmin: boolean): Promise<AccessBlock | null> {
  if (await Company.exists({ _id: companyId, ownerUserId: account._id })) return "owner";
  if (!isAdminRole(account.role)) return null;
  if (!byAdmin || account.role === "super_admin") return "admin_only";
  const others = await User.countDocuments({ companyId, _id: { $ne: account._id }, role: "administrator", account_status: { $ne: "suspended" }, accessRevokedAt: null, invitationStatus: { $in: ["none", "accepted", null] } });
  return others === 0 ? "last_admin" : null;
}

/** Closes the access to this company only: the member row, never the login (Account) nor the rows of other companies. */
async function closeAccess(actor: HrActor, person: Person, byAdmin: boolean, automatic: boolean): Promise<Partial<Offboarding>> {
  const account = await accountOf(person.companyId, person.userId);
  if (!isOpen(account)) return { accessBlocked: null };
  const blocked = await accessBlock(person.companyId, account, byAdmin);
  if (blocked) return { accessBlocked: blocked };
  const invited = account.invitationStatus === "pending";
  const closed = await updateCompanyUser({ companyId: String(person.companyId), userId: String(account._id), ...(invited ? { revokeAccess: true } : { account_status: "suspended" as const }) });
  if (!closed.success) throw new Error(`[hr-departure] access not closed: ${closed.message}`);
  await recordAuditLog({ entityType: "user", entityId: String(account._id), companyId: String(person.companyId), action: "status_changed", performedBy: actor.userId, oldValue: { status: invited ? "invited" : "active" }, newValue: { status: invited ? "revoked" : "suspended", departure: true, automatic }, ipAddress: actor.ipAddress ?? null });
  return { accessClosed: invited ? "invitation" : "member", accessClosedAt: new Date(), accessBlocked: null };
}

/** The day after the last day: the access is closed and the person leaves the teams (a team is booked as a whole). */
async function finishDeparture(actor: HrActor, person: Person, byAdmin: boolean, automatic: boolean): Promise<Partial<Offboarding>> {
  const { companyId, userId } = person;
  const teams: NonNullable<Offboarding["teams"]> = [...(person.offboarding?.teams ?? [])];
  if (userId) {
    const rows = await Team.find({ companyId, $or: [{ memberUserIds: userId }, { leaderUserId: userId }] }).select("_id memberUserIds leaderUserId").lean<Array<{ _id: ObjectIdT; memberUserIds?: ObjectIdT[]; leaderUserId?: ObjectIdT | null }>>();
    for (const team of rows) {
      const leader = String(team.leaderUserId ?? "") === String(userId);
      await Team.updateOne({ _id: team._id, companyId }, { $pull: { memberUserIds: userId }, ...(leader ? { $set: { leaderUserId: null } } : {}) });
      teams.push({ teamId: team._id, member: (team.memberUserIds ?? []).some((id) => String(id) === String(userId)), leader });
    }
    if (rows.length) await invalidatePlanningCache(companyId);
  }
  return { teams, processedAt: new Date(), ...(await closeAccess(actor, person, byAdmin, automatic)) };
}

// ── actions ──────────────────────────────────────────────────────────────────

const prefixed = (steps: Partial<Offboarding>) => Object.fromEntries(Object.entries(steps).map(([key, value]) => [`offboarding.${key}`, value]));

async function findPerson(actor: HrActor, id: string): Promise<Person | null> {
  await ConnectDb();
  return (await employeeExists(actor.companyId, id)) as Person | null;
}
const ownFile = (actor: HrActor, person: Person) => String(person.userId ?? "") === actor.userId;

/** Records the last day (or changes it) and does every step that is due. */
export async function recordDeparture(actor: DepartureActor, id: string, lastDay: string, now: Date = new Date()): Promise<HrResult<{ _id: string }>> {
  const person = await findPerson(actor, id);
  if (!person) return hrFail(404, "notFound");
  if (ownFile(actor, person)) return hrFail(400, "ownDeparture");
  if (person.startDate && lastDay < dateToDay(person.startDate)) return hrFail(400, "leftBeforeStart", "lastDay");
  const today = businessToday(now);
  const former = person.offboarding ?? null;
  // An access closed on the former last day opens again for a later one; closed by hand before it, it stays closed.
  const reopen = Boolean(former?.processedAt) && lastDay >= today;
  if (former) {
    // Another date: first back to how it was, then the steps of the new date.
    const refused = await undo(actor, person, former, reopen, today);
    if (refused) return refused;
  }
  const kept = former?.items ?? [];
  const held = await equipmentOf(actor.companyId, person.userId);
  const items: Item[] = [
    ...kept,
    ...held.filter((row) => !kept.some((item) => String(item.resourceId ?? "") === String(row._id))).map((row) => ({ resourceId: row._id, label: [row.name, row.reference].filter(Boolean).join(" · ").slice(0, 160), status: "pending" as const })),
    ...(former ? [] : RETURN_KINDS.map((kind) => ({ kind, status: "pending" as const }))),
  ];
  const stillClosed = former?.accessClosed && !reopen ? { accessClosed: former.accessClosed, accessClosedAt: former.accessClosedAt } : {};
  // Saved before the planning is changed: whatever stops the steps, the departure is there and can be done again.
  await save(person, { leftAt: dayToDate(lastDay), offboarding: { recordedAt: now, recordedBy: toId(actor.userId), items, ...stillClosed }, updatedBy: toId(actor.userId) });
  await auditEmployee(actor, id, "archived", { lastDay });
  await save(person, prefixed(await releasePlanning(actor, person, lastDay, today)));
  if (lastDay < today) await save(person, prefixed(await finishDeparture(actor, { ...person, offboarding: null }, actor.isAdmin, false)));
  return { success: true, data: { _id: id } };
}

/** Gives the access back (when the departure closed it) and the planning. A failure = nothing was changed. */
async function undo(actor: HrActor, person: Person, steps: Offboarding, reopen: boolean, today: string) {
  if (reopen && steps.accessClosed && person.userId) {
    const seat = await checkUserLimit({ companyId: String(person.companyId), targetUserId: String(person.userId) });
    if (!seat.allowed) return { success: false as const, status: 409, message: USER_LIMIT_REACHED };
    // An invitation that expired in the meantime stays closed: HR sends a new one.
    const back = await updateCompanyUser({ companyId: String(person.companyId), userId: String(person.userId), ...(steps.accessClosed === "invitation" ? { revokeAccess: false } : { account_status: "active" as const }) });
    if (back.success) await recordAuditLog({ entityType: "user", entityId: String(person.userId), companyId: String(person.companyId), action: "status_changed", performedBy: actor.userId, newValue: { status: "active", departureCancelled: true }, ipAddress: actor.ipAddress ?? null });
  }
  await restorePlanning(actor, person, steps, today);
  return null;
}

export async function cancelDeparture(actor: DepartureActor, id: string, now: Date = new Date()): Promise<HrResult<{ _id: string }>> {
  const person = await findPerson(actor, id);
  if (!person) return hrFail(404, "notFound");
  if (ownFile(actor, person)) return hrFail(400, "ownDeparture");
  if (person.offboarding) {
    const refused = await undo(actor, person, person.offboarding, true, businessToday(now));
    if (refused) return refused;
  }
  await save(person, { leftAt: null, offboarding: null, updatedBy: toId(actor.userId) });
  await auditEmployee(actor, id, "restored", { formerLastDay: dayOrNull(person.leftAt) });
  return { success: true, data: { _id: id } };
}

/** « Close the access now »: before the last day, or once what blocked it is settled. */
export async function closeDepartureAccess(actor: DepartureActor, id: string): Promise<HrResult<{ _id: string }>> {
  const person = await findPerson(actor, id);
  if (!person?.leftAt) return hrFail(404, "notFound");
  if (ownFile(actor, person)) return hrFail(400, "ownDeparture");
  if (!person.offboarding) return hrFail(409, "departureNotStarted");
  const result = await closeAccess(actor, person, actor.isAdmin, false);
  await save(person, prefixed(result));
  if (result.accessBlocked) return hrFail(409, `access_${result.accessBlocked}`);
  return { success: true, data: { _id: id } };
}

/** One line of the checklist. `itemId`: the line, or the equipment itself. Returned equipment is also released in the fleet. */
export async function setReturnItem(actor: HrActor, id: string, input: { itemId: string; status: ReturnStatus; note?: string | null }): Promise<HrResult<{ _id: string }>> {
  const person = await findPerson(actor, id);
  if (!person?.offboarding || !isId(input.itemId)) return hrFail(404, "recordNotFound");
  const items = person.offboarding.items ?? [];
  let item = items.find((row) => String(row._id) === input.itemId || String(row.resourceId ?? "") === input.itemId);
  const held = await equipmentOf(actor.companyId, person.userId);
  const resource = held.find((row) => String(row._id) === (item ? String(item.resourceId ?? "") : input.itemId));
  if (!item) {
    // Assigned after the departure was recorded.
    if (!resource) return hrFail(404, "recordNotFound");
    item = { _id: new mongoose.Types.ObjectId(), resourceId: resource._id, label: [resource.name, resource.reference].filter(Boolean).join(" · ").slice(0, 160), status: "pending" };
    await Employee.updateOne({ _id: person._id, companyId: actor.companyId }, { $push: { "offboarding.items": item } });
  }
  if (resource && input.status === "returned") {
    if (resource.currentAssignment?.target === "user" && String(resource.currentAssignment.userId) === String(person.userId)) {
      const ended = await assignFleetResource({ companyId: actor.companyId, resourceId: String(resource._id), target: "none", actorId: actor.userId, ipAddress: actor.ipAddress });
      if (!ended.success) return ended;
    }
    if ((resource.assignedUserIds ?? []).some((user) => String(user) === String(person.userId))) {
      await WorkshopResource.updateOne({ _id: resource._id, companyId: actor.companyId }, { $pull: { assignedUserIds: person.userId }, $set: { updatedBy: toId(actor.userId) } });
      await recordAuditLog({ entityType: "workshopResource", entityId: String(resource._id), companyId: String(actor.companyId), action: "updated", fieldName: "assignedUserIds", performedBy: actor.userId, newValue: { returnedBy: String(person.userId) }, ipAddress: actor.ipAddress ?? null });
    }
  }
  const done = input.status !== "pending";
  await Employee.updateOne(
    { _id: person._id, companyId: actor.companyId, "offboarding.items._id": item._id },
    { $set: { "offboarding.items.$.status": input.status, "offboarding.items.$.doneAt": done ? new Date() : null, "offboarding.items.$.doneBy": done ? toId(actor.userId) : null, ...(input.note !== undefined ? { "offboarding.items.$.note": input.note } : {}) } }
  );
  await auditEmployee(actor, id, "updated", { record: "returnItem", item: item.kind ?? item.label ?? null, status: input.status });
  return { success: true, data: { _id: String(item._id) } };
}

export async function addReturnItem(actor: HrActor, id: string, label: string): Promise<HrResult<{ _id: string }>> {
  const person = await findPerson(actor, id);
  if (!person?.offboarding) return hrFail(404, "recordNotFound");
  if ((person.offboarding.items?.length ?? 0) >= RETURN_ITEMS_MAX) return hrFail(409, "tooManyRecords");
  const itemId = new mongoose.Types.ObjectId();
  await Employee.updateOne({ _id: person._id, companyId: actor.companyId }, { $push: { "offboarding.items": { _id: itemId, label, status: "pending" } } });
  await auditEmployee(actor, id, "updated", { record: "returnItem", item: label, added: true });
  return { success: true, data: { _id: String(itemId) } };
}

// ── reading ──────────────────────────────────────────────────────────────────

const itemStatus = (item: Item, held: ReadonlySet<string>): ReturnStatus => {
  if (!item.resourceId) return item.status;
  // The fleet has the last word: released there = returned, assigned again = to give back.
  if (held.has(String(item.resourceId))) return item.status === "returned" ? "pending" : item.status;
  return item.status === "pending" ? "returned" : item.status;
};

function accessState(account: Account | null, lastDay: string, steps: Offboarding | null, today: string): DepartureView["access"] {
  const closedAt = steps?.accessClosedAt ? new Date(steps.accessClosedAt).toISOString() : null;
  if (!account) return { state: "none", closedAt: null, blocked: null };
  if (!isOpen(account)) return { state: "closed", closedAt, blocked: null };
  if (steps?.accessBlocked) return { state: "blocked", closedAt: null, blocked: steps.accessBlocked };
  return { state: steps && !steps.processedAt && lastDay >= today ? "planned" : "open", closedAt: null, blocked: null };
}

/** The departure of an employee file; null when no last day is recorded. */
export async function departureView(row: { _id: ObjectIdT; companyId: ObjectIdT }, now: Date = new Date()): Promise<DepartureView | null> {
  const person = row as Person;
  if (!person.leftAt) return null;
  const { companyId, userId } = person;
  const steps = person.offboarding ?? null;
  const lastDay = dateToDay(person.leftAt);
  const [account, equipment, tasks, supervised, reports, shifts, repeated] = await Promise.all([
    accountOf(companyId, userId),
    equipmentOf(companyId, userId),
    userId ? Task.find({ companyId, assigneeId: userId, deletedAt: null, status: { $in: [...OPEN_TASK_STATUSES] } }).select("_id title").sort({ dueDate: 1 }).limit(20).lean<Array<{ _id: ObjectIdT; title: string }>>() : [],
    userId ? Project.find({ companyId, supervisorId: userId, deletedAt: null, status: { $nin: ["completed", "cancelled"] } }).select("_id number name").limit(20).lean<Array<{ _id: ObjectIdT; number: string; name: string }>>() : [],
    Employee.find({ companyId, managerId: person._id, leftAt: hereOn(businessToday(now)) }).select("_id firstName lastName").limit(50).lean<Person[]>(),
    WorkShift.countDocuments({ companyId, employeeId: person._id, status: { $in: ["open", "submitted"] } }),
    // A repeated appointment is one record for its past and its future: it is shown, never changed by itself.
    userId ? CalendarEvent.find({ companyId, deletedAt: null, attendeeUserIds: userId, "recurrence.frequency": { $type: "string" }, $or: [{ "recurrence.until": null }, { "recurrence.until": { $gt: person.leftAt } }] }).select("_id title").sort({ start: 1 }).limit(20).lean<Array<{ _id: ObjectIdT; title: string }>>() : [],
  ]);
  const held = new Set(equipment.map((item) => String(item._id)));
  const items = [...(steps?.items ?? []), ...(steps ? equipment.filter((resource) => !(steps.items ?? []).some((item) => String(item.resourceId ?? "") === String(resource._id))) : []).map((resource): Item => ({ _id: resource._id, resourceId: resource._id, label: [resource.name, resource.reference].filter(Boolean).join(" · "), status: "pending" }))];
  const [people, projects, teams] = await Promise.all([
    User.find({ companyId, _id: { $in: items.map((item) => item.doneBy).filter(Boolean) } }).select("_id name").lean<Array<{ _id: ObjectIdT; name?: string }>>(),
    Project.find({ companyId, _id: { $in: (steps?.assignments ?? []).map((item) => item.projectId) } }).select("_id number name").lean<Array<{ _id: ObjectIdT; number: string; name: string }>>(),
    Team.find({ companyId, _id: { $in: (steps?.teams ?? []).filter((team) => team.leader).map((team) => team.teamId) }, leaderUserId: null, archivedAt: null }).select("_id name").lean<Array<{ _id: ObjectIdT; name: string }>>(),
  ]);
  const names = new Map(people.map((item) => [String(item._id), item.name ?? ""]));
  const label = (project: { number: string; name: string }) => [project.number, project.name].filter(Boolean).join(" · ");
  const labels = new Map(projects.map((project) => [String(project._id), label(project)]));
  return {
    lastDay,
    started: Boolean(steps),
    access: accessState(account, lastDay, steps, businessToday(now)),
    planning: {
      gaps: (steps?.assignments ?? []).filter((item) => labels.has(String(item.projectId))).map((item) => ({ projectId: String(item.projectId), label: labels.get(String(item.projectId)) as string, from: dateToDay(item.from), to: dateToDay(item.to) })),
      events: steps?.eventIds?.length ?? 0,
      absences: steps?.absences?.length ?? 0,
    },
    items: items.map((item) => ({ _id: String(item._id), kind: item.kind ?? null, label: item.label ?? null, resourceId: item.resourceId ? String(item.resourceId) : null, status: itemStatus(item, held), note: item.note ?? null, doneAt: item.doneAt ? dateToDay(item.doneAt) : null, doneBy: item.doneBy ? (names.get(String(item.doneBy)) ?? null) : null })),
    follow: {
      tasks: tasks.map((task) => ({ _id: String(task._id), label: task.title })),
      projects: supervised.map((project) => ({ _id: String(project._id), label: label(project) })),
      people: reports.map((report) => ({ _id: String(report._id), label: fullName(report) })),
      teams: teams.map((team) => ({ _id: String(team._id), label: team.name })),
      events: repeated.map((event) => ({ _id: String(event._id), label: event.title })),
      shifts,
    },
  };
}

/** Departures that still need something: the day has not come, things to return, or an access that is still open. */
export async function departuresInProgress(companyId: ObjectIdT, today: string): Promise<DepartureSummary[]> {
  const rows = await Employee.find({ companyId, leftAt: { $ne: null }, "offboarding.recordedAt": { $ne: null } }).select("_id companyId userId firstName lastName leftAt offboarding").sort({ leftAt: 1 }).limit(200).lean<Person[]>();
  if (rows.length === 0) return [];
  const userIds = rows.map((row) => row.userId).filter((id): id is ObjectIdT => Boolean(id));
  const [accounts, equipment] = await Promise.all([
    User.find({ companyId, _id: { $in: userIds } }).select("_id role account_status invitationStatus accessRevokedAt").lean<Account[]>(),
    WorkshopResource.find({ companyId, archivedAt: null, $or: [{ assignedUserIds: { $in: userIds } }, { "currentAssignment.userId": { $in: userIds } }] }).select("_id assignedUserIds currentAssignment").lean<Resource[]>(),
  ]);
  const byId = new Map(accounts.map((account) => [String(account._id), account]));
  return rows.flatMap((row) => {
    const mine = String(row.userId ?? "none");
    const held = new Set(equipment.filter((item) => String(item.currentAssignment?.userId ?? "") === mine || (item.assignedUserIds ?? []).some((id) => String(id) === mine)).map((item) => String(item._id)));
    const items = row.offboarding?.items ?? [];
    const added = [...held].filter((id) => !items.some((item) => String(item.resourceId ?? "") === id)).length;
    const toReturn = items.filter((item) => itemStatus(item, held) === "pending").length + added;
    const lastDay = dateToDay(row.leftAt as Date);
    const access = accessState(byId.get(mine) ?? null, lastDay, row.offboarding ?? null, today).state;
    const waiting = lastDay >= today || toReturn > 0 || access === "open" || access === "blocked";
    return waiting ? [{ employeeId: String(row._id), name: fullName(row), lastDay, toReturn, access }] : [];
  });
}

// ── the day after the last day ───────────────────────────────────────────────

/** Run with the calendar jobs: does the steps of the people whose last day has passed, once each, and tells HR. */
export async function runDeparturePass(now: Date = new Date()): Promise<{ done: number; failed: number }> {
  await ConnectDb();
  const today = businessToday(now);
  const totals = { done: 0, failed: 0 };
  const rows = await Employee.find({ leftAt: { $lt: dayToDate(today) }, "offboarding.recordedAt": { $ne: null }, "offboarding.processedAt": null }).select("_id companyId userId firstName lastName leftAt offboarding").limit(100).lean<Person[]>();
  if (rows.length === 0) return totals;
  const live = new Set((await Company.find({ _id: { $in: rows.map((row) => row.companyId) }, status: { $ne: "suspended" }, deletedAt: null }).select("_id").lean<Array<{ _id: ObjectIdT }>>()).map((row) => String(row._id)));
  for (const person of rows) {
    if (!live.has(String(person.companyId))) continue;
    // Claimed first: two runs at the same time never do the steps twice.
    const claimed = await Employee.updateOne({ _id: person._id, companyId: person.companyId, leftAt: person.leftAt, "offboarding.recordedAt": person.offboarding?.recordedAt, "offboarding.processedAt": null }, { $set: { "offboarding.processedAt": now } });
    if (claimed.modifiedCount !== 1) continue;
    const actor: HrActor = { companyId: person.companyId, userId: String(person.offboarding?.recordedBy) };
    try {
      const recorder = await accountOf(person.companyId, person.offboarding?.recordedBy);
      const steps = await finishDeparture(actor, person, Boolean(recorder && isAdminRole(recorder.role)), true);
      await save(person, prefixed(steps));
      totals.done += 1;
      await notifyDeparture(person, steps.accessBlocked ?? null, now);
    } catch (error) {
      await Employee.updateOne({ _id: person._id, companyId: person.companyId }, { $set: { "offboarding.processedAt": null } });
      totals.failed += 1;
      console.error("[hr-departure] steps failed", { employeeId: String(person._id), error });
    }
  }
  return totals;
}

async function notifyDeparture(person: Person, blocked: AccessBlock | null, now: Date): Promise<void> {
  const name = fullName(person);
  const [summary] = (await departuresInProgress(person.companyId, businessToday(now))).filter((row) => row.employeeId === String(person._id));
  const link = `/hr/employees/${person._id}`;
  const message = (locale: "en" | "fr") => [blocked ? translate(locale, `hr.departure.blocked.${blocked}`) : null, summary?.toReturn ? translate(locale, `hr.departure.toReturn.${summary.toReturn === 1 ? "one" : "other"}`, { count: summary.toReturn }) : null].filter(Boolean).join(" ") || translate(locale, "hr.notification.departureMessage");
  try {
    await notifyUsers({
      companyId: person.companyId,
      userIds: await hrManagerIds(person.companyId),
      type: "hr_deadline",
      entityType: "employee",
      entityId: person._id,
      entityName: name,
      metadata: { link, kind: "departure" },
      link,
      title: (locale) => translate(locale, `hr.notification.${blocked ? "departureBlockedTitle" : "departureTitle"}`, { name }),
      message,
      push: true,
    });
  } catch (error) {
    console.error("[hr-departure] notification failed", { employeeId: String(person._id), error });
  }
}
