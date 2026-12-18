/**
 * Garage QA report 18 Dec 2026 (G1, G10, RG3, RG4, G9): scripts/migrations/20261219-garage-legacy-alignment.ts on a
 * garage built like the client's « Garage Oliveira » (first garage template: construction hidden, task workflow
 * received → ready, terms « Dossier véhicule » / « Ordre de réparation » on the task, PRJ numbering, vehicle custom
 * fields on the project). Dry run writes nothing; apply aligns; a second run is idempotent; rollback restores; apply
 * again works. In-memory database only.
 */
import { mkdtempSync } from "fs";
import os from "os";
import path from "path";

import mongoose from "mongoose";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";

import { runGarageLegacyAlignment } from "@/scripts/migrations/20261219-garage-legacy-alignment";
import { makeClient } from "@/tests/setup/factories";
import { clearDb, startMongo, stopMongo } from "@/tests/setup/mongo";

import type { Tenant } from "../custom-fields/helpers";
import { seedGarageTenant } from "../garage/helpers";

let A: Tenant;
let companyId: mongoose.Types.ObjectId;
let projectId: mongoose.Types.ObjectId;
const reportDir = mkdtempSync(path.join(os.tmpdir(), "garage-legacy-"));
const backupPath = reportDir;
const col = (name: string) => mongoose.connection.collection(name);

async function makeLegacy() {
  await col("companysubscriptions").updateOne({ companyId }, { $set: { hiddenModuleKeys: ["aiTenderImport", "construction"] } }, { upsert: true });
  await col("workflowdefinitions").deleteMany({ companyId, entity: { $in: ["project", "task"] } });
  await col("workflowdefinitions").insertOne({
    companyId,
    entity: "task",
    name: { en: "Repair order", fr: "Ordre de réparation" },
    isActive: true,
    steps: ["received", "diagnosis", "waiting_parts", "repairing", "ready"].map((key, order) => ({ key, label: { en: key, fr: key }, order, isInitial: order === 0, isFinal: order === 4 })),
    transitions: [],
    automations: [],
  });
  await col("companysettings").updateOne(
    { companyId },
    {
      $set: {
        "terminology.project": { en: "Vehicle file", fr: "Dossier véhicule" },
        "terminology.projects": { en: "Vehicle files", fr: "Dossiers véhicules" },
        "terminology.task": { en: "Repair order", fr: "Ordre de réparation" },
        "terminology.tasks": { en: "Repair orders", fr: "Ordres de réparation" },
        "numbering.project.pattern": "PRJ-{YYYY}-{SEQ:3}",
      },
    },
    { upsert: true }
  );
  await col("customfielddefinitions").insertOne({ companyId, entity: "project", key: "licence_plate", label: { en: "Plate", fr: "Plaque" }, type: "text", archivedAt: null });
  const client = await makeClient({ userId: A.admin.id, companyId: A.companyId, fullName: "Jean Martin", email: "jean@client.test" });
  projectId = new mongoose.Types.ObjectId();
  await col("projects").insertOne({ _id: projectId, companyId, name: "Révision Clio", number: "PRJ-2026-001", clientId: client._id, status: "planned", workflowStep: null, deletedAt: null, workflowHistory: [] });
  await col("tasks").insertOne({ companyId, projectId, title: "Ordre de réparation", status: "in_progress", workflowStep: "repairing", deletedAt: null });
}

async function state() {
  const [subscription, projectWorkflow, taskWorkflow, settings, field, project] = await Promise.all([
    col("companysubscriptions").findOne({ companyId }),
    col("workflowdefinitions").findOne({ companyId, entity: "project", isActive: true }),
    col("workflowdefinitions").findOne({ companyId, entity: "task" }),
    col("companysettings").findOne({ companyId }),
    col("customfielddefinitions").findOne({ companyId, key: "licence_plate" }),
    col("projects").findOne({ _id: projectId }),
  ]);
  return {
    hidden: [...((subscription?.hiddenModuleKeys as string[]) ?? [])].sort(),
    projectWorkflow: Boolean(projectWorkflow),
    taskWorkflowActive: Boolean(taskWorkflow?.isActive),
    projectTerm: (settings?.terminology as Record<string, { fr?: string }> | undefined)?.project?.fr ?? null,
    pattern: (settings?.numbering as { project?: { pattern?: string } } | undefined)?.project?.pattern ?? null,
    fieldArchived: Boolean(field?.archivedAt),
    step: (project?.workflowStep as string | null) ?? null,
    status: project?.status as string,
  };
}

beforeAll(startMongo);
afterAll(stopMongo);
beforeEach(async () => {
  await clearDb();
  A = await seedGarageTenant("Garage Oliveira");
  companyId = new mongoose.Types.ObjectId(String(A.companyId));
  await makeLegacy();
});

describe("garage legacy alignment migration", () => {
  it("dry run → apply → idempotent → rollback → apply again", async () => {
    const legacy = await state();
    expect(legacy).toMatchObject({ hidden: ["aiTenderImport", "construction"], projectWorkflow: false, taskWorkflowActive: true, projectTerm: "Dossier véhicule", pattern: "PRJ-{YYYY}-{SEQ:3}", fieldArchived: false, step: null, status: "planned" });

    const dry = await runGarageLegacyAlignment({ mode: "dry-run", reportDir });
    expect(dry.report.counts.changed).toBe(1);
    expect(dry.report.changes[0].projects[0].after.workflowStep).toBe("repairing");
    expect(await state()).toEqual(legacy);

    const applied = await runGarageLegacyAlignment({ mode: "apply", backupPath, reportDir });
    expect(applied.report.counts.changed).toBe(1);
    const aligned = await state();
    expect(aligned).toMatchObject({ projectWorkflow: true, taskWorkflowActive: false, projectTerm: null, pattern: "OR-{YYYY}-{SEQ:3}", fieldArchived: true, step: "repairing", status: "in_progress" });
    expect(aligned.hidden).not.toContain("construction");

    const again = await runGarageLegacyAlignment({ mode: "dry-run", reportDir });
    expect(again.report.counts).toMatchObject({ changed: 0, upToDate: 1 });

    const rolledBack = await runGarageLegacyAlignment({ mode: "rollback", rollbackReportPath: applied.reportPath, reportDir });
    expect(rolledBack.report.rollback?.restored).toBe(1);
    expect(await state()).toEqual(legacy);

    await runGarageLegacyAlignment({ mode: "apply", backupPath, reportDir });
    expect(await state()).toEqual(aligned);
  });

  it("refuses to apply without a backup path", async () => {
    await expect(runGarageLegacyAlignment({ mode: "apply", reportDir })).rejects.toThrow(/backup-path/);
  });
});
