/**
 * M05/T2: tenant scoping at repository level. Company B gets one record of every M05 resource (assignment, absence
 * with attachment, checklist template, checklist with photo, push subscription, reminder rules + project override, SMS
 * option, work items); every list / find function of db/repository/{assignment,absence,checklist,planning,
 * push-subscription,reminder-rule}.ts is then called as company A — with A's own ids and with B's ids — and must never
 * return (or change) anything of B: the serialised result never contains a B id, name or storage key.
 */
import mongoose from "mongoose";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import ChecklistTemplate from "@/db/models/ChecklistTemplate";
import Company from "@/db/models/Company";
import CompanySettings from "@/db/models/CompanySettings";
import PushSubscription from "@/db/models/PushSubscription";
import ReminderRule from "@/db/models/ReminderRule";
import User from "@/db/models/User";
import WorkItem from "@/db/models/WorkItem";
import { findAssignableUser, findAssignmentWarnings, listAssignmentsInRange, listProjectAssignments } from "@/db/repository/assignment";
import { absenceConflicts, absenceManagerIds, findAbsenceAttachment, findVisibleAbsence, listAbsences } from "@/db/repository/absence";
import { canWorkOnChecklist, findChecklist, findChecklistPhoto, listChecklistTemplates, listProjectChecklists } from "@/db/repository/checklist";
import { loadPlanning, workItemProgressOf } from "@/db/repository/planning";
import { countActivePushSubscriptions, deletePushSubscription, getNotificationPrefs, updateNotificationPrefs } from "@/db/repository/push-subscription";
import { effectiveRules, isSmsEnabled, listCompanyRules, listProjectRules, projectInCompany } from "@/db/repository/reminder-rule";
import { DEFAULT_REMINDER_RULES } from "@/lib/reminders/constants";
import { dayToDate } from "@/lib/planning/constants";
import { makeAbsence, makeAssignment, makeClient, makeProject, makeProjectChecklist } from "@/tests/setup/factories";
import { clearDb, startMongo, stopMongo } from "@/tests/setup/mongo";

import { seedTenant, type Tenant } from "../custom-fields/helpers";

const oid = (id: string | mongoose.Types.ObjectId) => new mongoose.Types.ObjectId(String(id));

let A: Tenant;
let B: Tenant;
const ids = {
  aProject: "",
  bProject: "",
  bAssignment: "",
  bAbsence: "",
  bTemplate: "",
  bChecklist: "",
  bEndpoint: "https://fcm.googleapis.com/fcm/send/beta-device",
};
const B_NAME = "Beta Tenant Secret";
const B_PROJECT_NAME = "Beta confidential site";
const B_STORAGE = (companyId: string) => `companies/${companyId}/absences/2026/12/beta-secret-note.pdf`;

/** Every string that would reveal company B. */
function betaMarkers(): string[] {
  return [String(B.companyId), B.admin.id, B.technician.id, ids.bProject, ids.bAssignment, ids.bAbsence, ids.bTemplate, ids.bChecklist, ids.bEndpoint, B_PROJECT_NAME, "beta-secret-note", "Beta checklist", "beta-photo"];
}

function expectNoBeta(value: unknown) {
  const text = JSON.stringify(value) ?? "";
  for (const marker of betaMarkers()) expect(text, `leaked ${marker}`).not.toContain(marker);
}

beforeAll(async () => {
  await startMongo();
  await clearDb();
  A = await seedTenant("Alpha Tenant");
  B = await seedTenant(B_NAME);
  await Company.updateMany({ _id: { $in: [A.companyId, B.companyId] } }, { $set: { "featureFlags.construction": true } });
  const clientA = await makeClient({ userId: A.admin.id, companyId: A.companyId });
  const clientB = await makeClient({ userId: B.admin.id, companyId: B.companyId });
  ids.aProject = String((await makeProject({ companyId: A.companyId, createdBy: A.admin.id, clientId: clientA._id, number: "PRJ-A-1", name: "Alpha site", status: "in_progress", startDate: new Date("2026-11-01"), endDate: new Date("2027-01-31") }))._id);
  ids.bProject = String((await makeProject({ companyId: B.companyId, createdBy: B.admin.id, clientId: clientB._id, number: "PRJ-B-1", name: B_PROJECT_NAME, status: "in_progress", supervisorId: B.technician.id, startDate: new Date("2026-11-01"), endDate: new Date("2027-01-31") }))._id);

  // A's own data (the functions must still work for A).
  await makeAssignment({ companyId: A.companyId, projectId: ids.aProject, userId: A.technician.id, createdBy: A.admin.id, startDate: "2026-12-07", endDate: "2026-12-11" });
  await makeAbsence({ companyId: A.companyId, userId: A.technician.id, status: "pending", startDate: "2026-12-14", endDate: "2026-12-15" });

  // B's records on the same days, the same kinds.
  ids.bAssignment = String((await makeAssignment({ companyId: B.companyId, projectId: ids.bProject, userId: B.technician.id, createdBy: B.admin.id, startDate: "2026-12-07", endDate: "2026-12-11", startTime: "07:30" }))._id);
  ids.bAbsence = String(
    (await makeAbsence({ companyId: B.companyId, userId: B.technician.id, status: "approved", startDate: "2026-12-08", endDate: "2026-12-09", attachment: { storageKey: B_STORAGE(String(B.companyId)), fileName: "beta-secret-note.pdf", mimeType: "application/pdf" } }))._id
  );
  ids.bTemplate = String((await ChecklistTemplate.create({ companyId: B.companyId, name: "Beta checklist", isDefault: false, items: [{ itemId: "b1", category: "safety", label: "Beta checklist item", required: true }] }))._id);
  ids.bChecklist = String(
    (
      await makeProjectChecklist({
        companyId: B.companyId,
        projectId: ids.bProject,
        date: "2026-12-07",
        title: "Beta checklist",
        items: [{ itemId: "b1", category: "safety", label: "Beta checklist item", required: true, confirmed: false }],
      })
    )._id
  );
  await mongoose.model("ProjectChecklist").updateOne({ _id: oid(ids.bChecklist) }, { $set: { "items.0.photo": { storageKey: `companies/${B.companyId}/checklists/2026/12/beta-photo.jpg`, fileName: "beta-photo.jpg", mimeType: "image/jpeg" } } });
  await PushSubscription.create({ companyId: B.companyId, userId: B.technician.id, endpoint: ids.bEndpoint, keys: { p256dh: "p".repeat(80), auth: "a".repeat(22) } });
  await ReminderRule.create({ companyId: B.companyId, projectId: null, event: "assignment_start", offsetsMinutes: [2880], channels: ["sms"], recipients: "assignees", isActive: true });
  await ReminderRule.create({ companyId: B.companyId, projectId: oid(ids.bProject), event: "checklist_incomplete", offsetsMinutes: [15], channels: ["email"], recipients: "managers", isActive: false });
  await CompanySettings.updateOne({ companyId: B.companyId }, { $set: { smsEnabled: true } }, { upsert: true });
  await User.updateOne({ _id: B.technician.id }, { $set: { phone: "+352621999888", "notificationPrefs.sms": true } });
  await WorkItem.create({ companyId: B.companyId, projectId: oid(ids.bProject), kind: "item", level: 0, order: 1, description: "Beta work", contractQuantity: 1, unitPriceExcludingTax: 0, contractAmountExcludingTax: 999_999, completedPercent: 40 });
}, 120_000);
afterAll(stopMongo);

const managerActor = () => ({ userId: A.admin.id, canManage: true, canSeeTeam: true });

describe("A never reads B through an M05 repository", () => {
  const cases: Array<[string, () => Promise<unknown>, (result: unknown) => void]> = [
    ["listProjectAssignments(A, B's project) → null (404)", () => listProjectAssignments({ companyId: A.companyId, projectId: ids.bProject }), (result) => expect(result).toBeNull()],
    ["listProjectAssignments(A, A's project) → A's only", () => listProjectAssignments({ companyId: A.companyId, projectId: ids.aProject }), (result) => expect(result).toHaveLength(1)],
    ["listAssignmentsInRange(A, same week) → A's only", () => listAssignmentsInRange({ companyId: A.companyId, from: "2026-12-01", to: "2026-12-31" }), (result) => expect(result).toHaveLength(1)],
    ["listAssignmentsInRange(A, user of B) → []", () => listAssignmentsInRange({ companyId: A.companyId, from: "2026-12-01", to: "2026-12-31", userId: B.technician.id }), (result) => expect(result).toEqual([])],
    [
      "findAssignmentWarnings(A, user of B, same days) → []",
      () => findAssignmentWarnings({ companyId: A.companyId, userId: oid(B.technician.id), projectId: oid(ids.aProject), startDate: dayToDate("2026-12-07"), endDate: dayToDate("2026-12-11") }),
      (result) => expect(result).toEqual([]),
    ],
    ["findAssignableUser(A, user of B) → null", () => findAssignableUser(A.companyId, B.technician.id), (result) => expect(result).toBeNull()],
    ["listAbsences(A, team) → A's only", () => listAbsences({ companyId: A.companyId, actor: managerActor(), query: { scope: "team", page: 1, limit: 100 } }), (result) => expect((result as { items: unknown[] }).items).toHaveLength(1)],
    [
      "listAbsences(A, team, userId of B) → []",
      () => listAbsences({ companyId: A.companyId, actor: managerActor(), query: { scope: "team", userId: B.technician.id, page: 1, limit: 100 } }),
      (result) => expect(result).toMatchObject({ items: [], pagination: { total: 0 } }),
    ],
    ["findVisibleAbsence(A, manager, B's absence) → null", () => findVisibleAbsence(A.companyId, managerActor(), ids.bAbsence), (result) => expect(result).toBeNull()],
    ["findAbsenceAttachment(A, manager, B's absence) → null", () => findAbsenceAttachment(A.companyId, managerActor(), ids.bAbsence), (result) => expect(result).toBeNull()],
    ["absenceConflicts(A, B's person and days) → []", () => absenceConflicts(A.companyId, { userId: oid(B.technician.id), startDate: dayToDate("2026-12-07"), endDate: dayToDate("2026-12-11") }), (result) => expect(result).toEqual([])],
    ["absenceManagerIds(A) → A's managers only", () => absenceManagerIds(A.companyId), (result) => expect(result).toEqual([A.admin.id])],
    ["listChecklistTemplates(A, archived too) → A's default only", () => listChecklistTemplates(A.companyId, { includeArchived: true }), (result) => expect(result).toHaveLength(1)],
    ["listProjectChecklists(A, B's project) → null (404)", () => listProjectChecklists({ companyId: A.companyId, projectId: ids.bProject }), (result) => expect(result).toBeNull()],
    ["listProjectChecklists(A, B's project, day) → null", () => listProjectChecklists({ companyId: A.companyId, projectId: ids.bProject, date: "2026-12-07" }), (result) => expect(result).toBeNull()],
    ["findChecklist(A, B's checklist) → null", () => findChecklist(A.companyId, ids.bChecklist), (result) => expect(result).toBeNull()],
    ["findChecklistPhoto(A, B's checklist item) → null", () => findChecklistPhoto(A.companyId, ids.bChecklist, "b1"), (result) => expect(result).toBeNull()],
    [
      "canWorkOnChecklist(A, B's checklist, B's supervisor as actor) → false",
      () => canWorkOnChecklist(A.companyId, { projectId: oid(ids.bProject), date: dayToDate("2026-12-07") }, { userId: B.technician.id, canManage: false }),
      (result) => expect(result).toBe(false),
    ],
    ["workItemProgressOf(A, [B's project]) → []", () => workItemProgressOf(A.companyId, [oid(ids.bProject)]), (result) => expect(result).toEqual([])],
    [
      "loadPlanning(A) → A's site and people only",
      () => loadPlanning({ companyId: String(A.companyId), scope: A.scope, query: { from: "2026-12-07", to: "2026-12-13", granularity: "week" }, today: "2026-12-08", canViewFinancials: true }),
      (result) => {
        const planning = result as { projects: Array<{ id: string }>; people: Array<{ id: string }> };
        expect(planning.projects.map((row) => row.id)).toEqual([ids.aProject]);
        expect(planning.people.map((row) => row.id).sort()).toEqual([A.admin.id, A.technician.id].sort());
      },
    ],
    [
      "loadPlanning(A, supervisor = B's technician, search = B's name) → nothing",
      () => loadPlanning({ companyId: String(A.companyId), scope: A.scope, query: { from: "2026-12-07", to: "2026-12-13", granularity: "week", supervisorId: B.technician.id, search: B_PROJECT_NAME }, today: "2026-12-08", canViewFinancials: true }),
      (result) => expect((result as { projects: unknown[] }).projects).toEqual([]),
    ],
    ["countActivePushSubscriptions(A, B's user) → 0", () => countActivePushSubscriptions(A.companyId, B.technician.id), (result) => expect(result).toBe(0)],
    ["getNotificationPrefs(A, B's user) → null", () => getNotificationPrefs(A.companyId, B.technician.id), (result) => expect(result).toBeNull()],
    [
      "listCompanyRules(A) → A's defaults, not B's custom rule",
      () => listCompanyRules(A.companyId),
      (result) => expect((result as Array<{ event: string; offsetsMinutes: number[] }>).find((rule) => rule.event === "assignment_start")?.offsetsMinutes).toEqual(DEFAULT_REMINDER_RULES.assignment_start.offsetsMinutes),
    ],
    [
      "listProjectRules(A, B's project) → A's defaults, all inherited, never B's override",
      () => listProjectRules(A.companyId, ids.bProject),
      (result) => {
        const rules = result as Array<{ event: string; inherited?: boolean; isActive: boolean }>;
        expect(rules.every((rule) => rule.inherited === true)).toBe(true);
        expect(rules.find((rule) => rule.event === "checklist_incomplete")?.isActive).toBe(true);
      },
    ],
    ["effectiveRules(A, B's project) → A's defaults", () => effectiveRules(A.companyId, ids.bProject), (result) => expect((result as Record<string, { channels: string[] }>).assignment_start.channels).toEqual(["push", "email"])],
    ["projectInCompany(A, B's project) → false", () => projectInCompany(A.companyId, ids.bProject), (result) => expect(result).toBe(false)],
    ["isSmsEnabled(A) → false while B has it", () => isSmsEnabled(A.companyId), (result) => expect(result).toBe(false)],
  ];

  it.each(cases)("%s", async (_label, call, check) => {
    const result = await call();
    check(result);
    expectNoBeta(result);
  });
});

describe("A never changes B through an M05 repository", () => {
  it("updateNotificationPrefs(A, B's user) → null and B's prefs / phone unchanged", async () => {
    expect(await updateNotificationPrefs({ companyId: A.companyId, userId: B.technician.id, input: { sms: false, phone: "" } })).toBeNull();
    expect(await getNotificationPrefs(B.companyId, B.technician.id)).toMatchObject({ sms: true, phone: "+352621999888" });
  });

  it("deletePushSubscription(A, B's user + endpoint) → false and B's subscription kept", async () => {
    expect(await deletePushSubscription({ companyId: A.companyId, userId: B.technician.id, endpoint: ids.bEndpoint })).toBe(false);
    expect(await countActivePushSubscriptions(B.companyId, B.technician.id)).toBe(1);
  });

  it("B's own calls still see B's data (the fixtures are real)", async () => {
    expect(await findChecklist(B.companyId, ids.bChecklist)).not.toBeNull();
    expect(await projectInCompany(B.companyId, ids.bProject)).toBe(true);
    expect(await isSmsEnabled(B.companyId)).toBe(true);
    expect((await listProjectRules(B.companyId, ids.bProject)).find((rule) => rule.event === "checklist_incomplete")).toMatchObject({ inherited: false, isActive: false });
    expect(await findAbsenceAttachment(B.companyId, { userId: B.admin.id, canManage: true, canSeeTeam: true }, ids.bAbsence)).not.toBeNull();
    expect(await workItemProgressOf(B.companyId, [oid(ids.bProject)])).toHaveLength(1);
  });
});
