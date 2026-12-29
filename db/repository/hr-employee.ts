/**
 * Human resources (client request 29 Dec 2026): employee files. A file exists on its own; linked to a user account it
 * brings together what the application already knows about that person: absences, planning, equipment. Every query is
 * filtered by companyId. Audit entries name the changed fields, never the personal values. Server-only.
 */
import mongoose from "mongoose";

import ConnectDb from "@/db/connectDb";
import AbsenceRequest from "@/db/models/AbsenceRequest";
import Employee from "@/db/models/Employee";
import EmployeeCredential from "@/db/models/EmployeeCredential";
import Project from "@/db/models/Project";
import ProjectAssignment from "@/db/models/ProjectAssignment";
import TimeEntry from "@/db/models/TimeEntry";
import User from "@/db/models/User";
import WorkshopResource from "@/db/models/WorkshopResource";
import { createAbsence, reviewAbsence } from "@/db/repository/absence";
import { recordAuditLog } from "@/db/repository/audit";
import { departureView } from "@/db/repository/hr-departure";
import { listHrDocuments } from "@/db/repository/hr-documents";
import { listClaims } from "@/db/repository/hr-expenses";
import { listAccidents, listCredentials, listPay, listVisits } from "@/db/repository/hr-records";
import { plannableUserFilter } from "@/db/repository/planning";
import { setUserHourlyCostRate } from "@/db/repository/profitability";
import { calendarOf, companyTime, hereOn, scheduleOf, type CompanyTime } from "@/db/repository/work-calendar";
import { businessToday } from "@/lib/calendar/view";
import type { CompanyFeatureFlags } from "@/lib/company-features";
import { invalidateConstructionDashboard } from "@/lib/construction/dashboard-cache";
import { DEFAULT_LEAVE_DAYS, dueState, fullName, splitName, type ContractType, type DueState } from "@/lib/hr/constants";
import { leaveDays, type ScheduleDay } from "@/lib/hr/time";
import type { EmergencyContact, EmployeeAbsence, EmployeeAddress, EmployeeAdmin, EmployeeFile, EmployeeLanguage, EmployeeListItem, EmployeeView, LeaveBalance, LinkedAccount } from "@/lib/hr/types";
import { createI18nKey, translate } from "@/lib/i18n/messages";
import { notifyUsers } from "@/lib/notifications/notify";
import { managerIdsFor } from "@/lib/notifications/recipients";
import { invalidatePlanningCache } from "@/lib/planning/cache";
import { dateToDay, dayToDate } from "@/lib/planning/constants";
import type { CreateEmployeeInput, EmployeeAbsenceInput, EmployeeAdminInput, LeaveRightInput, UpdateEmployeeInput, UpdateOwnFileInput } from "@/validators/hr.schema";

type ObjectIdT = mongoose.Types.ObjectId;
type Failure = { success: false; status: number; message: string; field?: string; code?: string };
export type HrResult<T> = { success: true; data: T } | Failure;
export type HrActor = { companyId: ObjectIdT; userId: string; ipAddress?: string | null };

export const hrFail = (status: number, key: string, field?: string): Failure => ({ success: false, status, message: createI18nKey(`hr.errors.${key}`), ...(field ? { field } : {}) });
export const isId = (value: unknown): value is string => typeof value === "string" && /^[a-f0-9]{24}$/i.test(value);
export const toId = (value: string) => new mongoose.Types.ObjectId(value);
export const dayOrNull = (value: Date | null | undefined): string | null => (value ? dateToDay(value) : null);
export const dateOrNull = (value: string | null | undefined): Date | null => (value ? dayToDate(value) : null);
const LIST_LIMIT = 2000;

type EmployeeRow = {
  _id: ObjectIdT;
  companyId: ObjectIdT;
  userId?: ObjectIdT | null;
  employeeNumber: string;
  firstName: string;
  lastName?: string;
  email?: string | null;
  phone?: string | null;
  address?: Partial<EmployeeAddress> | null;
  birthDate?: Date | null;
  nationality?: string | null;
  nationalId?: string | null;
  jobTitle?: string | null;
  departmentKey?: string | null;
  managerId?: ObjectIdT | null;
  contractType: ContractType;
  startDate?: Date | null;
  trialEndDate?: Date | null;
  contractEndDate?: Date | null;
  weeklyHours?: number | null;
  notes?: string | null;
  languages?: EmployeeLanguage[];
  emergencyContacts?: EmergencyContact[];
  leftAt?: Date | null;
  admin?: (Omit<Partial<EmployeeAdmin>, "ademUntil" | "permitExpiresOn"> & { ademUntil?: Date | null; permitExpiresOn?: Date | null }) | null;
  schedule?: ScheduleDay[] | null;
  hourlyCostRate?: number | null;
  leaveRights?: Array<{ year: number; days: number; carryOver?: number }>;
};
type UserRow = { _id: ObjectIdT; name?: string; email?: string | null; role: string; phone?: string | null; jobTitle?: string | null; departmentKey?: string | null; birthDate?: Date | null; account_status?: string; accessRevokedAt?: Date | null; invitationStatus?: string; hourlyCostRate?: number | null };

/** One audit entry per change of a file: the fields only, no personal value. */
export async function auditEmployee(actor: HrActor, employeeId: string, action: Parameters<typeof recordAuditLog>[0]["action"], what: Record<string, unknown>): Promise<void> {
  await recordAuditLog({ entityType: "employee", entityId: employeeId, companyId: String(actor.companyId), action, performedBy: actor.userId, newValue: what, ipAddress: actor.ipAddress ?? null });
}

export async function employeeExists(companyId: ObjectIdT, id: string): Promise<EmployeeRow | null> {
  return isId(id) ? Employee.findOne({ _id: toId(id), companyId }).lean<EmployeeRow | null>() : null;
}

/** Who follows the HR files (hr:manage), or their confidential part. Entitlements are read fresh, never the raw flags. */
export const hrManagerIds = (companyId: ObjectIdT, confidential = false) => managerIdsFor(companyId, confidential ? "hrConfidential" : "hr");

// ── reading ──────────────────────────────────────────────────────────────────

function addressView(value: EmployeeRow["address"]): EmployeeAddress {
  return { street: value?.street ?? null, postalCode: value?.postalCode ?? null, city: value?.city ?? null, country: value?.country ?? null };
}

export function employeeView(row: EmployeeRow, extra: { account: LinkedAccount | null; manager: EmployeeView["manager"]; confidential: boolean; notes: boolean }): EmployeeView {
  return {
    _id: String(row._id),
    employeeNumber: row.employeeNumber,
    firstName: row.firstName,
    lastName: row.lastName ?? "",
    name: fullName(row),
    email: row.email ?? null,
    phone: row.phone ?? null,
    address: addressView(row.address),
    birthDate: dayOrNull(row.birthDate),
    nationality: row.nationality ?? null,
    ...(extra.confidential ? { nationalId: row.nationalId ?? null } : {}),
    jobTitle: row.jobTitle ?? null,
    departmentKey: row.departmentKey ?? null,
    manager: extra.manager,
    contractType: row.contractType,
    startDate: dayOrNull(row.startDate),
    trialEndDate: dayOrNull(row.trialEndDate),
    contractEndDate: dayOrNull(row.contractEndDate),
    weeklyHours: row.weeklyHours ?? null,
    ...(extra.notes ? { notes: row.notes ?? null } : {}),
    languages: (row.languages ?? []).map((item) => ({ code: item.code, level: item.level })),
    emergencyContacts: (row.emergencyContacts ?? []).map((item) => ({ name: item.name, relation: item.relation ?? null, phone: item.phone, secondPhone: item.secondPhone ?? null })),
    leftAt: dayOrNull(row.leftAt),
    account: extra.account,
  };
}

const accountView = (user: UserRow | null): LinkedAccount | null =>
  user ? { _id: String(user._id), name: user.name ?? "", email: user.email ?? null, role: user.role, active: user.account_status !== "suspended" && !user.accessRevokedAt && user.invitationStatus !== "revoked" } : null;

export async function listEmployees(params: { companyId: ObjectIdT; includeLeft?: boolean }): Promise<EmployeeListItem[]> {
  await ConnectDb();
  const { companyId } = params;
  const today = businessToday();
  const rows = await Employee.find({ companyId, ...(params.includeLeft ? {} : { leftAt: hereOn(today) }) })
    .select("_id userId employeeNumber firstName lastName jobTitle departmentKey phone email contractType startDate leftAt")
    .sort({ lastName: 1, firstName: 1, _id: 1 })
    .limit(LIST_LIMIT)
    .lean<EmployeeRow[]>();
  const [credentials, away] = await Promise.all([
    EmployeeCredential.find({ companyId, status: "completed", expiresOn: { $ne: null } }).select("employeeId expiresOn leadDays").limit(20_000).lean<Array<{ employeeId: ObjectIdT; expiresOn: Date; leadDays: number }>>(),
    absentToday(companyId, rows, today),
  ]);
  const worst = new Map<string, DueState>();
  for (const row of credentials) {
    const state = dueState(dateToDay(row.expiresOn), row.leadDays, today);
    const key = String(row.employeeId);
    if (state === "overdue" || (state === "due" && worst.get(key) !== "overdue")) worst.set(key, state);
  }
  return rows.map((row) => ({
    _id: String(row._id),
    employeeNumber: row.employeeNumber,
    name: fullName(row),
    jobTitle: row.jobTitle ?? null,
    departmentKey: row.departmentKey ?? null,
    phone: row.phone ?? null,
    email: row.email ?? null,
    contractType: row.contractType,
    startDate: dayOrNull(row.startDate),
    leftAt: dayOrNull(row.leftAt),
    hasAccount: Boolean(row.userId),
    onLeave: away.has(String(row._id)),
    credentials: worst.get(String(row._id)) ?? "ok",
  }));
}

/** Approved absences covering `today`, by employee (through the account, or recorded in the file). */
export async function absentToday(companyId: ObjectIdT, employees: Array<{ _id: ObjectIdT; userId?: ObjectIdT | null }>, today: string): Promise<Map<string, { type: string; endDate: string }>> {
  const day = dayToDate(today);
  const rows = await AbsenceRequest.find({ companyId, status: "approved", startDate: { $lte: day }, endDate: { $gte: day } }).select("userId employeeId type endDate").limit(LIST_LIMIT).lean<Array<{ userId?: ObjectIdT | null; employeeId?: ObjectIdT | null; type: string; endDate: Date }>>();
  const byUser = new Map(employees.filter((row) => row.userId).map((row) => [String(row.userId), String(row._id)]));
  const known = new Set(employees.map((row) => String(row._id)));
  const out = new Map<string, { type: string; endDate: string }>();
  for (const row of rows) {
    const employeeId = row.userId ? byUser.get(String(row.userId)) : row.employeeId ? String(row.employeeId) : undefined;
    if (employeeId && known.has(employeeId)) out.set(employeeId, { type: row.type, endDate: dateToDay(row.endDate) });
  }
  return out;
}

/** The absences of an employee (those of the linked account, and those recorded in the file) and this year's leave. */
async function absencesOf(companyId: ObjectIdT, row: EmployeeRow, company: CompanyTime): Promise<{ absences: EmployeeAbsence[]; leave: LeaveBalance }> {
  const year = Number(businessToday().slice(0, 4));
  const [first, last] = [`${year}-01-01`, `${year}-12-31`];
  const rows = await AbsenceRequest.find({ companyId, status: { $in: ["pending", "approved"] }, $or: [{ employeeId: row._id }, ...(row.userId ? [{ userId: row.userId }] : [])], endDate: { $gte: dayToDate(first) } })
    .select("_id type status startDate endDate halfDayStart halfDayEnd")
    .sort({ startDate: -1 })
    .limit(200)
    .lean<Array<{ _id: ObjectIdT; type: string; status: string; startDate: Date; endDate: Date; halfDayStart?: boolean; halfDayEnd?: boolean }>>();
  const spans = rows.map((item) => ({ ...item, startDate: dateToDay(item.startDate), endDate: dateToDay(item.endDate) }));
  const calendar = calendarOf(row, company);
  // Only the days inside the year count (a holiday over New Year is cut at 1 January / 31 December).
  const used = (status: string) => spans.filter((item) => item.type === "holiday" && item.status === status).reduce((sum, item) => sum + leaveDays(item, calendar, { from: first, to: last }), 0);
  const right = row.leaveRights?.find((item) => item.year === year);
  const days = right?.days ?? DEFAULT_LEAVE_DAYS;
  const carryOver = right?.carryOver ?? 0;
  const taken = used("approved");
  return {
    absences: spans.map((item) => ({ _id: String(item._id), type: item.type, status: item.status, startDate: item.startDate, endDate: item.endDate, workingDays: leaveDays(item, calendar) })),
    leave: { year, days, carryOver, taken, pending: used("pending"), left: days + carryOver - taken, isDefault: !right },
  };
}

function adminView(row: EmployeeRow["admin"]): EmployeeAdmin {
  return {
    taxClass: row?.taxClass ?? null,
    taxCardNumber: row?.taxCardNumber ?? null,
    taxRate: row?.taxRate ?? null,
    maritalStatus: row?.maritalStatus ?? null,
    dependentChildren: row?.dependentChildren ?? null,
    iban: row?.iban ?? null,
    ademRegistered: Boolean(row?.ademRegistered),
    ademMeasure: row?.ademMeasure ?? null,
    ademReference: row?.ademReference ?? null,
    ademUntil: dayOrNull(row?.ademUntil),
    permitType: row?.permitType ?? null,
    permitNumber: row?.permitNumber ?? null,
    permitExpiresOn: dayOrNull(row?.permitExpiresOn),
  };
}

async function workOf(companyId: ObjectIdT, userId: ObjectIdT | null | undefined): Promise<Pick<EmployeeFile, "equipment" | "assignments">> {
  if (!userId) return { equipment: [], assignments: [] };
  const [equipment, assignments] = await Promise.all([
    WorkshopResource.find({ companyId, archivedAt: null, $or: [{ assignedUserIds: userId }, { "currentAssignment.target": "user", "currentAssignment.userId": userId }] })
      .select("_id name reference kind")
      .sort({ name: 1 })
      .limit(50)
      .lean<Array<{ _id: ObjectIdT; name: string; reference?: string | null; kind: string }>>(),
    ProjectAssignment.find({ companyId, userId, deletedAt: null, endDate: { $gte: dayToDate(businessToday()) } })
      .select("_id projectId startDate endDate")
      .sort({ startDate: 1 })
      .limit(20)
      .lean<Array<{ _id: ObjectIdT; projectId: ObjectIdT; startDate: Date; endDate: Date }>>(),
  ]);
  const projects = assignments.length
    ? await Project.find({ companyId, deletedAt: null, _id: { $in: assignments.map((row) => row.projectId) } }).select("_id number name").lean<Array<{ _id: ObjectIdT; number: string; name: string }>>()
    : [];
  const labels = new Map(projects.map((row) => [String(row._id), [row.number, row.name].filter(Boolean).join(" · ")]));
  return {
    equipment: equipment.map((row) => ({ _id: String(row._id), name: row.name, reference: row.reference ?? null, kind: row.kind })),
    assignments: assignments
      .filter((row) => labels.has(String(row.projectId)))
      .map((row) => ({ _id: String(row._id), projectId: String(row.projectId), label: labels.get(String(row.projectId)) as string, startDate: dateToDay(row.startDate), endDate: dateToDay(row.endDate) })),
  };
}

async function buildFile(row: EmployeeRow, access: { confidential: boolean; self: boolean; expenses: boolean }): Promise<EmployeeFile> {
  const { companyId } = row;
  const id = String(row._id);
  const company = await companyTime(companyId);
  const [user, manager, credentials, visits, accidents, pay, claims, documents, absences, work, departure] = await Promise.all([
   
    row.userId ? User.findOne({ _id: row.userId, companyId }).select("_id name email role account_status accessRevokedAt invitationStatus hourlyCostRate").lean<UserRow | null>() : null,
    row.managerId ? Employee.findOne({ _id: row.managerId, companyId }).select("_id firstName lastName").lean<EmployeeRow | null>() : null,
    listCredentials(companyId, id, !access.self),
    access.confidential ? listVisits(companyId, id, !access.self) : null,
    access.confidential ? listAccidents(companyId, id, !access.self) : null,
    access.confidential ? listPay(companyId, id, !access.self) : null,
    access.expenses ? listClaims(companyId, id) : null,
    listHrDocuments({ companyId, employeeId: id, confidential: access.confidential, self: access.self }),
    absencesOf(companyId, row, company),
    workOf(companyId, row.userId),
    access.self ? null : departureView(row),
  ]);
  return {
    employee: employeeView(row, { account: accountView(user), manager: manager ? { _id: String(manager._id), name: fullName(manager) } : null, confidential: access.confidential, notes: !access.self }),
    credentials,
    visits,
    accidents,
    pay,
    admin: access.confidential ? adminView(row.admin) : null,
    // What an hour costs the company is for HR only, never on the employee's own page.
    ...(access.confidential && !access.self ? { hourlyCostRate: (user ? user.hourlyCostRate : row.hourlyCostRate) ?? null } : {}),
    schedule: scheduleOf(row.schedule, company.schedule),
    claims,
    documents,
    ...absences,
    ...work,
    ...(access.self ? {} : { departure }),
  };
}

export async function getEmployeeFile(params: { companyId: ObjectIdT; id: string; confidential: boolean; expenses: boolean }): Promise<HrResult<EmployeeFile>> {
  await ConnectDb();
  const row = await employeeExists(params.companyId, params.id);
  return row ? { success: true, data: await buildFile(row, { confidential: params.confidential, self: false, expenses: params.expenses }) } : hrFail(404, "notFound");
}

/** Members of the company who have no employee file yet (to link one, or to create the files). */
export async function membersWithoutFile(companyId: ObjectIdT): Promise<UserRow[]> {
  await ConnectDb();
  const linked = await Employee.distinct("userId", { companyId, userId: { $ne: null } });
  return User.find({ ...plannableUserFilter(companyId), _id: { $nin: linked } })
    .select("_id name email role phone jobTitle departmentKey birthDate")
    .sort({ name: 1, _id: 1 })
    .limit(1000)
    .lean<UserRow[]>();
}

// ── writing ──────────────────────────────────────────────────────────────────

const isDuplicate = (error: unknown) => (error as { code?: number } | null)?.code === 11000;

/** The next free « E-001 » number of the company. */
async function nextNumber(companyId: ObjectIdT): Promise<string> {
  const rows = await Employee.find({ companyId, employeeNumber: /^E-\d+$/ }).select("employeeNumber").lean<Array<{ employeeNumber: string }>>();
  const last = rows.reduce((max, row) => Math.max(max, Number(row.employeeNumber.slice(2))), 0);
  return `E-${String(last + 1).padStart(3, "0")}`;
}

/** Stores a file; without a number the next one is taken (tried again when two files are created at the same time). */
async function insertEmployee(doc: Record<string, unknown> & { companyId: ObjectIdT; employeeNumber?: string | null }): Promise<HrResult<{ _id: string }>> {
  for (let attempt = 0; attempt < 5; attempt += 1) {
    try {
      const created = await Employee.create({ ...doc, employeeNumber: doc.employeeNumber ?? (await nextNumber(doc.companyId)) });
      return { success: true, data: { _id: String(created._id) } };
    } catch (error) {
      if (!isDuplicate(error)) throw error;
      if ((error as { keyPattern?: Record<string, unknown> }).keyPattern?.userId) return hrFail(409, "accountTaken", "userId");
      if (doc.employeeNumber) return hrFail(409, "numberTaken", "employeeNumber");
    }
  }
  return hrFail(409, "numberTaken", "employeeNumber");
}

async function checkReferences(companyId: ObjectIdT, input: { userId?: string | null; managerId?: string | null }, selfId: string | null): Promise<Failure | null> {
  if (input.userId && !(await User.exists({ ...plannableUserFilter(companyId), _id: toId(input.userId) }))) return hrFail(400, "accountUnknown", "userId");
  if (input.managerId && (input.managerId === selfId || !(await Employee.exists({ _id: toId(input.managerId), companyId })))) return hrFail(400, "managerUnknown", "managerId");
  return null;
}

/**
 * What a link changes elsewhere: the job title and the department shown in the planning follow the file, and the
 * absences and project hours recorded before the link join the account, with the cost of an hour when the account has
 * none. The birth date is NOT copied: the agenda would show it.
 */
async function syncAccount(actor: HrActor, employeeId: string, userId: ObjectIdT, change: { jobTitle?: string | null; departmentKey?: string | null; linked: boolean }): Promise<void> {
  const set: Record<string, unknown> = {};
  if (change.jobTitle !== undefined) set.jobTitle = change.jobTitle;
  if (change.departmentKey !== undefined) set.departmentKey = change.departmentKey;
  if (Object.keys(set).length > 0) await User.updateOne({ _id: userId, companyId: actor.companyId }, { $set: set });
  if (change.linked) {
    const recorded = { companyId: actor.companyId, employeeId: toId(employeeId), userId: null };
    await AbsenceRequest.updateMany(recorded, { $set: { userId } });
    await TimeEntry.updateMany(recorded, { $set: { userId } });
    const file = await Employee.findOne({ _id: toId(employeeId), companyId: actor.companyId }).select("hourlyCostRate").lean<{ hourlyCostRate?: number | null } | null>();
    if (typeof file?.hourlyCostRate === "number") await User.updateOne({ _id: userId, companyId: actor.companyId, hourlyCostRate: null }, { $set: { hourlyCostRate: file.hourlyCostRate } });
  }
  if (change.linked || Object.keys(set).length > 0) await invalidatePlanningCache(actor.companyId);
}

/** Unlinked (or linked to another account): what was recorded in the file (absences, clock-ins) leaves the former account. */
async function releaseAccount(actor: HrActor, employeeId: string, userId: ObjectIdT): Promise<void> {
  const recorded = { companyId: actor.companyId, employeeId: toId(employeeId), userId };
  await AbsenceRequest.updateMany(recorded, { $set: { userId: null } });
  await TimeEntry.updateMany(recorded, { $set: { userId: null } });
  await invalidatePlanningCache(actor.companyId);
}

const DATE_FIELDS = ["birthDate", "startDate", "trialEndDate", "contractEndDate"] as const;
const ID_FIELDS = ["userId", "managerId"] as const;

function toDocument(input: UpdateEmployeeInput): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(input)) {
    if (value === undefined) continue;
    if ((DATE_FIELDS as readonly string[]).includes(key)) out[key] = dateOrNull(value as string | null);
    else if ((ID_FIELDS as readonly string[]).includes(key)) out[key] = value ? toId(value as string) : null;
    else out[key] = value;
  }
  return out;
}

export async function createEmployee(actor: HrActor, input: CreateEmployeeInput, access: { confidential: boolean }): Promise<HrResult<{ _id: string }>> {
  await ConnectDb();
  if (input.nationalId && !access.confidential) return hrFail(403, "confidentialOnly", "nationalId");
  const invalid = await checkReferences(actor.companyId, input, null);
  if (invalid) return invalid;
  const created = await insertEmployee({ ...toDocument(input), employeeNumber: input.employeeNumber ?? null, companyId: actor.companyId, createdBy: toId(actor.userId), updatedBy: toId(actor.userId) });
  if (!created.success) return created;
  await auditEmployee(actor, created.data._id, "created", { fields: Object.keys(input), linkedAccount: Boolean(input.userId) });
  // Values left empty in the form must not clear what the planning already shows for this member.
  if (input.userId) await syncAccount(actor, created.data._id, toId(input.userId), { jobTitle: input.jobTitle ?? undefined, departmentKey: input.departmentKey ?? undefined, linked: true });
  return created;
}

export async function updateEmployee(actor: HrActor, id: string, input: UpdateEmployeeInput, access: { confidential: boolean }): Promise<HrResult<{ _id: string }>> {
  await ConnectDb();
  const current = await employeeExists(actor.companyId, id);
  if (!current) return hrFail(404, "notFound");
  if (input.nationalId !== undefined && !access.confidential) return hrFail(403, "confidentialOnly", "nationalId");
  const currentUserId = current.userId ? String(current.userId) : null;
  const newUserId = input.userId === undefined ? currentUserId : input.userId;
  const invalid = await checkReferences(actor.companyId, { userId: newUserId !== currentUserId ? newUserId : null, managerId: input.managerId }, id);
  if (invalid) return invalid;

  const set = toDocument(input);
  // An empty number keeps the current one; a new date is reminded again.
  if (!input.employeeNumber) delete set.employeeNumber;
  if (input.trialEndDate !== undefined && input.trialEndDate !== dayOrNull(current.trialEndDate)) set.trialNotifiedAt = null;
  if (input.contractEndDate !== undefined && input.contractEndDate !== dayOrNull(current.contractEndDate)) set.contractNotifiedAt = null;
  try {
    await Employee.updateOne({ _id: current._id, companyId: actor.companyId }, { $set: { ...set, updatedBy: toId(actor.userId) } });
  } catch (error) {
    if (!isDuplicate(error)) throw error;
    return (error as { keyPattern?: Record<string, unknown> }).keyPattern?.userId ? hrFail(409, "accountTaken", "userId") : hrFail(409, "numberTaken", "employeeNumber");
  }
  const linked = newUserId !== currentUserId;
  const action = linked ? (newUserId ? "linked" : "unlinked") : "updated";
  await auditEmployee(actor, id, action, { fields: Object.keys(input) });
  if (linked && current.userId) await releaseAccount(actor, id, current.userId);
  if (newUserId) {
    const changed = <K extends "jobTitle" | "departmentKey">(key: K) => (input[key] !== undefined && (input[key] ?? null) !== (current[key] ?? null) ? (input[key] ?? null) : linked ? (current[key] ?? undefined) : undefined);
    await syncAccount(actor, id, toId(newUserId), { jobTitle: changed("jobTitle"), departmentKey: changed("departmentKey"), linked });
  }
  return { success: true, data: { _id: id } };
}

/** Tax, ADEM and work permit. The dates are reminded again when they change. */
export async function updateEmployeeAdmin(actor: HrActor, id: string, input: EmployeeAdminInput): Promise<HrResult<{ _id: string }>> {
  await ConnectDb();
  const current = await employeeExists(actor.companyId, id);
  if (!current) return hrFail(404, "notFound");
  const set: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(input)) if (value !== undefined) set[`admin.${key}`] = key === "ademUntil" || key === "permitExpiresOn" ? dateOrNull(value as string | null) : value;
  if (input.permitExpiresOn !== undefined && input.permitExpiresOn !== dayOrNull(current.admin?.permitExpiresOn)) set.permitNotifiedAt = null;
  if (input.ademUntil !== undefined && input.ademUntil !== dayOrNull(current.admin?.ademUntil)) set.ademNotifiedAt = null;
  await Employee.updateOne({ _id: current._id, companyId: actor.companyId }, { $set: { ...set, updatedBy: toId(actor.userId) } });
  await auditEmployee(actor, id, "updated", { record: "admin", fields: Object.keys(input) });
  return { success: true, data: { _id: id } };
}

/** The person's own weekly hours; null = the company's working time. */
export async function updateSchedule(actor: HrActor, id: string, schedule: ScheduleDay[] | null): Promise<HrResult<{ _id: string }>> {
  await ConnectDb();
  if (!(await employeeExists(actor.companyId, id))) return hrFail(404, "notFound");
  await Employee.updateOne({ _id: toId(id), companyId: actor.companyId }, { $set: { schedule: schedule?.length ? [...schedule].sort((a, b) => a.day - b.day) : null, updatedBy: toId(actor.userId) } });
  await auditEmployee(actor, id, "updated", { record: "schedule", custom: Boolean(schedule?.length) });
  return { success: true, data: { _id: id } };
}

/** What an hour of work costs on the projects: kept on the account when there is one, else in the file. */
export async function updateCostRate(actor: HrActor, id: string, hourlyCostRate: number | null): Promise<HrResult<{ _id: string }>> {
  await ConnectDb();
  const current = await employeeExists(actor.companyId, id);
  if (!current) return hrFail(404, "notFound");
  if (current.userId) {
    const saved = await setUserHourlyCostRate({ companyId: actor.companyId, actorId: actor.userId, userId: String(current.userId), hourlyCostRate, ipAddress: actor.ipAddress });
    return saved.success ? { success: true, data: { _id: id } } : saved;
  }
  await Employee.updateOne({ _id: current._id, companyId: actor.companyId }, { $set: { hourlyCostRate, updatedBy: toId(actor.userId) } }, { runValidators: true });
  // Like the rate of an account: hours that never had a rate take it, the others keep theirs.
  if (hourlyCostRate !== null) await TimeEntry.updateMany({ companyId: actor.companyId, employeeId: current._id, userId: null, deletedAt: null, costRateSnapshot: null }, { $set: { costRateSnapshot: hourlyCostRate } });
  await invalidateConstructionDashboard(actor.companyId);
  await auditEmployee(actor, id, "updated", { record: "costRate" });
  return { success: true, data: { _id: id } };
}

export async function updateLeaveRight(actor: HrActor, id: string, input: LeaveRightInput): Promise<HrResult<{ _id: string }>> {
  await ConnectDb();
  const current = await employeeExists(actor.companyId, id);
  if (!current) return hrFail(404, "notFound");
  const leaveRights = [...(current.leaveRights ?? []).filter((row) => row.year !== input.year), input].sort((a, b) => a.year - b.year);
  await Employee.updateOne({ _id: current._id, companyId: actor.companyId }, { $set: { leaveRights, updatedBy: toId(actor.userId) } });
  await auditEmployee(actor, id, "updated", { record: "leaveRight", ...input });
  return { success: true, data: { _id: id } };
}

/** One file per member who has none, filled in from the account. */
export async function createFilesForMembers(actor: HrActor): Promise<{ created: number }> {
  const members = await membersWithoutFile(actor.companyId);
  let created = 0;
  for (const member of members) {
    const result = await insertEmployee({
      ...splitName(member.name?.trim() || member.email || "?"),
      companyId: actor.companyId,
      userId: member._id,
      email: member.email ?? null,
      phone: member.phone ?? null,
      jobTitle: member.jobTitle ?? null,
      departmentKey: member.departmentKey ?? null,
      birthDate: member.birthDate ?? null,
      createdBy: toId(actor.userId),
      updatedBy: toId(actor.userId),
    });
    if (!result.success) continue;
    created += 1;
    await auditEmployee(actor, result.data._id, "created", { fromAccount: true });
  }
  return { created };
}

/**
 * An absence recorded by HR, approved at once. With a linked account it is a normal absence (planning, conflicts and
 * notifications included); without one it stays in the file and joins the account when one is linked.
 */
export async function recordEmployeeAbsence(actor: HrActor, id: string, input: EmployeeAbsenceInput, featureFlags?: CompanyFeatureFlags): Promise<HrResult<{ _id: string }>> {
  await ConnectDb();
  const row = await employeeExists(actor.companyId, id);
  if (!row) return hrFail(404, "notFound");
  if (row.userId) {
    const userId = String(row.userId);
    if (userId === actor.userId) return hrFail(400, "ownAbsence");
    const by = { userId: actor.userId, canManage: true, canSeeTeam: true };
    const created = await createAbsence({ companyId: actor.companyId, actor: by, input: { ...input, userId, status: "approved" }, featureFlags, ipAddress: actor.ipAddress });
    if (!created.success) return created;
    if (created.data.item.status === "pending") {
      const reviewed = await reviewAbsence({ companyId: actor.companyId, actor: by, id: created.data.item._id, decision: "approved", featureFlags, ipAddress: actor.ipAddress });
      if (!reviewed.success) return reviewed;
    }
    return { success: true, data: { _id: created.data.item._id } };
  }
  const startDate = dayToDate(input.startDate);
  const endDate = dayToDate(input.endDate);
  if (await AbsenceRequest.exists({ companyId: actor.companyId, employeeId: row._id, status: { $in: ["pending", "approved"] }, startDate: { $lte: endDate }, endDate: { $gte: startDate } })) {
    return { success: false, status: 409, message: createI18nKey("absences.errors.overlap") };
  }
  const by = toId(actor.userId);
  const created = await AbsenceRequest.create({ companyId: actor.companyId, userId: null, employeeId: row._id, type: input.type, startDate, endDate, status: "approved", reviewedBy: by, reviewedAt: new Date(), createdBy: by });
  await auditEmployee(actor, id, "approved", { absenceId: String(created._id), startDate: input.startDate, endDate: input.endDate });
  return { success: true, data: { _id: String(created._id) } };
}

/** Removes an absence recorded in the file (an absence of an account is cancelled in Team → Absences). */
export async function cancelEmployeeAbsence(actor: HrActor, id: string, absenceId: string): Promise<HrResult<{ cancelled: true }>> {
  await ConnectDb();
  if (!isId(id) || !isId(absenceId)) return hrFail(404, "recordNotFound");
  const updated = await AbsenceRequest.updateOne({ _id: toId(absenceId), companyId: actor.companyId, employeeId: toId(id), userId: null, status: "approved" }, { $set: { status: "cancelled" } });
  if (updated.modifiedCount !== 1) return hrFail(404, "recordNotFound");
  await auditEmployee(actor, id, "cancelled", { absenceId });
  return { success: true, data: { cancelled: true } };
}

// ── the employee's own file ──────────────────────────────────────────────────

export type OwnEmployee = { _id: string; name: string };

/** The file linked to this account (null: none, or their last day has passed). */
export async function findOwnEmployee(companyId: ObjectIdT, userId: string): Promise<OwnEmployee | null> {
  if (!isId(userId)) return null;
  await ConnectDb();
  const row = await Employee.findOne({ companyId, userId: toId(userId), leftAt: hereOn(businessToday()) }).select("_id firstName lastName").lean<EmployeeRow | null>();
  return row ? { _id: String(row._id), name: fullName(row) } : null;
}

/** For GET /api/me: never throws. */
export async function hasLinkedEmployee(companyId: unknown, userId: string): Promise<boolean> {
  try {
    return isId(String(companyId ?? "")) && Boolean(await findOwnEmployee(toId(String(companyId)), userId));
  } catch (error) {
    console.error("[hr] own file lookup failed", error);
    return false;
  }
}

export async function getOwnFile(companyId: ObjectIdT, employeeId: string, expenses: boolean): Promise<HrResult<EmployeeFile>> {
  const row = await employeeExists(companyId, employeeId);
  return row ? { success: true, data: await buildFile(row, { confidential: true, self: true, expenses }) } : hrFail(404, "noOwnFile");
}

export async function updateOwnFile(actor: HrActor, employee: OwnEmployee, input: UpdateOwnFileInput): Promise<HrResult<{ _id: string }>> {
  const fields = Object.keys(input).filter((key) => input[key as keyof UpdateOwnFileInput] !== undefined);
  if (fields.length === 0) return { success: true, data: { _id: employee._id } };
  await Employee.updateOne({ _id: toId(employee._id), companyId: actor.companyId }, { $set: { ...toDocument(input), updatedBy: toId(actor.userId) } });
  await auditEmployee(actor, employee._id, "updated", { fields, byEmployee: true });
  await notifyHr({ actor, employee, type: "hr_profile_updated", titleKey: "profileTitle", messageKey: "profileMessage" });
  return { success: true, data: { _id: employee._id } };
}

/** Tells the people who follow HR files (or their confidential part) about something the employee did. */
export async function notifyHr(params: { actor: HrActor; employee: OwnEmployee; type: "hr_profile_updated" | "hr_document_submitted" | "hr_accident_reported"; titleKey: string; messageKey: string; confidential?: boolean }): Promise<void> {
  const { actor, employee } = params;
  const link = `/hr/employees/${employee._id}`;
  await notifyUsers({
    companyId: actor.companyId,
    userIds: await hrManagerIds(actor.companyId, params.confidential),
    excludeUserId: actor.userId,
    type: params.type,
    entityType: "employee",
    entityId: employee._id,
    entityName: employee.name,
    metadata: { link },
    link,
    title: (locale) => translate(locale, `hr.notification.${params.titleKey}`, { name: employee.name }),
    message: (locale) => translate(locale, `hr.notification.${params.messageKey}`, { name: employee.name }),
    push: true,
  });
}
