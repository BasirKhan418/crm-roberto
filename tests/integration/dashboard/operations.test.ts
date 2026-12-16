/**
 * GET /api/dashboard/operations: the "Activity" block of the dashboard, in every industry. Active and late projects,
 * open / today's / overdue tasks, today's appointments, and the records per step of the company's own workflows
 * (repair orders of a garage, support requests of an IT company…). Only what the caller may see; other companies never.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import { GET as operationsRoute } from "@/app/api/dashboard/operations/route";
import Company from "@/db/models/Company";
import WorkflowDefinition from "@/db/models/WorkflowDefinition";
import { dayStartOffset } from "@/lib/tasks/dates";
import { makeClient, makeProject, makeTask } from "@/tests/setup/factories";
import { clearDb, startMongo, stopMongo } from "@/tests/setup/mongo";

import { seedTenant, type SessionUser, type Tenant } from "../custom-fields/helpers";

const session: { user: SessionUser | null } = { user: null };
vi.mock("@/utils/middlewares/useMe", () => {
  const getMe = async () => (session.user ? { success: true, message: "ok", user: session.user } : { success: false, message: "Unauthorized" });
  return { default: getMe, useMe: getMe };
});

const HOUR = 60 * 60 * 1000;
const noonIn = (days: number) => new Date(dayStartOffset(new Date(), days).getTime() + 12 * HOUR);
let A: Tenant;
let B: Tenant;

type Summary = {
  projects: { active: number; late: number } | null;
  tasks: { open: number; today: number; overdue: number } | null;
  appointments: { today: number } | null;
  pipelines: Array<{ entity: string; name: { en: string }; steps: Array<{ key: string; count: number }> }>;
};

async function summary(): Promise<Summary> {
  const response = await operationsRoute();
  expect(response.status).toBe(200);
  return ((await response.json()) as { summary: Summary }).summary;
}

beforeAll(startMongo);
afterAll(stopMongo);
beforeEach(async () => {
  await clearDb();
  A = await seedTenant("Alpha Ops");
  B = await seedTenant("Beta Ops");
  const client = await makeClient({ companyId: A.companyId, userId: A.admin.id } as never);
  const base = { companyId: A.companyId, createdBy: A.admin.id, clientId: client._id };
  await makeProject({ ...base, number: "P-1", status: "in_progress" });
  await makeProject({ ...base, number: "P-2", status: "planned", endDate: noonIn(-3) } as never);
  await makeProject({ ...base, number: "P-3", status: "completed" });
  // Client report B6 (16 Dec 2026): one « en cours » rule everywhere — status in progress, even if the planned start is
  // later (the « En cours » step chip counts it too).
  await makeProject({ ...base, number: "P-4", status: "in_progress", startDate: noonIn(5) } as never);
  await makeProject({ ...base, number: "P-5", status: "in_progress", startDate: noonIn(-10), endDate: noonIn(-3) } as never);
  await makeProject({ ...base, number: "P-6", status: "on_hold", startDate: noonIn(-10) } as never);
  const taskBase = { companyId: A.companyId, createdBy: A.admin.id, assigneeId: A.admin.id };
  await makeTask({ ...taskBase, title: "late", dueDate: noonIn(-1) } as never);
  await makeTask({ ...taskBase, title: "today", dueDate: noonIn(0) } as never);
  await makeTask({ ...taskBase, title: "later", dueDate: noonIn(4) } as never);
  await makeTask({ ...taskBase, title: "done", status: "done", dueDate: noonIn(-1) } as never);
  await makeTask({ companyId: B.companyId, createdBy: B.admin.id, assigneeId: B.admin.id, title: "beta", dueDate: noonIn(-1) } as never);
  await WorkflowDefinition.create({
    companyId: A.companyId,
    entity: "task",
    name: { en: "Repair order", fr: "Ordre de réparation" },
    isActive: true,
    steps: [
      { key: "reception", label: { en: "Reception", fr: "Réception" }, order: 0, isInitial: true },
      { key: "diagnosis", label: { en: "Diagnosis", fr: "Diagnostic" }, order: 1 },
      { key: "ready", label: { en: "Ready", fr: "Prêt" }, order: 2, isFinal: true },
    ],
    transitions: [{ from: "reception", to: "diagnosis" }, { from: "diagnosis", to: "ready" }],
  });
  session.user = A.admin;
});

describe("GET /api/dashboard/operations", () => {
  it("counts the company's work and its workflow steps (records without a step are in the first one)", async () => {
    const result = await summary();
    // P-1, P-4 and P-5 (P-2 is planned, P-6 is on hold); P-5 is past its end date.
    expect(result.projects).toEqual({ active: 3, late: 1 });
    expect(result.tasks).toEqual({ open: 3, today: 1, overdue: 1 });
    expect(result.appointments).toEqual({ today: 0 });
    const tasks = result.pipelines.find((pipeline) => pipeline.entity === "task")!;
    expect(tasks.name.en).toBe("Repair order");
    expect(tasks.steps.map((step) => [step.key, step.count])).toEqual([["reception", 4], ["diagnosis", 0], ["ready", 0]]);
  });

  it("leaves out the Business Center parts when the module is off, and answers 401 without a session", async () => {
    await Company.updateOne({ _id: A.companyId }, { $set: { "featureFlags.businessCenter": false } });
    const result = await summary();
    expect(result.projects).toBeNull();
    expect(result.tasks).toBeNull();
    expect(result.appointments).toBeNull();
    session.user = null;
    expect((await operationsRoute()).status).toBe(401);
  });

  it("a technician only counts what is theirs", async () => {
    session.user = A.technician;
    const result = await summary();
    expect(result.tasks?.open).toBe(0);
  });
});
