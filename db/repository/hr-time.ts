/**
 * Human resources (29 Dec 2026): clock-ins, breaks, overtime and timesheets. Employees clock their own time (also without
 * a project); HR and the managers (hrTime) correct, add and approve. Approving a shift that has a project and a linked
 * account adds its hours to that project through the existing time entries, so the labour cost is counted once.
 * Every query is filtered by companyId; every change is audited. Server-only.
 */
import mongoose from "mongoose";

import ConnectDb from "@/db/connectDb";
import AbsenceRequest from "@/db/models/AbsenceRequest";
import Client from "@/db/models/Client";
import CompanyProfile from "@/db/models/CompanyProfile";
import Employee from "@/db/models/Employee";
import Project from "@/db/models/Project";
import TimeEntry from "@/db/models/TimeEntry";
import WorkShift from "@/db/models/WorkShift";
import { auditEmployee, dayOrNull, employeeExists, hrFail, isId, toId, type HrActor, type HrResult, type OwnEmployee } from "@/db/repository/hr-employee";
import { findVisibleProject } from "@/db/repository/project";
import { loadCompanyPlanningContext } from "@/db/repository/planning-settings";
import { createTimeEntry, softDeleteTimeEntry } from "@/db/repository/time-entry";
import { addDays, businessToday, zonedDay, zonedTime, zonedWallTimeToUtc } from "@/lib/calendar/view";
import { countryCodeOf } from "@/lib/countries";
import { fullName, SHIFT_CHECK_MINUTES, type ShiftStatus } from "@/lib/hr/constants";
import { holidaySet } from "@/lib/hr/public-holidays";
import { breakMinutesOf, companySchedule, quarterHours, timeTotals, workedMinutes, type AbsenceSpan, type ScheduleDay, type TimeTotals } from "@/lib/hr/time";
import type { OwnTime, ShiftView, StaffTime } from "@/lib/hr/types";
import { dateToDay, dayToDate } from "@/lib/planning/constants";
import { projectWriteFailure } from "@/lib/projects/write-guard";
import type { ClockInput, ShiftInput } from "@/validators/hr.schema";

type ObjectIdT = mongoose.Types.ObjectId;
type ShiftRow = {
  _id: ObjectIdT;
  companyId: ObjectIdT;
  employeeId: ObjectIdT;
  date: Date;
  clockIn: Date;
  clockOut?: Date | null;
  breaks?: Array<{ start: Date; end?: Date | null }>;
  breakMinutes?: number;
  projectId?: ObjectIdT | null;
  note?: string | null;
  source: "self" | "hr";
  status: ShiftStatus;
  timeEntryId?: ObjectIdT | null;
};
type StaffRow = { _id: ObjectIdT; userId?: ObjectIdT | null; employeeNumber: string; firstName: string; lastName?: string; departmentKey?: string | null; schedule?: ScheduleDay[] | null; startDate?: Date | null; leftAt?: Date | null };
const LIMIT = 5000;

const timesOf = (row: ShiftRow) => ({ clockIn: row.clockIn, clockOut: row.clockOut ?? null, breaks: (row.breaks ?? []).map((item) => ({ start: item.start, end: item.end ?? null })), breakMinutes: row.breakMinutes ?? 0 });

/** What the company sets for everyone: the working time of the planning, and the public holidays of Luxembourg. */
export async function companyTime(companyId: ObjectIdT): Promise<{ schedule: ScheduleDay[]; luxembourg: boolean }> {
  const [context, profile] = await Promise.all([loadCompanyPlanningContext(companyId), CompanyProfile.findOne({ companyId }).select("country").lean<{ country?: string | null } | null>()]);
  // No country on the profile: Luxembourg, where ROBY-HUB companies are by default.
  const country = profile?.country?.trim();
  return { schedule: companySchedule(context.planning), luxembourg: !country || countryCodeOf(country) === "LU" };
}

/** The person's own week, else the company's. An empty own schedule counts as none. */
export const scheduleOf = (own: ScheduleDay[] | null | undefined, company: ScheduleDay[]): { custom: boolean; days: ScheduleDay[] } =>
  own?.length ? { custom: true, days: own.map((row) => ({ day: row.day, start: row.start, end: row.end, breakMinutes: row.breakMinutes ?? 0 })) } : { custom: false, days: company };

async function projectLabels(companyId: ObjectIdT, rows: ShiftRow[]): Promise<Map<string, NonNullable<ShiftView["project"]>>> {
  const ids = [...new Set(rows.filter((row) => row.projectId).map((row) => String(row.projectId)))];
  if (ids.length === 0) return new Map();
  const projects = await Project.find({ companyId, _id: { $in: ids.map(toId) } }).select("_id number name clientId").lean<Array<{ _id: ObjectIdT; number: string; name: string; clientId?: ObjectIdT | null }>>();
  const clients = await Client.find({ companyId, _id: { $in: projects.filter((row) => row.clientId).map((row) => row.clientId) } }).select("_id fullName companyName").lean<Array<{ _id: ObjectIdT; fullName?: string | null; companyName?: string | null }>>();
  const names = new Map(clients.map((row) => [String(row._id), row.companyName || row.fullName || null]));
  return new Map(projects.map((row) => [String(row._id), { _id: String(row._id), label: [row.number, row.name].filter(Boolean).join(" · "), client: row.clientId ? (names.get(String(row.clientId)) ?? null) : null }]));
}

function shiftView(row: ShiftRow, projects: Map<string, NonNullable<ShiftView["project"]>>, now: Date): ShiftView {
  const times = timesOf(row);
  const worked = workedMinutes(times, now);
  return {
    _id: String(row._id),
    employeeId: String(row.employeeId),
    day: dateToDay(row.date),
    clockIn: new Date(row.clockIn).toISOString(),
    clockOut: row.clockOut ? new Date(row.clockOut).toISOString() : null,
    breaks: times.breaks.map((item) => ({ start: new Date(item.start).toISOString(), end: item.end ? new Date(item.end).toISOString() : null })),
    breakMinutes: times.breakMinutes,
    start: zonedTime(new Date(row.clockIn)),
    end: row.clockOut ? zonedTime(new Date(row.clockOut)) : null,
    workedMinutes: worked,
    pausedMinutes: breakMinutesOf(times, now),
    onBreak: row.status === "open" && times.breaks.some((item) => !item.end),
    project: row.projectId ? (projects.get(String(row.projectId)) ?? null) : null,
    note: row.note ?? null,
    source: row.source,
    status: row.status,
    toCheck: row.status !== "approved" && worked > SHIFT_CHECK_MINUTES,
    onProject: Boolean(row.timeEntryId),
  };
}

const viewsOf = async (companyId: ObjectIdT, rows: ShiftRow[], now: Date) => {
  const projects = await projectLabels(companyId, rows);
  return rows.map((row) => shiftView(row, projects, now));
};

/** Approved absences between two days, by employee id (through the account, or recorded in the file). */
async function absencesBetween(companyId: ObjectIdT, staff: StaffRow[], from: string, to: string): Promise<Map<string, AbsenceSpan[]>> {
  const byUser = new Map(staff.filter((row) => row.userId).map((row) => [String(row.userId), String(row._id)]));
  const rows = await AbsenceRequest.find({ companyId, status: "approved", startDate: { $lte: dayToDate(to) }, endDate: { $gte: dayToDate(from) } })
    .select("userId employeeId startDate endDate halfDayStart halfDayEnd")
    .limit(LIMIT)
    .lean<Array<{ userId?: ObjectIdT | null; employeeId?: ObjectIdT | null; startDate: Date; endDate: Date; halfDayStart?: boolean; halfDayEnd?: boolean }>>();
  const out = new Map<string, AbsenceSpan[]>();
  for (const row of rows) {
    const key = row.userId ? byUser.get(String(row.userId)) : row.employeeId ? String(row.employeeId) : undefined;
    if (key) out.set(key, [...(out.get(key) ?? []), { startDate: dateToDay(row.startDate), endDate: dateToDay(row.endDate), halfDayStart: row.halfDayStart, halfDayEnd: row.halfDayEnd }]);
  }
  return out;
}

const STAFF_FIELDS = "_id userId employeeNumber firstName lastName departmentKey schedule startDate leftAt";

/** Each person's first clock-in: the days before it were not clocked at all, so they are not missing hours. */
async function firstShiftDays(companyId: ObjectIdT, employeeId?: string): Promise<Map<string, string>> {
  const rows = await WorkShift.aggregate<{ _id: ObjectIdT; first: Date }>([{ $match: { companyId, ...(employeeId ? { employeeId: toId(employeeId) } : {}) } }, { $group: { _id: "$employeeId", first: { $min: "$date" } } }]);
  return new Map(rows.map((row) => [String(row._id), dateToDay(row.first)]));
}

/** Shifts and totals of the staff (or of one person) over a period. */
async function load(companyId: ObjectIdT, range: { from: string; to: string }, now: Date, employeeId?: string) {
  await ConnectDb();
  const staffFilter = employeeId ? { _id: toId(employeeId) } : { $or: [{ leftAt: null }, { leftAt: { $gte: dayToDate(range.from) } }] };
  const [company, staff, rows] = await Promise.all([
    companyTime(companyId),
    Employee.find({ companyId, ...staffFilter }).select(STAFF_FIELDS).sort({ lastName: 1, firstName: 1 }).limit(2000).lean<StaffRow[]>(),
    WorkShift.find({ companyId, date: { $gte: dayToDate(range.from), $lte: dayToDate(range.to) }, ...(employeeId ? { employeeId: toId(employeeId) } : {}) }).sort({ clockIn: -1 }).limit(LIMIT).lean<ShiftRow[]>(),
  ]);
  const [absences, firstDays] = await Promise.all([absencesBetween(companyId, staff, range.from, range.to), firstShiftDays(companyId, employeeId)]);
  const holidays = holidaySet(range.from, range.to, company.luxembourg);
  const today = businessToday(now);
  const totals = new Map<string, TimeTotals>();
  for (const person of staff) {
    const id = String(person._id);
    totals.set(
      id,
      timeTotals({
        ...range,
        today,
        now,
        schedule: scheduleOf(person.schedule, company.schedule).days,
        shifts: rows.filter((row) => String(row.employeeId) === id).map((row) => ({ ...timesOf(row), day: dateToDay(row.date) })),
        absences: absences.get(id) ?? [],
        holidays,
        activeFrom: [dayOrNull(person.startDate), firstDays.get(id)].filter((day): day is string => Boolean(day)).sort().at(-1) ?? null,
        activeTo: dayOrNull(person.leftAt),
      })
    );
  }
  return { staff, rows, totals };
}

export async function getOwnTime(companyId: ObjectIdT, employeeId: string, range: { from: string; to: string }, now: Date = new Date()): Promise<OwnTime> {
  const [{ rows, totals }, open] = await Promise.all([load(companyId, range, now, employeeId), WorkShift.findOne({ companyId, employeeId: toId(employeeId), status: "open" }).lean<ShiftRow | null>()]);
  const views = await viewsOf(companyId, open && !rows.some((row) => String(row._id) === String(open._id)) ? [...rows, open] : rows, now);
  return {
    ...range,
    open: open ? (views.find((row) => row._id === String(open._id)) ?? null) : null,
    shifts: views.filter((row) => row.day >= range.from && row.day <= range.to),
    totals: totals.get(employeeId) ?? { worked: 0, expected: 0, overtime: 0, difference: 0, remaining: null, days: [] },
  };
}

export async function getStaffTime(companyId: ObjectIdT, range: { from: string; to: string }, now: Date = new Date()): Promise<StaffTime> {
  const { staff, rows, totals } = await load(companyId, range, now);
  const shifts = await viewsOf(companyId, rows, now);
  const projects = new Map<string, { project: ShiftView["project"]; minutes: number; people: Set<string> }>();
  for (const shift of shifts) {
    const entry = projects.get(shift.project?._id ?? "") ?? { project: shift.project, minutes: 0, people: new Set<string>() };
    entry.minutes += shift.workedMinutes;
    entry.people.add(shift.employeeId);
    projects.set(shift.project?._id ?? "", entry);
  }
  return {
    ...range,
    employees: staff.map((person) => {
      const id = String(person._id);
      const own = shifts.filter((row) => row.employeeId === id);
      const { days: _days, ...sums } = totals.get(id) as TimeTotals;
      void _days;
      return { _id: id, name: fullName(person), employeeNumber: person.employeeNumber, departmentKey: person.departmentKey ?? null, totals: sums, toApprove: own.filter((row) => row.status === "submitted").length, open: own.some((row) => row.status === "open") };
    }),
    shifts,
    projects: [...projects.values()].map((row) => ({ project: row.project, minutes: row.minutes, people: row.people.size })).sort((a, b) => b.minutes - a.minutes),
  };
}

// ── clocking ─────────────────────────────────────────────────────────────────

async function checkProject(companyId: ObjectIdT, projectId: string | null | undefined) {
  if (!projectId) return null;
  if (!isId(projectId) || !(await Project.exists({ _id: toId(projectId), companyId, deletedAt: null }))) return hrFail(400, "projectUnknown", "projectId");
  // No hours on a cancelled or closed project (the shared guard of every project cost).
  const closed = await projectWriteFailure(String(companyId), projectId);
  return closed ? { success: false as const, status: 409, message: closed.message, field: "projectId" } : null;
}

/** `actor.role`: an employee only clocks on the projects they can see. */
export async function clock(actor: HrActor & { role: string }, employee: OwnEmployee, input: ClockInput, now: Date = new Date()): Promise<HrResult<{ _id: string }>> {
  await ConnectDb();
  const by = toId(actor.userId);
  const filter = { companyId: actor.companyId, employeeId: toId(employee._id), status: "open" as const };
  if (input.projectId && !(await findVisibleProject({ companyId: actor.companyId, access: { userId: actor.userId, role: actor.role, canManage: false }, id: input.projectId }))) return hrFail(400, "projectUnknown", "projectId");
  if (input.action === "in") {
    const refused = await checkProject(actor.companyId, input.projectId);
    if (refused) return refused;
    // Clocked in again within a shift HR typed for now: the hours would count twice.
    if (await WorkShift.exists({ companyId: actor.companyId, employeeId: filter.employeeId, clockIn: { $lte: now }, clockOut: { $gt: now } })) return hrFail(409, "shiftOverlap");
    try {
      const created = await WorkShift.create({ ...filter, date: dayToDate(zonedDay(now)), clockIn: now, projectId: input.projectId ? toId(input.projectId) : null, note: input.note ?? null, source: "self", createdBy: by, updatedBy: by });
      await auditEmployee(actor, employee._id, "created", { record: "shift", recordId: String(created._id) });
      return { success: true, data: { _id: String(created._id) } };
    } catch (error) {
      // The unique « one open shift » index: a second tap or a second phone.
      if ((error as { code?: number } | null)?.code === 11000) return hrFail(409, "alreadyClockedIn");
      throw error;
    }
  }

  const open = await WorkShift.findOne(filter).lean<ShiftRow | null>();
  if (!open) return hrFail(409, "notClockedIn");
  const paused = (open.breaks ?? []).some((row) => !row.end);
  if (input.action === "break_start" ? paused : input.action === "break_end" ? !paused : false) return hrFail(409, paused ? "alreadyOnBreak" : "notOnBreak");
  let changed: { modifiedCount: number };
  // Each update repeats the state it was decided on, so two taps at the same moment apply once.
  const running = { ...filter, _id: open._id, breaks: { $elemMatch: { end: null } } };
  const working = { ...filter, _id: open._id, breaks: { $not: { $elemMatch: { end: null } } } };
  if (input.action === "project") {
    const refused = await checkProject(actor.companyId, input.projectId);
    if (refused) return refused;
    if (input.from === "now" && workedMinutes(timesOf(open), now) > 0) {
      // The hours done so far stay on the first project: that clock-in ends and the next one starts at the same moment.
      const closed = await WorkShift.updateOne(paused ? running : working, { $set: { clockOut: now, status: "submitted", updatedBy: by, ...(paused ? { "breaks.$.end": now } : {}) } });
      if (closed.modifiedCount !== 1) return hrFail(409, "clockChanged");
      return clock(actor, employee, { action: "in", projectId: input.projectId }, now);
    }
    changed = await WorkShift.updateOne({ ...filter, _id: open._id }, { $set: { projectId: input.projectId ? toId(input.projectId) : null, updatedBy: by } });
    if (changed.modifiedCount === 1) await auditEmployee(actor, employee._id, "updated", { record: "shift", recordId: String(open._id), projectId: input.projectId ?? null });
  } else if (input.action === "break_start") changed = await WorkShift.updateOne(working, { $push: { breaks: { start: now, end: null } }, $set: { updatedBy: by } });
  else if (input.action === "break_end") changed = await WorkShift.updateOne(running, { $set: { "breaks.$.end": now, updatedBy: by } });
  else {
    const refused = await checkProject(actor.companyId, input.projectId);
    if (refused) return refused;
    changed = await WorkShift.updateOne(paused ? running : working, {
      $set: { clockOut: now, status: "submitted", updatedBy: by, ...(paused ? { "breaks.$.end": now } : {}), ...(input.projectId !== undefined ? { projectId: input.projectId ? toId(input.projectId) : null } : {}), ...(input.note ? { note: input.note } : {}) },
    });
  }
  if (changed.modifiedCount !== 1) return hrFail(409, "clockChanged");
  if (input.action === "out") await auditEmployee(actor, employee._id, "completed", { record: "shift", recordId: String(open._id) });
  return { success: true, data: { _id: String(open._id) } };
}

// ── HR and managers ──────────────────────────────────────────────────────────

/** Adds (`shiftId` null) or corrects a shift by hand; an approved one must be reopened first. */
export async function saveShift(actor: HrActor, shiftId: string | null, input: ShiftInput, now: Date = new Date()): Promise<HrResult<{ _id: string }>> {
  await ConnectDb();
  if (!(await employeeExists(actor.companyId, input.employeeId))) return hrFail(404, "notFound");
  const current = shiftId ? (isId(shiftId) ? await WorkShift.findOne({ _id: toId(shiftId), companyId: actor.companyId, employeeId: toId(input.employeeId) }).lean<ShiftRow | null>() : null) : null;
  if (shiftId && !current) return hrFail(404, "recordNotFound");
  if (current?.status === "approved") return hrFail(409, "shiftApproved");
  const clockIn = zonedWallTimeToUtc(input.date, input.start);
  const clockOut = zonedWallTimeToUtc(input.end <= input.start ? addDays(input.date, 1) : input.date, input.end);
  if (clockOut.getTime() > now.getTime() + 60_000) return hrFail(400, "shiftInFuture", "end");
  if (input.projectId && input.projectId !== String(current?.projectId ?? "")) {
    const refused = await checkProject(actor.companyId, input.projectId);
    if (refused) return refused;
  }
  const overlap = await WorkShift.exists({ companyId: actor.companyId, employeeId: toId(input.employeeId), ...(current ? { _id: { $ne: current._id } } : {}), clockIn: { $lt: clockOut }, $or: [{ clockOut: null }, { clockOut: { $gt: clockIn } }] });
  if (overlap) return hrFail(409, "shiftOverlap", "start");
  const by = toId(actor.userId);
  // The clocked breaks keep their hours when the break is not what is being corrected.
  const breaks = (current?.breaks ?? []).filter((row) => row.end);
  const sameBreak = Boolean(current && breaks.length && breaks.length === current.breaks?.length && breakMinutesOf(timesOf(current), now) === input.breakMinutes && breaks.every((row) => row.start >= clockIn && (row.end as Date) <= clockOut));
  const set = { date: dayToDate(input.date), clockIn, clockOut, breaks: sameBreak ? breaks : [], breakMinutes: sameBreak ? (current?.breakMinutes ?? 0) : input.breakMinutes, projectId: input.projectId ? toId(input.projectId) : null, note: input.note ?? null, status: "submitted", updatedBy: by };
  let id: string;
  if (current) {
    const updated = await WorkShift.updateOne({ _id: current._id, companyId: actor.companyId, status: { $ne: "approved" } }, { $set: set });
    if (updated.matchedCount !== 1) return hrFail(409, "shiftApproved");
    id = String(current._id);
  } else {
    id = String((await WorkShift.create({ ...set, companyId: actor.companyId, employeeId: toId(input.employeeId), source: "hr", createdBy: by }))._id);
  }
  await auditEmployee(actor, input.employeeId, current ? "updated" : "created", { record: "shift", recordId: id, date: input.date, start: input.start, end: input.end, breakMinutes: input.breakMinutes });
  return { success: true, data: { _id: id } };
}

export async function deleteShift(actor: HrActor, shiftId: string): Promise<HrResult<{ deleted: true }>> {
  await ConnectDb();
  if (!isId(shiftId)) return hrFail(404, "recordNotFound");
  const row = await WorkShift.findOneAndDelete({ _id: toId(shiftId), companyId: actor.companyId, status: { $ne: "approved" } }).lean<ShiftRow | null>();
  if (!row) return (await WorkShift.exists({ _id: toId(shiftId), companyId: actor.companyId })) ? hrFail(409, "shiftApproved") : hrFail(404, "recordNotFound");
  await auditEmployee(actor, String(row.employeeId), "deleted", { record: "shift", recordId: shiftId, date: dateToDay(row.date) });
  return { success: true, data: { deleted: true } };
}

/**
 * Approves finished shifts. With a project and a linked account the hours go to the project, rounded to a quarter of an
 * hour, unless that person already has hours typed on that project that day (they would count twice).
 * `problems`: shifts left as they were, with the reason (project closed since, more than 24 h on the day…).
 */
export async function approveShifts(actor: HrActor & { role: string }, ids: string[], now: Date = new Date()): Promise<{ approved: number; problems: Array<{ _id: string; message: string }> }> {
  await ConnectDb();
  const rows = await WorkShift.find({ _id: { $in: [...new Set(ids)].map(toId) }, companyId: actor.companyId, status: "submitted" }).sort({ clockIn: 1 }).lean<ShiftRow[]>();
  const staff = new Map((await Employee.find({ companyId: actor.companyId, _id: { $in: rows.map((row) => row.employeeId) } }).select("_id userId").lean<StaffRow[]>()).map((row) => [String(row._id), row]));
  const out = { approved: 0, problems: [] as Array<{ _id: string; message: string }> };
  for (const row of rows) {
    // Claimed first: two people approving at the same moment never add the hours twice.
    const claimed = await WorkShift.updateOne({ _id: row._id, companyId: actor.companyId, status: "submitted" }, { $set: { status: "approved", approvedBy: toId(actor.userId), approvedAt: now } });
    if (claimed.modifiedCount !== 1) continue;
    const userId = staff.get(String(row.employeeId))?.userId;
    if (row.projectId && userId) {
      const typed = await TimeEntry.find({ companyId: actor.companyId, userId, projectId: row.projectId, date: row.date, deletedAt: null }).select("_id").lean<Array<{ _id: ObjectIdT }>>();
      const fromShifts = await WorkShift.countDocuments({ companyId: actor.companyId, timeEntryId: { $in: typed.map((entry) => entry._id) } });
      if (typed.length === fromShifts) {
        const created = await createTimeEntry({
          companyId: actor.companyId,
          access: { userId: actor.userId, role: actor.role, canManage: true },
          input: { projectId: String(row.projectId), userId: String(userId), date: dateToDay(row.date), hours: quarterHours(workedMinutes(timesOf(row), now)), note: row.note ?? null },
          ipAddress: actor.ipAddress,
          now,
        });
        if (!created.success) {
          await WorkShift.updateOne({ _id: row._id }, { $set: { status: "submitted", approvedBy: null, approvedAt: null } });
          out.problems.push({ _id: String(row._id), message: created.message });
          continue;
        }
        await WorkShift.updateOne({ _id: row._id }, { $set: { timeEntryId: created.data._id } });
      }
    }
    await auditEmployee(actor, String(row.employeeId), "approved", { record: "shift", recordId: String(row._id), date: dateToDay(row.date) });
    out.approved += 1;
  }
  return out;
}

/** Takes an approval back; the hours it added to the project are removed. */
export async function reopenShift(actor: HrActor & { role: string }, shiftId: string): Promise<HrResult<{ _id: string }>> {
  await ConnectDb();
  if (!isId(shiftId)) return hrFail(404, "recordNotFound");
  const row = await WorkShift.findOneAndUpdate({ _id: toId(shiftId), companyId: actor.companyId, status: "approved" }, { $set: { status: "submitted", approvedBy: null, approvedAt: null, timeEntryId: null } }).lean<ShiftRow | null>();
  if (!row) return hrFail(404, "recordNotFound");
  if (row.timeEntryId) {
    const removed = await softDeleteTimeEntry({ companyId: actor.companyId, access: { userId: actor.userId, role: actor.role, canManage: true }, id: String(row.timeEntryId), ipAddress: actor.ipAddress });
    // Already deleted on the project: nothing left to take back. Any other refusal keeps the approval.
    if (!removed.success && removed.status !== 404) {
      await WorkShift.updateOne({ _id: row._id }, { $set: { status: "approved", approvedBy: toId(actor.userId), approvedAt: new Date(), timeEntryId: row.timeEntryId } });
      return removed;
    }
  }
  await auditEmployee(actor, String(row.employeeId), "status_changed", { record: "shift", recordId: shiftId, status: "submitted" });
  return { success: true, data: { _id: shiftId } };
}

export const countShiftsToApprove = (companyId: ObjectIdT): Promise<number> => WorkShift.countDocuments({ companyId, status: "submitted" });
