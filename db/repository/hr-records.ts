/**
 * Human resources (29 Dec 2026): qualifications, trainings, driving licences, occupational health appointments and
 * workplace accidents of an employee. Health and accident audit entries carry the record id only. Server-only.
 */
import mongoose, { type Model } from "mongoose";

import ConnectDb from "@/db/connectDb";
import EmployeeCredential from "@/db/models/EmployeeCredential";
import EmployeeDocument from "@/db/models/EmployeeDocument";
import EmployeeHealthVisit from "@/db/models/EmployeeHealthVisit";
import EmployeePay from "@/db/models/EmployeePay";
import Project from "@/db/models/Project";
import WorkplaceAccident from "@/db/models/WorkplaceAccident";
import { auditEmployee, dateOrNull, dayOrNull, employeeExists, hrFail, isId, notifyHr, recordEmployeeAbsence, toId, type HrActor, type HrResult, type OwnEmployee } from "@/db/repository/hr-employee";
import { findVisibleProject } from "@/db/repository/project";
import type { CompanyFeatureFlags } from "@/lib/company-features";
import { RECORDS_MAX, type HrRelatedType } from "@/lib/hr/constants";
import type { AccidentView, CredentialView, PayView, VisitView } from "@/lib/hr/types";
import type { AccidentInput, CredentialInput, OwnAccidentInput, PayInput, VisitInput } from "@/validators/hr.schema";

type ObjectIdT = mongoose.Types.ObjectId;
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Row = Record<string, any> & { _id: ObjectIdT; employeeId: ObjectIdT };
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type AnyModel = Model<any>;

/** `notes`: HR notes, left out of what the employee sees. */
const notesOf = (row: Row, notes: boolean) => (notes ? { notes: (row.notes as string | null) ?? null } : {});

export function credentialView(row: Row, notes: boolean): CredentialView {
  return {
    _id: String(row._id),
    employeeId: String(row.employeeId),
    kind: row.kind,
    title: row.title,
    issuer: row.issuer ?? null,
    reference: row.reference ?? null,
    categories: row.categories ?? [],
    status: row.status ?? "completed",
    obtainedOn: dayOrNull(row.obtainedOn),
    expiresOn: dayOrNull(row.expiresOn),
    leadDays: row.leadDays,
    ...notesOf(row, notes),
  };
}

export function visitView(row: Row, notes: boolean): VisitView {
  return {
    _id: String(row._id),
    employeeId: String(row.employeeId),
    kind: row.kind,
    status: row.status,
    visitDate: dayOrNull(row.visitDate) as string,
    visitTime: row.visitTime ?? null,
    provider: row.provider ?? null,
    location: row.location ?? null,
    outcome: row.outcome ?? null,
    restrictions: row.restrictions ?? null,
    nextDueDate: dayOrNull(row.nextDueDate),
    ...notesOf(row, notes),
  };
}

export function accidentView(row: Row, projects: Map<string, string>, notes: boolean): AccidentView {
  const projectId = row.projectId ? String(row.projectId) : null;
  return {
    _id: String(row._id),
    employeeId: String(row.employeeId),
    status: row.status,
    severity: row.severity,
    occurredOn: dayOrNull(row.occurredOn) as string,
    occurredTime: row.occurredTime ?? null,
    place: row.place ?? null,
    project: projectId && projects.has(projectId) ? { _id: projectId, label: projects.get(projectId) as string } : null,
    description: row.description,
    injury: row.injury ?? null,
    witnesses: row.witnesses ?? null,
    stoppageFrom: dayOrNull(row.stoppageFrom),
    stoppageTo: dayOrNull(row.stoppageTo),
    absenceId: row.absenceId ? String(row.absenceId) : null,
    declaredOn: dayOrNull(row.declaredOn),
    declarationReference: row.declarationReference ?? null,
    selfReported: Boolean(row.selfReported),
    ...notesOf(row, notes),
  };
}

const rowsOf = (model: AnyModel, companyId: ObjectIdT, employeeId: string, sort: Record<string, 1 | -1>) => model.find({ companyId, employeeId: toId(employeeId) }).sort(sort).limit(RECORDS_MAX).lean<Row[]>();

export async function listCredentials(companyId: ObjectIdT, employeeId: string, notes: boolean): Promise<CredentialView[]> {
  return (await rowsOf(EmployeeCredential, companyId, employeeId, { kind: 1, expiresOn: 1, _id: 1 })).map((row) => credentialView(row, notes));
}

export async function listVisits(companyId: ObjectIdT, employeeId: string, notes: boolean): Promise<VisitView[]> {
  return (await rowsOf(EmployeeHealthVisit, companyId, employeeId, { visitDate: -1, _id: -1 })).map((row) => visitView(row, notes));
}

export async function listAccidents(companyId: ObjectIdT, employeeId: string, notes: boolean): Promise<AccidentView[]> {
  const rows = await rowsOf(WorkplaceAccident, companyId, employeeId, { occurredOn: -1, _id: -1 });
  const ids = rows.filter((row) => row.projectId).map((row) => row.projectId as ObjectIdT);
  const projects = ids.length ? await Project.find({ companyId, _id: { $in: ids } }).select("_id number name").lean<Array<{ _id: ObjectIdT; number: string; name: string }>>() : [];
  const labels = new Map(projects.map((row) => [String(row._id), [row.number, row.name].filter(Boolean).join(" · ")]));
  return rows.map((row) => accidentView(row, labels, notes));
}

/** The latest first: the salaries, read top down, are the salary history. */
export async function listPay(companyId: ObjectIdT, employeeId: string, notes: boolean): Promise<PayView[]> {
  return (await rowsOf(EmployeePay, companyId, employeeId, { startsOn: -1, _id: -1 })).map((row) => ({
    _id: String(row._id),
    employeeId: String(row.employeeId),
    kind: row.kind,
    label: row.label ?? null,
    amountCents: row.amountCents,
    period: row.period,
    startsOn: dayOrNull(row.startsOn) as string,
    endsOn: dayOrNull(row.endsOn),
    ...notesOf(row, notes),
  }));
}

// ── shared create / update / delete ──────────────────────────────────────────

type RecordKind = { model: AnyModel; type: HrRelatedType | "pay"; dates: readonly string[]; /** date field → the « reminded » mark it clears when it changes */ marks: Record<string, string> };
const CREDENTIAL: RecordKind = { model: EmployeeCredential, type: "credential", dates: ["obtainedOn", "expiresOn"], marks: { expiresOn: "notifiedAt" } };
const VISIT: RecordKind = { model: EmployeeHealthVisit, type: "visit", dates: ["visitDate", "nextDueDate"], marks: { visitDate: "visitNotifiedAt", nextDueDate: "nextNotifiedAt" } };
const ACCIDENT: RecordKind = { model: WorkplaceAccident, type: "accident", dates: ["occurredOn", "stoppageFrom", "stoppageTo", "declaredOn"], marks: {} };

const PAY: RecordKind = { model: EmployeePay, type: "pay", dates: ["startsOn", "endsOn"], marks: {} };

function toDocument(kind: RecordKind, input: Record<string, unknown>): Record<string, unknown> {
  return Object.fromEntries(Object.entries(input).filter(([, value]) => value !== undefined).map(([key, value]) => [key, kind.dates.includes(key) ? dateOrNull(value as string | null) : key === "projectId" ? (value ? toId(value as string) : null) : value]));
}

async function createRecord(kind: RecordKind, actor: HrActor, employeeId: string, input: Record<string, unknown>): Promise<HrResult<{ _id: string }>> {
  await ConnectDb();
  if (!(await employeeExists(actor.companyId, employeeId))) return hrFail(404, "notFound");
  if ((await kind.model.countDocuments({ companyId: actor.companyId, employeeId: toId(employeeId) })) >= RECORDS_MAX) return hrFail(409, "tooManyRecords");
  const by = toId(actor.userId);
  const created = await kind.model.create({ ...toDocument(kind, input), companyId: actor.companyId, employeeId: toId(employeeId), createdBy: by, updatedBy: by });
  await auditEmployee(actor, employeeId, "created", { record: kind.type, recordId: String(created._id) });
  return { success: true, data: { _id: String(created._id) } };
}

async function updateRecord(kind: RecordKind, actor: HrActor, employeeId: string, recordId: string, input: Record<string, unknown>): Promise<HrResult<{ _id: string }>> {
  await ConnectDb();
  if (!isId(employeeId) || !isId(recordId)) return hrFail(404, "recordNotFound");
  const filter = { _id: toId(recordId), companyId: actor.companyId, employeeId: toId(employeeId) };
  const current = await kind.model.findOne(filter).lean<Row | null>();
  if (!current) return hrFail(404, "recordNotFound");
  const set = toDocument(kind, input);
  for (const [field, mark] of Object.entries(kind.marks)) {
    if (field in set && dayOrNull(set[field] as Date | null) !== dayOrNull(current[field])) set[mark] = null;
  }
  await kind.model.updateOne(filter, { $set: { ...set, updatedBy: toId(actor.userId) } });
  await auditEmployee(actor, employeeId, "updated", { record: kind.type, recordId });
  return { success: true, data: { _id: recordId } };
}

async function deleteRecord(kind: RecordKind, actor: HrActor, employeeId: string, recordId: string): Promise<HrResult<{ deleted: true }>> {
  await ConnectDb();
  if (!isId(employeeId) || !isId(recordId)) return hrFail(404, "recordNotFound");
  const deleted = await kind.model.deleteOne({ _id: toId(recordId), companyId: actor.companyId, employeeId: toId(employeeId) });
  if (deleted.deletedCount !== 1) return hrFail(404, "recordNotFound");
  // Its files stay in the employee's documents, no longer attached to a record (still confidential when they were).
  await EmployeeDocument.updateMany({ companyId: actor.companyId, relatedType: kind.type, relatedId: toId(recordId) }, { $set: { relatedType: null, relatedId: null } });
  await auditEmployee(actor, employeeId, "deleted", { record: kind.type, recordId });
  return { success: true, data: { deleted: true } };
}

/** Only a training can be planned, only a licence has categories; fields that do not apply are emptied. */
const credentialFields = (input: CredentialInput) => ({ ...input, categories: input.kind === "driving_licence" ? (input.categories ?? []) : [], status: input.kind === "training" ? (input.status ?? "completed") : "completed" });
export const createCredential = (actor: HrActor, employeeId: string, input: CredentialInput) => createRecord(CREDENTIAL, actor, employeeId, credentialFields(input));
export const updateCredential = (actor: HrActor, employeeId: string, recordId: string, input: CredentialInput) => updateRecord(CREDENTIAL, actor, employeeId, recordId, credentialFields(input));
export const deleteCredential = (actor: HrActor, employeeId: string, recordId: string) => deleteRecord(CREDENTIAL, actor, employeeId, recordId);

const payFields = ({ amount, ...input }: PayInput) => ({ ...input, amountCents: amount });
export const createPay = (actor: HrActor, employeeId: string, input: PayInput) => createRecord(PAY, actor, employeeId, payFields(input));
export const updatePay = (actor: HrActor, employeeId: string, recordId: string, input: PayInput) => updateRecord(PAY, actor, employeeId, recordId, payFields(input));
export const deletePay = (actor: HrActor, employeeId: string, recordId: string) => deleteRecord(PAY, actor, employeeId, recordId);

/** The result only exists once the appointment took place. */
const visitFields = (input: VisitInput) => (input.status === "done" ? input : { ...input, outcome: null, restrictions: null, nextDueDate: null });
export const createVisit = (actor: HrActor, employeeId: string, input: VisitInput) => createRecord(VISIT, actor, employeeId, visitFields(input));
export const updateVisit = (actor: HrActor, employeeId: string, recordId: string, input: VisitInput) => updateRecord(VISIT, actor, employeeId, recordId, visitFields(input));
export const deleteVisit = (actor: HrActor, employeeId: string, recordId: string) => deleteRecord(VISIT, actor, employeeId, recordId);

async function accidentFields(actor: HrActor, input: AccidentInput): Promise<HrResult<Record<string, unknown>>> {
  if (input.projectId && !(await Project.exists({ _id: toId(input.projectId), companyId: actor.companyId, deletedAt: null }))) return hrFail(400, "projectUnknown", "projectId");
  const { recordAbsence: _recordAbsence, ...fields } = input;
  void _recordAbsence;
  // A declaration date means it was declared; the stoppage only exists for an accident with one.
  const stoppage = input.severity === "work_stoppage" ? {} : { stoppageFrom: null, stoppageTo: null };
  return { success: true, data: { ...fields, ...stoppage, status: input.status === "reported" && input.declaredOn ? "declared" : input.status } };
}

/** Records the work stoppage as an approved absence, once per accident. The accident is kept when it cannot be. */
async function linkStoppage(actor: HrActor, employeeId: string, accidentId: string, input: AccidentInput, flags?: CompanyFeatureFlags): Promise<string | null> {
  if (!input.recordAbsence || input.severity !== "work_stoppage" || !input.stoppageFrom || !input.stoppageTo) return null;
  const filter = { _id: toId(accidentId), companyId: actor.companyId };
  if (!(await WorkplaceAccident.exists({ ...filter, absenceId: null }))) return null;
  const absence = await recordEmployeeAbsence(actor, employeeId, { type: "sickness", startDate: input.stoppageFrom, endDate: input.stoppageTo }, flags);
  if (!absence.success) return absence.message;
  await WorkplaceAccident.updateOne(filter, { $set: { absenceId: toId(absence.data._id) } });
  return null;
}

/** `absenceError`: the accident is saved but the absence could not be recorded (e.g. another one covers these days). */
export type AccidentSaved = { _id: string; absenceError: string | null };
export async function saveAccident(actor: HrActor, employeeId: string, recordId: string | null, input: AccidentInput, flags?: CompanyFeatureFlags): Promise<HrResult<AccidentSaved>> {
  await ConnectDb();
  const fields = await accidentFields(actor, input);
  if (!fields.success) return fields;
  const saved = recordId ? await updateRecord(ACCIDENT, actor, employeeId, recordId, fields.data) : await createRecord(ACCIDENT, actor, employeeId, fields.data);
  if (!saved.success) return saved;
  return { success: true, data: { _id: saved.data._id, absenceError: await linkStoppage(actor, employeeId, saved.data._id, input, flags) } };
}
export const deleteAccident = (actor: HrActor, employeeId: string, recordId: string) => deleteRecord(ACCIDENT, actor, employeeId, recordId);

/** An accident told by the employee: HR is told at once and completes it. */
/** `actor.role`: an employee only names a project they can see. */
export async function reportOwnAccident(actor: HrActor & { role: string }, employee: OwnEmployee, input: OwnAccidentInput): Promise<HrResult<{ _id: string }>> {
  if (input.projectId && !(await findVisibleProject({ companyId: actor.companyId, access: { userId: actor.userId, role: actor.role, canManage: false }, id: input.projectId }))) return hrFail(400, "projectUnknown", "projectId");
  const created = await createRecord(ACCIDENT, actor, employee._id, { ...input, status: "reported", severity: "first_aid", selfReported: true });
  if (created.success) await notifyHr({ actor, employee, type: "hr_accident_reported", titleKey: "accidentTitle", messageKey: "accidentMessage", confidential: true });
  return created;
}

export async function recordBelongsTo(companyId: ObjectIdT, employeeId: string, type: HrRelatedType, recordId: string): Promise<boolean> {
  const { model } = { credential: CREDENTIAL, visit: VISIT, accident: ACCIDENT }[type];
  return isId(recordId) && Boolean(await model.exists({ _id: toId(recordId), companyId, employeeId: toId(employeeId) }));
}
