/**
 * Project steps and status move together (report C3): a step changes the status, the status API changes the step, a
 * project from a signed quote starts signed, and the migration repairs the projects that drifted apart.
 */
import { mkdtempSync } from "fs";
import os from "os";
import path from "path";

import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";

import Project from "@/db/models/Project";
import { createProject, setProjectStatus, type ProjectAccess } from "@/db/repository/project";
import { advanceLinkedProjectOnAcceptance, createProjectFromQuote } from "@/db/repository/work-item";
import { transitionRecord } from "@/db/repository/workflow";
import { runProjectSteps } from "@/scripts/migrations/20261211-project-steps";
import { makeClient, makeProject, makeQuote, makeWorkflowDefinition } from "@/tests/setup/factories";
import { clearDb, startMongo, stopMongo } from "@/tests/setup/mongo";

import { seedTenant, type Tenant } from "../custom-fields/helpers";

const KEYS = ["prospect", "signed", "preparation", "in_progress", "acceptance", "closed"];
const STEPS = KEYS.map((key, order) => ({ key, label: { en: key, fr: key }, color: "gray", order, isInitial: order === 0, isFinal: order === KEYS.length - 1 }));
const TRANSITIONS = KEYS.slice(1).map((to, index) => ({ from: KEYS[index], to, allowedRoles: [], requireComment: false }));

let A: Tenant;
let B: Tenant;
let client: Awaited<ReturnType<typeof makeClient>>;
let admin: ProjectAccess;

beforeAll(startMongo);
afterAll(stopMongo);
beforeEach(async () => {
  await clearDb();
  A = await seedTenant("Alpha Steps");
  B = await seedTenant("Beta No Steps");
  client = await makeClient({ userId: A.admin.id, companyId: A.companyId });
  admin = { userId: A.admin.id, role: "administrator", canManage: true };
  await makeWorkflowDefinition({ companyId: A.companyId, createdBy: A.admin.id, entity: "project", isActive: true, steps: STEPS, transitions: TRANSITIONS } as never);
});

const row = async (id: unknown) => (await Project.findById(id).lean<{ status: string; workflowStep: string | null; completedAt?: Date | null; workflowHistory: Array<{ from: string | null; to: string }> }>())!;
const move = (id: unknown, to: string) =>
  transitionRecord({ companyId: A.companyId, scope: A.scope, entity: "project", recordId: String(id), to, userId: A.admin.id, role: "administrator", hasEditPermission: true });
const status = (id: unknown, to: "planned" | "in_progress" | "on_hold" | "completed" | "cancelled") => setProjectStatus({ companyId: A.companyId, scope: A.scope, access: admin, id: String(id), to });

async function manual() {
  const created = await createProject({ companyId: A.companyId, scope: A.scope, userId: A.admin.id, input: { name: "Toiture", clientId: String(client._id) } as never, customFields: {} });
  if (!created.success) throw new Error(created.message);
  return created.data._id;
}

describe("the step moves the status", () => {
  it("from prospect to closed", async () => {
    const id = await manual();
    expect(await row(id)).toMatchObject({ status: "draft", workflowStep: "prospect" });
    const expected = { signed: "planned", preparation: "planned", in_progress: "in_progress", acceptance: "in_progress", closed: "completed" };
    for (const [step, wanted] of Object.entries(expected)) {
      expect((await move(id, step)).success).toBe(true);
      expect(await row(id)).toMatchObject({ status: wanted, workflowStep: step });
    }
    expect((await row(id)).completedAt).toBeInstanceOf(Date);
  });

  it("a cancelled project no longer moves", async () => {
    const id = await manual();
    expect((await status(id, "cancelled")).success).toBe(true);
    const moved = await move(id, "signed");
    expect(moved).toMatchObject({ success: false, status: 409 });
    expect(await row(id)).toMatchObject({ status: "cancelled", workflowStep: "prospect" });
  });
});

describe("the status moves the step", () => {
  it("pausing keeps the step, resuming gives it its status back, reopening goes to the last working step", async () => {
    const id = await manual();
    await move(id, "signed");
    await move(id, "preparation");
    await status(id, "on_hold");
    expect(await row(id)).toMatchObject({ status: "on_hold", workflowStep: "preparation" });
    await status(id, "in_progress");
    expect(await row(id)).toMatchObject({ status: "planned", workflowStep: "preparation" });
    for (const step of ["in_progress", "acceptance", "closed"]) await move(id, step);
    const reopened = await status(id, "in_progress");
    expect(reopened.success).toBe(true);
    expect(await row(id)).toMatchObject({ status: "in_progress", workflowStep: "acceptance", completedAt: null });
  });

  it("a direct status change (API) takes the step along and writes the history", async () => {
    const id = await manual();
    await status(id, "planned");
    const after = await row(id);
    expect(after).toMatchObject({ status: "planned", workflowStep: "signed" });
    expect(after.workflowHistory.at(-1)).toMatchObject({ from: "prospect", to: "signed" });
  });
});

describe("a project from a signed quote", () => {
  it("starts signed", async () => {
    const quote = await makeQuote({ userId: A.admin.id, companyId: A.companyId, client, status: "accepted", sequence: 1 });
    const result = await createProjectFromQuote({ companyId: A.companyId, scope: A.scope, access: admin, userId: A.admin.id, quoteId: String(quote._id), input: {}, customFields: {} });
    expect(result.success).toBe(true);
    if (!result.success) return;
    expect(await row(result.data.project._id)).toMatchObject({ status: "planned", workflowStep: "signed" });
  });

  it("brings a chantier entered by hand to signed when the quote is linked to it", async () => {
    const id = await manual();
    const quote = await makeQuote({ userId: A.admin.id, companyId: A.companyId, client, status: "accepted", sequence: 2 });
    const { default: Quote } = await import("@/db/models/Quote");
    await Quote.updateOne({ _id: quote._id }, { $set: { projectId: id } });
    const result = await createProjectFromQuote({ companyId: A.companyId, scope: A.scope, access: admin, userId: A.admin.id, quoteId: String(quote._id), input: {}, customFields: {} });
    expect(result.success).toBe(true);
    expect(await row(id)).toMatchObject({ status: "planned", workflowStep: "signed" });
  });

  it("without project steps nothing changes: planned, no step", async () => {
    const other = await makeClient({ userId: B.admin.id, companyId: B.companyId });
    const quote = await makeQuote({ userId: B.admin.id, companyId: B.companyId, client: other, status: "accepted", sequence: 1 });
    const result = await createProjectFromQuote({ companyId: B.companyId, scope: B.scope, access: { ...admin, userId: B.admin.id }, userId: B.admin.id, quoteId: String(quote._id), input: {}, customFields: {} });
    expect(result.success).toBe(true);
    if (result.success) expect(await row(result.data.project._id)).toMatchObject({ status: "planned", workflowStep: null });
  });
});

describe("a quote filed in a chantier at Prospect (report v3 C3)", () => {
  it("moves the chantier to Signé when the quote is accepted, and leaves later steps alone", async () => {
    const id = await manual();
    const quote = await makeQuote({ userId: A.admin.id, companyId: A.companyId, client, status: "sent", sequence: 7 });
    const { default: Quote } = await import("@/db/models/Quote");
    await Quote.updateOne({ _id: quote._id }, { $set: { projectId: id } });
    await advanceLinkedProjectOnAcceptance({ companyId: A.companyId, quoteId: quote._id });
    expect(await row(id)).toMatchObject({ status: "draft", workflowStep: "prospect" });

    await Quote.updateOne({ _id: quote._id }, { $set: { status: "accepted", signedStatus: "signed" } });
    await advanceLinkedProjectOnAcceptance({ companyId: A.companyId, quoteId: quote._id });
    expect(await row(id)).toMatchObject({ status: "planned", workflowStep: "signed" });

    await move(id, "preparation");
    await advanceLinkedProjectOnAcceptance({ companyId: A.companyId, quoteId: quote._id });
    expect(await row(id)).toMatchObject({ status: "planned", workflowStep: "preparation" });
  });
});

describe("migration", () => {
  it("dry run, apply, second run, rollback", async () => {
    const dir = mkdtempSync(path.join(os.tmpdir(), "project-steps-"));
    const behind = await makeProject({ companyId: A.companyId, createdBy: A.admin.id, clientId: client._id, number: "PRJ-2026-801", status: "in_progress" } as never);
    const paused = await makeProject({ companyId: A.companyId, createdBy: A.admin.id, clientId: client._id, number: "PRJ-2026-802", status: "on_hold" } as never);
    await Project.updateMany({ _id: { $in: [behind._id, paused._id] } }, { $set: { workflowStep: "prospect" } });
    const dry = await runProjectSteps({ mode: "dry-run", reportDir: dir });
    expect(dry.report.counts.changed).toBe(1);
    expect(await row(behind._id)).toMatchObject({ status: "in_progress", workflowStep: "prospect" });

    const applied = await runProjectSteps({ mode: "apply", backupPath: dir, reportDir: dir });
    expect(applied.report.counts.changed).toBe(1);
    expect(await row(behind._id)).toMatchObject({ status: "in_progress", workflowStep: "in_progress" });
    expect(await row(paused._id)).toMatchObject({ status: "on_hold", workflowStep: "prospect" });
    expect((await runProjectSteps({ mode: "apply", backupPath: dir, reportDir: dir })).report.counts.changed).toBe(0);

    const undone = await runProjectSteps({ mode: "rollback", rollbackReportPath: applied.reportPath, reportDir: dir });
    expect(undone.report.rollback?.restored).toBe(1);
    expect(await row(behind._id)).toMatchObject({ status: "in_progress", workflowStep: "prospect" });
  });
});
