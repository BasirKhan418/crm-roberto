/**
 * Garage QA report 18 Dec 2026 (G1, G10, RG4, FG2): brings the garages created with the FIRST garage template (before
 * 16 Dec 2026) to the current garage setup, where the project IS the repair order.
 *
 * A garage of the first template has:
 *   - the construction family hidden (the template did not list "construction"): reception, repair tracking, quality
 *     control & delivery, claims, photos and parts were hidden;
 *   - no project workflow, but a TASK workflow (received → diagnosis → waiting_parts → repairing → ready);
 *   - the terms project = "Vehicle file / Dossier véhicule", task = "Repair order / Ordre de réparation";
 *   - the default project numbering "PRJ-{YYYY}-{SEQ:3}".
 *
 * For each garage, the migration:
 *   1. re-aligns the hidden modules with the current template (only "aiTenderImport" stays hidden for a field-service
 *      trade; other choices of the company are kept),
 *   2. installs the 11-step repair-order workflow on the project when the company has no active project workflow,
 *   3. puts each live repair order on the step that matches what already happened (its tasks' old step, its signed
 *      reception / delivery reports, its status), only forward, and its status follows the step,
 *   4. deactivates the first template's task workflow (exactly its 5 keys; tasks keep their status and stored step),
 *   5. removes the first template's terms when the company still has them unchanged (the current template's terms
 *      "Ordre de réparation" / "Tâche atelier" then apply),
 *   6. switches the project numbering from the default "PRJ-{YYYY}-{SEQ:3}" to "OR-{YYYY}-{SEQ:3}" (existing numbers
 *      are kept; the yearly sequence continues),
 *   7. archives the first template's vehicle fields on the project (plate, VIN, make & model, mileage, first
 *      registration: RG3): the repair order now carries the vehicle itself. Values already saved are kept and come
 *      back if a field is restored.
 *
 * Safety protocol (same as 20261217-garage-repair-order-steps.ts):
 *   1. prints the target DB host; refuses a production host unless --i-know-this-is-production (human only),
 *   2. dry run by default; --apply writes (requires --backup-path <existing path>),
 *   3. idempotent (a second run finds nothing to change),
 *   4. writes a JSON report to exports/migrations/garage-legacy-alignment-<timestamp>.json,
 *   5. --rollback <report.json> puts every company back as it was.
 *
 *   npm run migrate:garage-legacy                                  # dry run (report only)
 *   npm run migrate:garage-legacy -- --apply --backup-path <dir>   # write
 *   npm run migrate:garage-legacy -- --rollback <report.json>      # undo an apply
 */
import { existsSync, promises as fs } from "fs";
import path from "path";

import dotenv from "dotenv";
import mongoose from "mongoose";

import { hiddenModulesAfterIndustry } from "@/lib/industry/modules";
import { GARAGE_PROJECT_NUMBERING_PATTERN } from "@/lib/numbering/pattern";
import { statusForStep } from "@/lib/projects/step-status";
import type { ProjectStatusValue } from "@/lib/projects/status";
import { validateDefinition } from "@/lib/workflows/engine";
import type { WorkflowAutomationLike, WorkflowStepLike, WorkflowTransitionLike } from "@/lib/workflows/constants";
import { GARAGE_REPAIR_ORDER_EXTRA_TRANSITIONS, GARAGE_REPAIR_ORDER_STEPS } from "@/scripts/seed-industry-templates";
import { dbHostOf, isProductionUri } from "@/scripts/migrations/20261130-backfill-company-id";

export const MIGRATION_NAME = "garage-legacy-alignment";

type Mode = "dry-run" | "apply" | "rollback";
type ObjectId = mongoose.Types.ObjectId;
type Label = { en?: string | null; fr?: string | null };

/** The task workflow of the first garage template: a workflow with exactly these keys was never customised. */
export const LEGACY_TASK_STEP_KEYS = ["received", "diagnosis", "waiting_parts", "repairing", "ready"] as const;
/** The terms of the first garage template. */
export const LEGACY_TERMS: Record<string, Label> = {
  project: { en: "Vehicle file", fr: "Dossier véhicule" },
  projects: { en: "Vehicle files", fr: "Dossiers véhicules" },
  task: { en: "Repair order", fr: "Ordre de réparation" },
  tasks: { en: "Repair orders", fr: "Ordres de réparation" },
};
export const LEGACY_PROJECT_NUMBERING_PATTERN = "PRJ-{YYYY}-{SEQ:3}";
/** The first template's project custom fields that repeat the vehicle (RG3). */
export const LEGACY_VEHICLE_FIELD_KEYS = ["licence_plate", "vin", "make_model", "mileage_km", "first_registration"] as const;
const NOTIFIED_STEPS = ["quote_sent", "waiting_parts", "quality_control", "ready"];

/** The current repair-order workflow (scripts/seed-industry-templates.ts, garage). Pure. */
export function repairOrderWorkflow(): { steps: WorkflowStepLike[]; transitions: WorkflowTransitionLike[]; automations: WorkflowAutomationLike[] } {
  const keys = GARAGE_REPAIR_ORDER_STEPS.map(([key]) => key);
  return {
    steps: GARAGE_REPAIR_ORDER_STEPS.map(([key, en, fr, color], order) => ({ key, label: { en, fr }, color, order, isInitial: order === 0, isFinal: order === keys.length - 1 })),
    transitions: [...keys.slice(1).map((to, index) => ({ from: keys[index], to })), ...GARAGE_REPAIR_ORDER_EXTRA_TRANSITIONS.map(([from, to]) => ({ from, to }))],
    automations: NOTIFIED_STEPS.map((step) => ({ trigger: { onEnterStep: step }, action: { type: "notify_roles", roles: ["administrator", "manager"] }, isActive: true })) as WorkflowAutomationLike[],
  };
}

const ORDER = new Map(GARAGE_REPAIR_ORDER_STEPS.map(([key], index) => [key, index]));

/**
 * Pure: the step a repair order reaches, the furthest of what already happened. null when nothing says more than the
 * first step and the order already has a step.
 */
export function targetStep(input: {
  currentStep: string | null;
  status: string;
  taskSteps: string[];
  receptionSigned: boolean;
  deliverySigned: boolean;
}): string | null {
  const candidates: string[] = [];
  if (input.currentStep && ORDER.has(input.currentStep)) candidates.push(input.currentStep);
  for (const step of input.taskSteps) if (ORDER.has(step)) candidates.push(step);
  if (input.receptionSigned) candidates.push("received");
  if (input.deliverySigned || input.status === "completed") candidates.push("delivered");
  if (input.status === "in_progress") candidates.push("repairing");
  if (candidates.length === 0) candidates.push("scheduled");
  const best = candidates.reduce((a, b) => ((ORDER.get(b) ?? 0) > (ORDER.get(a) ?? 0) ? b : a));
  return best === input.currentStep ? null : best;
}

const sameLabel = (a: Label | null | undefined, b: Label) => Boolean(a) && (a!.en ?? "") === (b.en ?? "") && (a!.fr ?? "") === (b.fr ?? "");

export type CompanyChange = {
  companyId: string;
  name: string;
  hidden: { before: string[]; after: string[] } | null;
  createdWorkflowId: string | null;
  deactivatedTaskWorkflowId: string | null;
  projects: Array<{ projectId: string; before: { workflowStep: string | null; status: string }; after: { workflowStep: string; status: string } }>;
  terms: { before: Record<string, Label>; removed: string[] } | null;
  numbering: { before: string; after: string } | null;
  archivedFieldIds?: string[];
};

export type AlignmentReport = {
  migration: typeof MIGRATION_NAME;
  mode: Mode;
  startedAt: string;
  durationMs: number;
  dbHost: string;
  backupPath: string | null;
  counts: { garages: number; changed: number; upToDate: number };
  changes: CompanyChange[];
  rollback?: { sourceReport: string; restored: number };
  message: string;
};

const asRecord = (value: unknown): Record<string, Label> => (value && typeof value === "object" ? (value as Record<string, Label>) : {});

export async function runGarageLegacyAlignment(options: {
  mode: Mode;
  backupPath?: string | null;
  rollbackReportPath?: string | null;
  reportDir?: string;
  dbHost?: string;
  now?: Date;
}): Promise<{ report: AlignmentReport; reportPath: string }> {
  const db = mongoose.connection.db;
  if (!db) throw new Error("Database connection is not ready");
  const started = Date.now();
  const now = options.now ?? new Date();
  const reportDir = options.reportDir ?? path.join(process.cwd(), "exports", "migrations");
  const base = { migration: MIGRATION_NAME, mode: options.mode, startedAt: new Date(started).toISOString(), dbHost: options.dbHost ?? "unknown" } as const;
  const companies = db.collection("companies");
  const subscriptions = db.collection("companysubscriptions");
  const workflows = db.collection("workflowdefinitions");
  const projects = db.collection("projects");
  const tasks = db.collection("tasks");
  const settings = db.collection("companysettings");
  const receptions = db.collection("vehiclereceptions");
  const completions = db.collection("completionreports");
  const customFields = db.collection("customfielddefinitions");

  if (options.mode === "rollback") {
    if (!options.rollbackReportPath) throw new Error("--rollback requires a report file");
    const source = JSON.parse(await fs.readFile(options.rollbackReportPath, "utf8")) as AlignmentReport;
    if (source.migration !== MIGRATION_NAME || source.mode !== "apply") throw new Error("--rollback needs the report of an --apply run of this migration");
    let restored = 0;
    for (const change of source.changes) {
      const companyId = new mongoose.Types.ObjectId(change.companyId);
      if (change.createdWorkflowId) await workflows.deleteOne({ _id: new mongoose.Types.ObjectId(change.createdWorkflowId), companyId });
      if (change.deactivatedTaskWorkflowId) await workflows.updateOne({ _id: new mongoose.Types.ObjectId(change.deactivatedTaskWorkflowId), companyId }, { $set: { isActive: true } });
      if (change.hidden) await subscriptions.updateOne({ companyId }, { $set: { hiddenModuleKeys: change.hidden.before } });
      for (const project of change.projects) {
        await projects.updateOne(
          { _id: new mongoose.Types.ObjectId(project.projectId), companyId, workflowStep: project.after.workflowStep },
          { $set: { workflowStep: project.before.workflowStep, status: project.before.status }, $pull: { workflowHistory: { comment: MIGRATION_COMMENT } } } as never
        );
      }
      if (change.terms) {
        const set: Record<string, unknown> = {};
        for (const key of change.terms.removed) set[`terminology.${key}`] = change.terms.before[key];
        if (Object.keys(set).length) await settings.updateOne({ companyId }, { $set: set });
      }
      if (change.numbering) await settings.updateOne({ companyId }, { $set: { "numbering.project.pattern": change.numbering.before } });
      if (change.archivedFieldIds?.length) {
        await customFields.updateMany({ _id: { $in: change.archivedFieldIds.map((id) => new mongoose.Types.ObjectId(id)) }, companyId }, { $set: { archivedAt: null } });
      }
      restored += 1;
    }
    return finish({ ...base, durationMs: Date.now() - started, backupPath: source.backupPath, counts: { garages: 0, changed: 0, upToDate: 0 }, changes: [], rollback: { sourceReport: options.rollbackReportPath, restored }, message: `Rollback applied: ${restored} of ${source.changes.length} companies restored.` }, reportDir);
  }

  const apply = options.mode === "apply";
  if (apply) {
    if (!options.backupPath) throw new Error("--apply requires --backup-path <path> (run npm run export:mongodb-json first)");
    if (!existsSync(options.backupPath)) throw new Error(`Backup path does not exist: ${options.backupPath}`);
  }

  const template = await db.collection("industrytemplates").findOne({ key: "garage" }, { projection: { moduleKeys: 1 } });
  const templateModules: string[] = (template?.moduleKeys as string[] | undefined) ?? [];
  const garages = await companies.find({ industryKey: "garage" }, { projection: { _id: 1, name: 1 } }).toArray();
  const counts = { garages: garages.length, changed: 0, upToDate: 0 };
  const changes: CompanyChange[] = [];

  for (const company of garages) {
    const companyId = company._id as ObjectId;
    const change: CompanyChange = { companyId: String(companyId), name: String(company.name ?? ""), hidden: null, createdWorkflowId: null, deactivatedTaskWorkflowId: null, projects: [], terms: null, numbering: null };

    // 1. hidden modules
    const subscription = await subscriptions.findOne({ companyId }, { projection: { hiddenModuleKeys: 1 } });
    if (subscription && templateModules.length > 0) {
      const before = [...((subscription.hiddenModuleKeys as string[] | undefined) ?? [])].sort();
      const after = hiddenModulesAfterIndustry(before, templateModules);
      if (JSON.stringify(before) !== JSON.stringify(after)) {
        change.hidden = { before, after };
        if (apply) {
          await subscriptions.updateOne(
            { companyId },
            { $set: { hiddenModuleKeys: after }, $push: { history: { at: now, by: null, action: "industry_modules", from: before, to: { industryKey: "garage", hidden: after, migration: MIGRATION_NAME } } } } as never
          );
        }
      }
    }

    // 2. repair-order workflow on the project
    const activeProjectWorkflow = await workflows.findOne({ companyId, entity: "project", isActive: true }, { projection: { steps: 1 } });
    const definition = repairOrderWorkflow();
    let projectSteps: WorkflowStepLike[] | null = (activeProjectWorkflow?.steps as WorkflowStepLike[] | undefined) ?? null;
    if (!activeProjectWorkflow) {
      if (!validateDefinition({ entity: "project", name: { en: "Repair order", fr: "Ordre de réparation" }, ...definition }).ok) throw new Error("The repair-order workflow is not valid");
      const _id = new mongoose.Types.ObjectId();
      change.createdWorkflowId = String(_id);
      projectSteps = definition.steps;
      if (apply) {
        await workflows.insertOne({ _id, companyId, entity: "project", name: { en: "Repair order", fr: "Ordre de réparation" }, isActive: true, ...definition, createdBy: null, updatedBy: null, createdAt: now, updatedAt: now });
      }
    }

    // 3. each live repair order on its step (only for the repair-order steps)
    const usesRepairOrderSteps = Boolean(projectSteps && GARAGE_REPAIR_ORDER_STEPS.every(([key]) => projectSteps!.some((step) => step.key === key)));
    const legacyTaskWorkflow = await workflows.findOne({ companyId, entity: "task", isActive: true }, { projection: { steps: 1 } });
    const legacyTaskKeys = ((legacyTaskWorkflow?.steps as Array<{ key: string }> | undefined) ?? []).map((step) => step.key);
    const isLegacyTaskWorkflow = legacyTaskKeys.length === LEGACY_TASK_STEP_KEYS.length && LEGACY_TASK_STEP_KEYS.every((key) => legacyTaskKeys.includes(key));
    if (usesRepairOrderSteps) {
      const def = { steps: projectSteps! };
      const rows = await projects.find({ companyId, deletedAt: null }, { projection: { _id: 1, workflowStep: 1, status: 1 } }).toArray();
      for (const row of rows) {
        const [taskRows, reception, delivery] = await Promise.all([
          isLegacyTaskWorkflow ? tasks.find({ companyId, projectId: row._id, workflowStep: { $ne: null } }, { projection: { workflowStep: 1 } }).toArray() : Promise.resolve([]),
          receptions.findOne({ companyId, projectId: row._id, status: "signed" }, { projection: { _id: 1 } }),
          completions.findOne({ companyId, projectId: row._id, status: "signed" }, { projection: { _id: 1 } }),
        ]);
        const currentStep = (row.workflowStep as string | null | undefined) ?? null;
        const status = String(row.status ?? "draft");
        const to = targetStep({ currentStep, status, taskSteps: taskRows.map((task) => String(task.workflowStep)), receptionSigned: Boolean(reception), deliverySigned: Boolean(delivery) });
        if (!to) continue;
        // On hold / cancelled orders keep their status; the others follow the step.
        const side = status === "on_hold" || status === "cancelled";
        const nextStatus = side ? status : ((statusForStep(def, to) as ProjectStatusValue | null) ?? status);
        change.projects.push({ projectId: String(row._id), before: { workflowStep: currentStep, status }, after: { workflowStep: to, status: nextStatus } });
        if (apply) {
          await projects.updateOne(
            { _id: row._id, companyId, workflowStep: currentStep, status },
            { $set: { workflowStep: to, status: nextStatus }, $push: { workflowHistory: { from: currentStep, to, by: null, at: now, comment: MIGRATION_COMMENT } } } as never
          );
        }
      }
    }

    // 4. the first template's task workflow
    if (legacyTaskWorkflow && isLegacyTaskWorkflow) {
      change.deactivatedTaskWorkflowId = String(legacyTaskWorkflow._id);
      if (apply) await workflows.updateOne({ _id: legacyTaskWorkflow._id, companyId }, { $set: { isActive: false, updatedAt: now } });
    }

    // 5. the first template's terms, 6. numbering
    const companySettings = await settings.findOne({ companyId }, { projection: { terminology: 1, "numbering.project.pattern": 1 } });
    if (companySettings) {
      const terminology = asRecord(companySettings.terminology);
      const removed = Object.entries(LEGACY_TERMS).filter(([key, label]) => sameLabel(terminology[key], label)).map(([key]) => key);
      if (removed.length > 0) {
        change.terms = { before: Object.fromEntries(removed.map((key) => [key, terminology[key]])), removed };
        if (apply) await settings.updateOne({ companyId }, { $unset: Object.fromEntries(removed.map((key) => [`terminology.${key}`, ""])) });
      }
      const pattern = (companySettings.numbering as { project?: { pattern?: string } } | undefined)?.project?.pattern ?? LEGACY_PROJECT_NUMBERING_PATTERN;
      if (pattern === LEGACY_PROJECT_NUMBERING_PATTERN) {
        change.numbering = { before: pattern, after: GARAGE_PROJECT_NUMBERING_PATTERN };
        if (apply) await settings.updateOne({ companyId }, { $set: { "numbering.project.pattern": GARAGE_PROJECT_NUMBERING_PATTERN } });
      }
    }

    // 7. the first template's vehicle fields on the project
    const legacyFields = await customFields.find({ companyId, entity: "project", key: { $in: [...LEGACY_VEHICLE_FIELD_KEYS] }, archivedAt: null }, { projection: { _id: 1 } }).toArray();
    if (legacyFields.length > 0) {
      change.archivedFieldIds = legacyFields.map((row) => String(row._id));
      if (apply) await customFields.updateMany({ _id: { $in: legacyFields.map((row) => row._id) }, companyId }, { $set: { archivedAt: now } });
    }

    const changed = Boolean(change.hidden || change.createdWorkflowId || change.deactivatedTaskWorkflowId || change.projects.length || change.terms || change.numbering || change.archivedFieldIds?.length);
    if (changed) {
      counts.changed += 1;
      changes.push(change);
    } else {
      counts.upToDate += 1;
    }
  }

  return finish(
    { ...base, durationMs: Date.now() - started, backupPath: options.backupPath ?? null, counts, changes, message: apply ? "Applied. Entitlement caches expire on their own (a few minutes); users see the change at their next page load." : "Dry run: nothing was written (the list shows what --apply would change)." },
    reportDir
  );
}

const MIGRATION_COMMENT = "Migration : alignement sur le modèle garage actuel / garage setup alignment";

async function finish(report: AlignmentReport, reportDir: string) {
  await fs.mkdir(reportDir, { recursive: true });
  const suffix = report.mode === "apply" ? "" : `-${report.mode}`;
  const reportPath = path.join(reportDir, `${MIGRATION_NAME}-${report.startedAt.replace(/[:.]/g, "-")}${suffix}.json`);
  await fs.writeFile(reportPath, `${JSON.stringify(report, null, 2)}\n`);
  return { report, reportPath };
}

function argValue(argv: string[], flag: string): string | null {
  const index = argv.indexOf(flag);
  return index >= 0 && argv[index + 1] && !argv[index + 1].startsWith("--") ? argv[index + 1] : null;
}

async function main() {
  dotenv.config({ path: ".env.local" });
  dotenv.config();
  const argv = process.argv.slice(2);
  const uri = process.env.MONGO_URI || "";
  if (!uri) {
    console.error("MONGO_URI is not set in .env or .env.local");
    process.exit(1);
  }
  const host = dbHostOf(uri);
  const rollbackReportPath = argValue(argv, "--rollback");
  const mode: Mode = rollbackReportPath ? "rollback" : argv.includes("--apply") ? "apply" : "dry-run";
  console.log(`[${MIGRATION_NAME}] target DB host: ${host} · mode: ${mode}`);
  if (isProductionUri(uri) && !argv.includes("--i-know-this-is-production")) {
    console.error(`[${MIGRATION_NAME}] Refusing to run against a production host (${host}). Pass --i-know-this-is-production (human only).`);
    process.exit(1);
  }
  await mongoose.connect(uri);
  try {
    const { report, reportPath } = await runGarageLegacyAlignment({ mode, backupPath: argValue(argv, "--backup-path"), rollbackReportPath, dbHost: host });
    for (const change of report.changes) {
      console.log(
        `  ${change.name} (${change.companyId}): hidden ${change.hidden ? `${change.hidden.before.join(",")} → ${change.hidden.after.join(",")}` : "unchanged"} · project workflow ${change.createdWorkflowId ? "installed" : "kept"} · task workflow ${change.deactivatedTaskWorkflowId ? "deactivated" : "kept"} · orders moved ${change.projects.length} · terms ${change.terms ? change.terms.removed.join(",") : "kept"} · numbering ${change.numbering ? change.numbering.after : "kept"} · vehicle fields archived ${change.archivedFieldIds?.length ?? 0}`
      );
    }
    const c = report.counts;
    console.log(`[${MIGRATION_NAME}] garages ${c.garages} · ${mode === "apply" ? "changed" : "would change"} ${c.changed} · up to date ${c.upToDate}`);
    console.log(`[${MIGRATION_NAME}] ${report.message}`);
    console.log(`[${MIGRATION_NAME}] report: ${path.relative(process.cwd(), reportPath)}`);
    await mongoose.disconnect();
    process.exit(0);
  } catch (error) {
    console.error(`[${MIGRATION_NAME}] failed:`, error instanceof Error ? error.message : error);
    await mongoose.disconnect().catch(() => undefined);
    process.exit(1);
  }
}

if (process.argv[1] && /20261219-garage-legacy-alignment\.ts$/.test(process.argv[1])) void main();
