/**
 * Garages (automotive requirements §7): brings the repair-order workflow of existing garages to the 11 steps of the
 * template (scheduled, received, diagnosis, waiting for customer approval, waiting for insurance, waiting for parts,
 * repairing, quality control, ready, delivered, closed; "cancelled" is the project status). Applying a template never
 * changes an active workflow, so garages created before the change keep the 7 first steps without this migration.
 *
 * Only a workflow that still has exactly the first garage steps (same keys, any labels) is changed: a garage that
 * edited its steps keeps them (reported as "customized"). Existing steps keep their label and colour, except
 * "quote_sent" when it still reads "Quote sent" / "Devis envoyé" (now "Waiting for customer approval"). Missing steps,
 * transitions and manager notifications are added; nothing is removed. Repair orders keep their step: no key changes.
 *
 * Safety protocol (same as 20261211-project-steps.ts):
 *   1. prints the target DB host; refuses a production host unless --i-know-this-is-production (human only),
 *   2. dry run by default; --apply writes (requires --backup-path <existing path>),
 *   3. idempotent (a second run finds nothing to change),
 *   4. writes a JSON report to exports/migrations/garage-repair-order-steps-<timestamp>.json,
 *   5. --rollback <report.json> puts every listed workflow back as it was (unless it changed since).
 *
 *   npm run migrate:garage-steps                                  # dry run (report only)
 *   npm run migrate:garage-steps -- --apply --backup-path <dir>   # write
 *   npm run migrate:garage-steps -- --rollback <report.json>      # undo an apply
 */
import { existsSync, promises as fs } from "fs";
import path from "path";

import dotenv from "dotenv";
import mongoose from "mongoose";

import { validateDefinition } from "@/lib/workflows/engine";
import type { WorkflowAutomationLike, WorkflowStepLike, WorkflowTransitionLike } from "@/lib/workflows/constants";
import { GARAGE_REPAIR_ORDER_EXTRA_TRANSITIONS, GARAGE_REPAIR_ORDER_STEPS } from "@/scripts/seed-industry-templates";
import { dbHostOf, isProductionUri } from "@/scripts/migrations/20261130-backfill-company-id";

export const MIGRATION_NAME = "garage-repair-order-steps";

type Mode = "dry-run" | "apply" | "rollback";

/** The steps of the first garage template: a workflow with exactly these keys was never customised. */
export const LEGACY_GARAGE_STEP_KEYS = ["received", "diagnosis", "quote_sent", "waiting_parts", "repairing", "ready", "delivered"] as const;
const LEGACY_QUOTE_SENT_LABELS = new Set(["quote sent", "devis envoyé"]);
const NOTIFIED_STEPS = ["quote_sent", "waiting_parts", "quality_control", "ready"];

export type WorkflowShape = {
  steps: WorkflowStepLike[];
  transitions: WorkflowTransitionLike[];
  automations: WorkflowAutomationLike[];
};

export type GarageStepsPlan = { action: "update"; after: WorkflowShape } | { action: "skip"; reason: "upToDate" | "customized" | "invalid" };

/** Pure: what the migration does to one active project workflow. */
export function planGarageSteps(before: WorkflowShape): GarageStepsPlan {
  const keys = new Set(before.steps.map((step) => step.key));
  const target = GARAGE_REPAIR_ORDER_STEPS.map(([key]) => key);
  if (target.every((key) => keys.has(key))) return { action: "skip", reason: "upToDate" };
  if (keys.size !== LEGACY_GARAGE_STEP_KEYS.length || !LEGACY_GARAGE_STEP_KEYS.every((key) => keys.has(key))) return { action: "skip", reason: "customized" };

  const existing = new Map(before.steps.map((step) => [step.key, step]));
  const steps: WorkflowStepLike[] = GARAGE_REPAIR_ORDER_STEPS.map(([key, en, fr, color], order) => {
    const current = existing.get(key);
    const keepLabel = current && !(key === "quote_sent" && [current.label?.en, current.label?.fr].some((label) => LEGACY_QUOTE_SENT_LABELS.has(String(label ?? "").trim().toLowerCase())));
    return {
      key,
      label: keepLabel ? current!.label : { en, fr },
      color: current?.color ?? color,
      order,
      isInitial: order === 0,
      isFinal: order === GARAGE_REPAIR_ORDER_STEPS.length - 1,
    };
  });

  const edge = (transition: { from: string; to: string }) => `${transition.from}→${transition.to}`;
  const finals = new Set(steps.filter((step) => step.isFinal).map((step) => step.key));
  // Old transitions stay (with their roles and comment rules), unless they now leave the final step.
  const transitions: WorkflowTransitionLike[] = before.transitions.filter((transition) => !finals.has(transition.from));
  const seen = new Set(transitions.map(edge));
  const wanted = [...target.slice(1).map((to, index) => ({ from: target[index], to })), ...GARAGE_REPAIR_ORDER_EXTRA_TRANSITIONS.map(([from, to]) => ({ from, to }))];
  for (const transition of wanted) {
    if (seen.has(edge(transition))) continue;
    seen.add(edge(transition));
    transitions.push(transition);
  }

  const automations = [...before.automations];
  for (const step of NOTIFIED_STEPS) {
    const has = automations.some((automation) => automation.trigger?.onEnterStep === step && automation.action?.type === "notify_roles");
    if (!has) automations.push({ trigger: { onEnterStep: step }, action: { type: "notify_roles", roles: ["administrator", "manager"] }, isActive: true });
  }

  const after = { steps, transitions, automations };
  if (!validateDefinition({ entity: "project", name: { en: "Repair order", fr: "Ordre de réparation" }, ...after }).ok) return { action: "skip", reason: "invalid" };
  return { action: "update", after };
}

export type GarageStepsChange = { workflowId: string; companyId: string; before: WorkflowShape; after: WorkflowShape };
export type GarageStepsReport = {
  migration: typeof MIGRATION_NAME;
  mode: Mode;
  startedAt: string;
  durationMs: number;
  dbHost: string;
  backupPath: string | null;
  counts: { workflows: number; changed: number; upToDate: number; customized: number; invalid: number };
  changes: GarageStepsChange[];
  skipped: Array<{ workflowId: string; companyId: string; reason: string }>;
  rollback?: { sourceReport: string; restored: number };
  message: string;
};

export async function runGarageSteps(options: {
  mode: Mode;
  backupPath?: string | null;
  rollbackReportPath?: string | null;
  reportDir?: string;
  dbHost?: string;
}): Promise<{ report: GarageStepsReport; reportPath: string }> {
  const db = mongoose.connection.db;
  if (!db) throw new Error("Database connection is not ready");
  const started = Date.now();
  const reportDir = options.reportDir ?? path.join(process.cwd(), "exports", "migrations");
  const workflows = db.collection("workflowdefinitions");
  const base = { migration: MIGRATION_NAME, mode: options.mode, startedAt: new Date(started).toISOString(), dbHost: options.dbHost ?? "unknown" } as const;
  const emptyCounts = { workflows: 0, changed: 0, upToDate: 0, customized: 0, invalid: 0 };

  if (options.mode === "rollback") {
    if (!options.rollbackReportPath) throw new Error("--rollback requires a report file");
    const source = JSON.parse(await fs.readFile(options.rollbackReportPath, "utf8")) as GarageStepsReport;
    if (source.migration !== MIGRATION_NAME || source.mode !== "apply") throw new Error("--rollback needs the report of an --apply run of this migration");
    let restored = 0;
    for (const change of source.changes) {
      const result = await workflows.updateOne(
        { _id: new mongoose.Types.ObjectId(change.workflowId), companyId: new mongoose.Types.ObjectId(change.companyId), "steps.key": { $all: change.after.steps.map((step) => step.key) } },
        { $set: { steps: change.before.steps, transitions: change.before.transitions, automations: change.before.automations } }
      );
      restored += result.modifiedCount;
    }
    return finish({ ...base, durationMs: Date.now() - started, backupPath: source.backupPath, counts: emptyCounts, changes: [], skipped: [], rollback: { sourceReport: options.rollbackReportPath, restored }, message: `Rollback applied: ${restored} of ${source.changes.length} workflows restored.` }, reportDir);
  }

  const apply = options.mode === "apply";
  if (apply) {
    if (!options.backupPath) throw new Error("--apply requires --backup-path <path> (run npm run export:mongodb-json first)");
    if (!existsSync(options.backupPath)) throw new Error(`Backup path does not exist: ${options.backupPath}`);
  }

  // Garages: companies of the "garage" trade, or that applied the garage template (any version).
  const garageIds = (await db.collection("companies").find({ $or: [{ industryKey: "garage" }, { "appliedTemplates.key": "garage" }] }, { projection: { _id: 1 } }).toArray()).map((company) => company._id);
  const counts = { ...emptyCounts };
  const changes: GarageStepsChange[] = [];
  const skipped: GarageStepsReport["skipped"] = [];
  for await (const definition of workflows.find({ entity: "project", isActive: true, companyId: { $in: garageIds } })) {
    counts.workflows += 1;
    const before: WorkflowShape = {
      steps: (definition.steps ?? []) as WorkflowStepLike[],
      transitions: (definition.transitions ?? []) as WorkflowTransitionLike[],
      automations: (definition.automations ?? []) as WorkflowAutomationLike[],
    };
    const plan = planGarageSteps(before);
    if (plan.action === "skip") {
      counts[plan.reason] += 1;
      skipped.push({ workflowId: String(definition._id), companyId: String(definition.companyId), reason: plan.reason });
      continue;
    }
    if (apply) {
      const result = await workflows.updateOne(
        { _id: definition._id, companyId: definition.companyId, "steps.key": { $all: [...LEGACY_GARAGE_STEP_KEYS] }, steps: { $size: LEGACY_GARAGE_STEP_KEYS.length } },
        { $set: plan.after }
      );
      if (result.modifiedCount !== 1) continue;
    }
    counts.changed += 1;
    changes.push({ workflowId: String(definition._id), companyId: String(definition.companyId), before, after: plan.after });
  }

  return finish(
    {
      ...base,
      durationMs: Date.now() - started,
      backupPath: options.backupPath ?? null,
      counts,
      changes,
      skipped,
      message: apply ? "Applied." : "Dry run: nothing was written (the list shows what --apply would change).",
    },
    reportDir
  );
}

async function finish(report: GarageStepsReport, reportDir: string) {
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
    const { report, reportPath } = await runGarageSteps({ mode, backupPath: argValue(argv, "--backup-path"), rollbackReportPath, dbHost: host });
    for (const change of report.changes.slice(0, 100)) console.log(`  workflow ${change.workflowId} (company ${change.companyId}): ${change.before.steps.length} → ${change.after.steps.length} steps`);
    const c = report.counts;
    console.log(`[${MIGRATION_NAME}] workflows ${c.workflows} · ${mode === "apply" ? "changed" : "would change"} ${c.changed} · up to date ${c.upToDate} · customized ${c.customized} · invalid ${c.invalid}`);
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

if (process.argv[1] && /20261217-garage-repair-order-steps\.ts$/.test(process.argv[1])) void main();
