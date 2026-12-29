/**
 * Human resources (client request 29 Dec 2026) through the real route handlers (session mocked), on companies WITHOUT
 * the Construction module: employee files with and without an account, confidential access, private files, the
 * employee's own page, absences, accidents, reminders and the separation of companies.
 */
import { mkdtemp, rm } from "fs/promises";
import os from "os";
import path from "path";

import { NextRequest } from "next/server";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import AbsenceRequest from "@/db/models/AbsenceRequest";
import AuditLog from "@/db/models/AuditLog";
import Company from "@/db/models/Company";
import Employee from "@/db/models/Employee";
import Notification from "@/db/models/Notification";
import RoleMatrix from "@/db/models/RoleMatrix";
import User from "@/db/models/User";
import WorkshopResource from "@/db/models/WorkshopResource";
import { runHrDeadlinePass } from "@/lib/hr/deadline-pass";
import type { EmployeeFile, HrDashboard } from "@/lib/hr/types";
import { businessToday } from "@/lib/calendar/view";
import { getStorageDriver } from "@/lib/storage/driver";
import { makeUser } from "@/tests/setup/factories";
import { clearDb, startMongo, stopMongo } from "@/tests/setup/mongo";

import { request, seedTenant, type SessionUser, type Tenant } from "../custom-fields/helpers";

const session: { user: SessionUser | null } = { user: null };
vi.mock("@/utils/middlewares/useMe", () => {
  const getMe = async () => (session.user ? { success: true, message: "ok", user: session.user } : { success: false, message: "Unauthorized" });
  return { default: getMe, useMe: getMe };
});

import { GET as absencesRoute } from "@/app/api/absences/route";
import { GET as dashboardRoute } from "@/app/api/hr/dashboard/route";
import { GET as listRoute, POST as createRoute } from "@/app/api/hr/employees/route";
import { POST as departureRoute } from "@/app/api/hr/employees/[id]/departure/route";
import { GET as fileRoute, PATCH as patchRoute } from "@/app/api/hr/employees/[id]/route";
import { DELETE as cancelAbsenceRoute } from "@/app/api/hr/employees/[id]/absences/[absenceId]/route";
import { POST as absenceRoute } from "@/app/api/hr/employees/[id]/absences/route";
import { POST as accidentRoute } from "@/app/api/hr/employees/[id]/accidents/route";
import { DELETE as deleteCredentialRoute, PUT as putCredentialRoute } from "@/app/api/hr/employees/[id]/credentials/[credentialId]/route";
import { POST as credentialRoute } from "@/app/api/hr/employees/[id]/credentials/route";
import { PATCH as patchDocumentRoute } from "@/app/api/hr/employees/[id]/documents/[documentId]/route";
import { GET as downloadRoute } from "@/app/api/hr/employees/[id]/documents/[documentId]/download/route";
import { POST as documentRoute } from "@/app/api/hr/employees/[id]/documents/route";
import { POST as uploadUrlRoute } from "@/app/api/hr/employees/[id]/documents/upload-url/route";
import { POST as visitRoute } from "@/app/api/hr/employees/[id]/visits/route";
import { GET as ownRoute, PATCH as patchOwnRoute } from "@/app/api/hr/me/route";
import { POST as ownAccidentRoute } from "@/app/api/hr/me/accidents/route";
import { GET as ownDownloadRoute } from "@/app/api/hr/me/documents/[documentId]/download/route";
import { POST as ownDocumentRoute } from "@/app/api/hr/me/documents/route";
import { POST as ownUploadUrlRoute } from "@/app/api/hr/me/documents/upload-url/route";
import { GET as membersRoute, POST as createFilesRoute } from "@/app/api/hr/members/route";
import { GET as documentsRoute } from "@/app/api/documents/route";
import { GET as boardRoute } from "@/app/api/planning/board/route";

let A: Tenant;
let B: Tenant;
let manager: SessionUser;
let storageDir: string;
const previousDir = process.env.LOCAL_STORAGE_DIR;

const params = <T extends Record<string, string>>(value: T) => ({ params: Promise.resolve(value) });
const get = (url: string) => new NextRequest(new URL(url, "http://localhost"));
async function as<T>(user: SessionUser, run: () => Promise<T>): Promise<T> {
  session.user = user;
  try {
    return await run();
  } finally {
    session.user = null;
  }
}
// eslint-disable-next-line @typescript-eslint/no-explicit-any
async function ok(response: Response, status = 200): Promise<any> {
  const payload = await response.json();
  expect(response.status, JSON.stringify(payload)).toBe(status);
  return payload;
}
const addDays = (days: number) => new Date(Date.parse(`${businessToday()}T00:00:00Z`) + days * 86_400_000).toISOString().slice(0, 10);

const create = async (user: SessionUser, body: Record<string, unknown>) => (await ok(await as(user, () => createRoute(request("/api/hr/employees", "POST", body))), 201)).item._id as string;
const patch = (user: SessionUser, id: string, body: Record<string, unknown>) => as(user, () => patchRoute(request(`/api/hr/employees/${id}`, "PATCH", body), params({ id })));
const file = async (user: SessionUser, id: string): Promise<EmployeeFile> => (await ok(await as(user, () => fileRoute(get(`/api/hr/employees/${id}`), params({ id }))))).item;
const own = async (user: SessionUser): Promise<EmployeeFile> => (await ok(await as(user, () => ownRoute()))).item;
const dashboard = async (user: SessionUser): Promise<HrDashboard> => (await ok(await as(user, () => dashboardRoute()))).item;

/** The browser's upload: signed address → bytes stored → recorded. */
async function sendFile(user: SessionUser, id: string | null, extra: Record<string, unknown> = {}) {
  const meta = { fileName: "contract.pdf", mimeType: "application/pdf" };
  const signed = await ok(await as(user, () => (id ? uploadUrlRoute(request("/x", "POST", { ...meta, size: 20 }), params({ id })) : ownUploadUrlRoute(request("/x", "POST", { ...meta, size: 20 })))));
  const { storageKey } = signed.item as { storageKey: string };
  expect(storageKey).toContain("/hr/");
  await getStorageDriver().putObject({ key: storageKey, body: Buffer.from("%PDF-1.4 hr test file"), contentType: "application/pdf" });
  const body = { storageKey, ...meta, ...extra };
  return as(user, () => (id ? documentRoute(request("/x", "POST", body), params({ id })) : ownDocumentRoute(request("/x", "POST", body))));
}

/** Opens the HR module, without its confidential part, to the managers of company A. */
async function openHrToManagers() {
  await Company.updateOne({ _id: A.companyId }, { $set: { "featureFlags.advancedRoles": true } });
  await RoleMatrix.create({ companyId: A.companyId, role: "manager", moduleKey: "hr", permissions: { canView: true, canCreate: true, canEdit: true, canDelete: true, canExport: false, canManage: true }, updatedBy: A.admin.id });
}

beforeAll(async () => {
  storageDir = await mkdtemp(path.join(os.tmpdir(), "hr-test-"));
  process.env.LOCAL_STORAGE_DIR = storageDir;
  await startMongo();
});
afterAll(async () => {
  await stopMongo();
  await rm(storageDir, { recursive: true, force: true });
  if (previousDir === undefined) delete process.env.LOCAL_STORAGE_DIR;
  else process.env.LOCAL_STORAGE_DIR = previousDir;
});
beforeEach(async () => {
  await clearDb();
  A = await seedTenant("Alpha HR");
  B = await seedTenant("Beta HR");
  await Company.updateMany({ _id: { $in: [A.companyId, B.companyId] } }, { $set: { "featureFlags.construction": false, "featureFlags.businessCenter": true } });
  const row = await makeUser({ companyId: A.companyId, role: "manager" });
  manager = { id: String(row._id), name: row.name as string, email: row.email as string, role: "manager", companyId: String(A.companyId) };
  await Employee.init();
});

describe("employee files", () => {
  it("exist without an account, are numbered, and can be linked to one later", async () => {
    const first = await create(A.admin, { firstName: "Ana", lastName: "Costa", jobTitle: "Roofer" });
    const second = await create(A.admin, { firstName: "Marc", lastName: "Weber" });
    expect([(await file(A.admin, first)).employee.employeeNumber, (await file(A.admin, second)).employee.employeeNumber]).toEqual(["E-001", "E-002"]);
    expect((await file(A.admin, first)).employee.account).toBeNull();

    await ok(await patch(A.admin, first, { userId: A.technician.id }));
    expect((await file(A.admin, first)).employee.account?._id).toBe(A.technician.id);
    // The planning shows the job title of the file.
    expect((await User.findById(A.technician.id).lean<{ jobTitle?: string }>())?.jobTitle).toBe("Roofer");
    // One file per account; an account of another company cannot be linked.
    expect((await patch(A.admin, second, { userId: A.technician.id })).status).toBe(409);
    expect((await patch(A.admin, second, { userId: B.technician.id })).status).toBe(400);
    expect((await patch(A.admin, second, { employeeNumber: "E-001" })).status).toBe(409);
    await ok(await patch(A.admin, first, { userId: null }));
    expect((await file(A.admin, first)).employee.account).toBeNull();
  });

  it("are created from the existing members, once", async () => {
    await User.updateOne({ _id: A.technician.id }, { $set: { name: "Jean Paul Muller", jobTitle: "Mechanic" } });
    expect((await ok(await as(A.admin, () => membersRoute()))).items).toHaveLength(3);
    expect((await ok(await as(A.admin, () => createFilesRoute(request("/api/hr/members", "POST", {}))), 201)).item.created).toBe(3);
    expect((await ok(await as(A.admin, () => createFilesRoute(request("/api/hr/members", "POST", {}))), 201)).item.created).toBe(0);
    const row = await Employee.findOne({ companyId: A.companyId, userId: A.technician.id }).lean<{ firstName: string; lastName: string; jobTitle: string }>();
    expect(row).toMatchObject({ firstName: "Jean", lastName: "Paul Muller", jobTitle: "Mechanic" });
  });

  it("keep people who left out of the list, and close their own page", async () => {
    const id = await create(A.admin, { firstName: "Ana", lastName: "Costa", userId: A.technician.id });
    const departure = (body: Record<string, unknown>) => as(A.admin, () => departureRoute(request("/x", "POST", body), params({ id })));
    await ok(await departure({ action: "record", lastDay: addDays(-1) }));
    const list = async (query: string) => (await ok(await as(A.admin, () => listRoute(get(`/api/hr/employees${query}`))))).items.length;
    expect([await list(""), await list("?left=true")]).toEqual([0, 1]);
    expect((await as(A.technician, () => ownRoute())).status).toBe(404);
    await ok(await departure({ action: "cancel" }));
    expect((await own(A.technician)).employee._id).toBe(id);
  });

  it("show the equipment of the linked account", async () => {
    const id = await create(A.admin, { firstName: "Ana", lastName: "Costa", userId: A.technician.id });
    await WorkshopResource.create({ companyId: A.companyId, name: "Van 3", kind: "company_vehicle", assignedUserIds: [A.technician.id], createdBy: A.admin.id });
    expect((await file(A.admin, id)).equipment.map((row) => row.name)).toEqual(["Van 3"]);
  });
});

describe("access", () => {
  it("is refused to every other role and to other companies", async () => {
    const id = await create(A.admin, { firstName: "Ana", lastName: "Costa" });
    for (const user of [manager, A.technician]) {
      expect((await as(user, () => listRoute(get("/api/hr/employees")))).status).toBe(403);
      expect((await as(user, () => fileRoute(get("/x"), params({ id })))).status).toBe(403);
      expect((await as(user, () => dashboardRoute())).status).toBe(403);
    }
    expect((await as(B.admin, () => fileRoute(get("/x"), params({ id })))).status).toBe(404);
    expect((await patch(B.admin, id, { firstName: "X" })).status).toBe(404);
    expect((await as(B.admin, () => visitRoute(request("/x", "POST", { kind: "periodic", visitDate: "2027-01-10" }), params({ id })))).status).toBe(404);
  });

  it("without the confidential permission hides health, accidents, the ID number and confidential files", async () => {
    const id = await create(A.admin, { firstName: "Ana", lastName: "Costa", nationalId: "1990010112345" });
    await ok(await as(A.admin, () => visitRoute(request("/x", "POST", { kind: "periodic", status: "done", visitDate: "2026-01-10", outcome: "fit", nextDueDate: "2027-01-05" }), params({ id }))), 201);
    await ok(await as(A.admin, () => accidentRoute(request("/x", "POST", { occurredOn: "2026-12-01", description: "Fall" }), params({ id }))), 201);
    const secret = (await ok(await sendFile(A.admin, id, { category: "medical" }), 201)).item;
    expect(secret.confidential).toBe(true);
    await ok(await sendFile(A.admin, id, { category: "certificate" }), 201);
    await openHrToManagers();

    const seen = await file(manager, id);
    expect([seen.visits, seen.accidents, seen.documents.length, "nationalId" in seen.employee]).toEqual([null, null, 1, false]);
    const board = await dashboard(manager);
    expect([board.counts.visits, board.counts.accidentsToDeclare]).toEqual([null, null]);
    expect(board.deadlines.filter((row) => ["visit", "next_visit", "accident"].includes(row.kind))).toEqual([]);
    expect((await as(manager, () => downloadRoute(get("/x"), params({ id, documentId: secret._id })))).status).toBe(404);
    expect((await as(manager, () => visitRoute(request("/x", "POST", { kind: "periodic", visitDate: "2027-01-10" }), params({ id })))).status).toBe(403);
    expect((await patch(manager, id, { nationalId: "1" })).status).toBe(403);
    expect((await sendFile(manager, id, { category: "medical" })).status).toBe(403);

    const all = await file(A.admin, id);
    expect([all.visits?.length, all.accidents?.length, all.documents.length, all.employee.nationalId]).toEqual([1, 1, 2, "1990010112345"]);
    // A medical file cannot be made ordinary; its opening is logged; no personal value is in the audit log.
    expect((await ok(await as(A.admin, () => patchDocumentRoute(request("/x", "PATCH", { confidential: false }), params({ id, documentId: secret._id }))))).item.confidential).toBe(true);
    expect((await as(A.admin, () => downloadRoute(get("/x"), params({ id, documentId: secret._id })))).status).toBeLessThan(400);
    expect(await AuditLog.countDocuments({ entityType: "employee", action: "downloaded" })).toBe(1);
    expect(JSON.stringify(await AuditLog.find({ entityType: "employee" }).lean())).not.toContain("1990010112345");
  });

  it("keeps HR files out of the Documents module", async () => {
    const id = await create(A.admin, { firstName: "Ana", lastName: "Costa" });
    await ok(await sendFile(A.admin, id, { name: "Contract Ana" }), 201);
    expect(JSON.stringify(await ok(await as(A.admin, () => documentsRoute(get("/api/documents")))))).not.toContain("Contract Ana");
  });
});

describe("the employee's own page", () => {
  it("shows their file only: no HR notes, only the files shown to them", async () => {
    expect((await as(A.technician, () => ownRoute())).status).toBe(404);
    const id = await create(A.admin, { firstName: "Ana", lastName: "Costa", userId: A.technician.id, notes: "Salary talk in May", nationalId: "42" });
    const other = await create(A.admin, { firstName: "Marc", lastName: "Weber" });
    await ok(await as(A.admin, () => credentialRoute(request("/x", "POST", { kind: "driving_licence", title: "Licence", categories: ["B", "C"], notes: "check copy" }), params({ id }))), 201);
    const shown = (await ok(await sendFile(A.admin, id, { visibleToEmployee: true, category: "payslip", confidential: true }), 201)).item;
    const hidden = (await ok(await sendFile(A.admin, id, { category: "contract" }), 201)).item;
    const foreign = (await ok(await sendFile(A.admin, other, { visibleToEmployee: true }), 201)).item;

    const mine = await own(A.technician);
    expect(mine.employee).toMatchObject({ _id: id, nationalId: "42" });
    expect(JSON.stringify(mine)).not.toMatch(/Salary talk|check copy/);
    expect(mine.documents.map((row) => row._id)).toEqual([shown._id]);
    const open = (documentId: string) => as(A.technician, () => ownDownloadRoute(get("/x"), params({ documentId })));
    expect((await open(shown._id)).status).toBeLessThan(400);
    expect([(await open(hidden._id)).status, (await open(foreign._id)).status]).toEqual([404, 404]);
  });

  it("lets them change contact details only, send a file and report an accident; HR is told", async () => {
    const id = await create(A.admin, { firstName: "Ana", lastName: "Costa", jobTitle: "Roofer", userId: A.technician.id });
    await ok(await as(A.technician, () => patchOwnRoute(request("/x", "PATCH", { phone: "+352 621 000 111", jobTitle: "Director", nationalId: "9", emergencyContacts: [{ name: "Luis", phone: "+352 1" }] }))));
    await ok(await sendFile(A.technician, null, { category: "contract", confidential: false }), 201);
    await ok(await as(A.technician, () => ownAccidentRoute(request("/x", "POST", { occurredOn: businessToday(), description: "Cut on the hand", status: "closed" }))), 201);

    const seen = await file(A.admin, id);
    expect(seen.employee).toMatchObject({ phone: "+352 621 000 111", jobTitle: "Roofer", nationalId: null });
    expect(seen.employee.emergencyContacts[0].name).toBe("Luis");
    expect(seen.documents[0]).toMatchObject({ submittedByEmployee: true, confidential: true, category: "other", visibleToEmployee: true });
    expect(seen.accidents?.[0]).toMatchObject({ status: "reported", selfReported: true });
    const told = await Notification.find({ userId: A.admin.id }).lean<Array<{ type: string; link: string }>>();
    expect(told.map((row) => row.type).sort()).toEqual(["hr_accident_reported", "hr_document_submitted", "hr_profile_updated"]);
    expect(new Set(told.map((row) => row.link))).toEqual(new Set([`/hr/employees/${id}`]));
    expect(await Notification.countDocuments({ userId: { $in: [manager.id, A.technician.id, B.admin.id] } })).toBe(0);
  });
});

describe("absences and accidents", () => {
  const MON = "2027-03-01";
  const FRI = "2027-03-05";
  const add = (id: string, body: Record<string, unknown>) => as(A.admin, () => absenceRoute(request("/x", "POST", body), params({ id })));
  const board = async () => JSON.stringify((await ok(await as(A.admin, () => boardRoute(get(`/api/planning/board?from=${MON}&to=${FRI}`))))).blocks);

  it("recorded without an account stay in the file, then join the planning with the account", async () => {
    const id = await create(A.admin, { firstName: "Ana", lastName: "Costa" });
    const absence = (await ok(await add(id, { type: "holiday", startDate: MON, endDate: "2027-03-03" }), 201)).item;
    expect((await add(id, { type: "holiday", startDate: "2027-03-03", endDate: FRI })).status).toBe(409);
    expect((await file(A.admin, id)).absences).toMatchObject([{ type: "holiday", status: "approved", workingDays: 3 }]);
    // Team → Absences and the planning still work, without it.
    expect((await ok(await as(A.admin, () => absencesRoute(get("/api/absences?scope=team"))))).items).toEqual([]);
    expect(await board()).not.toContain(absence._id);

    await ok(await patch(A.admin, id, { userId: A.technician.id }));
    expect(String((await AbsenceRequest.findById(absence._id).lean<{ userId: unknown }>())?.userId)).toBe(A.technician.id);
    expect((await ok(await as(A.admin, () => absencesRoute(get("/api/absences?scope=team"))))).items).toHaveLength(1);
    expect(await board()).toContain(absence._id);
    expect((await as(A.admin, () => cancelAbsenceRoute(request("/x", "DELETE"), params({ id, absenceId: absence._id })))).status).toBe(404);

    // A link made by mistake is undone completely: the account's planning is free again, the file keeps its absence.
    await ok(await patch(A.admin, id, { userId: null }));
    expect(await board()).not.toContain(absence._id);
    expect((await file(A.admin, id)).absences).toHaveLength(1);
    await ok(await as(A.admin, () => cancelAbsenceRoute(request("/x", "DELETE"), params({ id, absenceId: absence._id }))));
    expect((await file(A.admin, id)).absences).toEqual([]);
  });

  it("for a linked employee are normal approved absences", async () => {
    const id = await create(A.admin, { firstName: "Ana", lastName: "Costa", userId: A.technician.id });
    const absence = (await ok(await add(id, { type: "holiday", startDate: MON, endDate: FRI }), 201)).item;
    expect(await AbsenceRequest.findById(absence._id).lean()).toMatchObject({ status: "approved" });
    expect(await board()).toContain(absence._id);
  });

  it("record a work stoppage once, and keep the accident when the days are already taken", async () => {
    const id = await create(A.admin, { firstName: "Ana", lastName: "Costa" });
    const body = { occurredOn: MON, description: "Fall", severity: "work_stoppage", stoppageFrom: MON, stoppageTo: FRI, recordAbsence: true };
    expect((await ok(await as(A.admin, () => accidentRoute(request("/x", "POST", body), params({ id }))), 201)).item.absenceError).toBeNull();
    expect((await ok(await as(A.admin, () => accidentRoute(request("/x", "POST", body), params({ id }))), 201)).item.absenceError).toBeTruthy();
    const seen = await file(A.admin, id);
    expect([seen.accidents?.length, seen.absences.length]).toEqual([2, 1]);
  });
});

describe("records, dashboard and reminders", () => {
  it("replaces and deletes a qualification of that employee only", async () => {
    const id = await create(A.admin, { firstName: "Ana", lastName: "Costa" });
    const other = await create(A.admin, { firstName: "Marc", lastName: "Weber" });
    const body = { kind: "driving_licence", title: "Licence", categories: ["B"] };
    const { _id } = (await ok(await as(A.admin, () => credentialRoute(request("/x", "POST", body), params({ id }))), 201)).item;
    expect((await as(A.admin, () => putCredentialRoute(request("/x", "PUT", body), params({ id: other, credentialId: _id })))).status).toBe(404);
    await ok(await as(A.admin, () => putCredentialRoute(request("/x", "PUT", { kind: "qualification", title: "Crane", categories: ["B"] }), params({ id, credentialId: _id }))));
    expect((await file(A.admin, id)).credentials[0]).toMatchObject({ kind: "qualification", title: "Crane", categories: [] });
    await ok(await as(A.admin, () => deleteCredentialRoute(request("/x", "DELETE"), params({ id, credentialId: _id }))));
    expect((await file(A.admin, id)).credentials).toEqual([]);
  });

  it("counts on the dashboard and reminds once, HR and the employee, until the date changes", async () => {
    const id = await create(A.admin, { firstName: "Ana", lastName: "Costa", userId: A.technician.id, contractEndDate: addDays(20), birthDate: `1990-${addDays(3).slice(5)}` });
    const body = { kind: "qualification", title: "First aid", expiresOn: addDays(10), leadDays: 30 };
    const { _id } = (await ok(await as(A.admin, () => credentialRoute(request("/x", "POST", body), params({ id }))), 201)).item;
    await ok(await as(A.admin, () => credentialRoute(request("/x", "POST", { ...body, title: "Later", expiresOn: addDays(90) }), params({ id }))), 201);
    await ok(await as(A.admin, () => visitRoute(request("/x", "POST", { kind: "periodic", visitDate: addDays(5) }), params({ id }))), 201);
    await ok(await as(A.admin, () => absenceRoute(request("/x", "POST", { type: "sickness", startDate: businessToday(), endDate: addDays(1) }), params({ id }))), 201);

    const board = await dashboard(A.admin);
    expect(board.counts).toMatchObject({ active: 1, onLeave: 1, toRenew: 1, expired: 0, visits: 1, accidentsToDeclare: 0, membersWithoutFile: 2 });
    expect(board.deadlines.map((row) => row.kind)).toEqual(["visit", "qualification", "contract_end"]);
    expect(board.birthdays.map((row) => row.day)).toEqual([addDays(3)]);
    expect(JSON.stringify(board)).not.toContain("1990");

    await Notification.deleteMany({});
    expect(await runHrDeadlinePass()).toEqual({ notified: 3, failed: 0 });
    expect(await runHrDeadlinePass()).toEqual({ notified: 0, failed: 0 });
    const sent = await Notification.find({ type: "hr_deadline" }).lean<Array<{ userId: unknown; link: string; title: string }>>();
    // HR: all three. The employee: the qualification and the appointment, on their own page. Managers: nothing.
    expect(sent.filter((row) => String(row.userId) === A.admin.id)).toHaveLength(3);
    expect(sent.filter((row) => String(row.userId) === A.technician.id).map((row) => row.link)).toEqual(["/my-hr", "/my-hr"]);
    expect(sent).toHaveLength(5);

    await ok(await as(A.admin, () => putCredentialRoute(request("/x", "PUT", { ...body, expiresOn: addDays(12) }), params({ id, credentialId: _id }))));
    expect((await runHrDeadlinePass()).notified).toBe(1);
  });
});
