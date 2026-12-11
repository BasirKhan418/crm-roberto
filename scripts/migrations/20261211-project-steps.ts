/**
 * Brings the two fields a project used to move separately back together, in every company whose trade has project steps:
 * Project.workflowStep (what people now see and move) and Project.status (what the planning, the reminders and the
 * dashboards read). Neither goes backwards: whichever is further ahead wins (lib/projects/step-status.ts). Projects on
 * hold, cancelled or deleted are left alone, and so is every company without project steps.
 *
 * Safety protocol:
 *   1. prints the target DB host; refuses a production host unless --i-know-this-is-production (human only),
 *   2. dry run by default; --apply writes (requires --backup-path <existing path>),
 *   3. idempotent (a second run finds nothing to change),
 *   4. writes a JSON report to exports/migrations/project-steps-<timestamp>.json,
 *   5. --rollback <report.json> puts every listed project back as it was (unless it has moved since).
 *
 *   npm run migrate:project-steps                                  # dry run (report only)
 *   npm run migrate:project-steps -- --apply --backup-path <dir>   # write
 *   npm run migrate:project-steps -- --rollback <report.json>      # undo an apply
 */
import { existsSync, promises as fs } from "fs";
import path from "path";

import dotenv from "dotenv";
import mongoose from "mongoose";

import { alignStepAndStatus } from "@/lib/projects/step-status";
import type { ProjectStatusValue } from "@/lib/projects/status";
import type { WorkflowStepLike } from "@/lib/workflows/constants";
import { dbHostOf, isProductionUri } from "@/scripts/migrations/20261130-backfill-company-id";

export const MIGRATION_NAME = "project-steps";

type Mode = "dry-run" | "apply" | "rollback";
type State = { status: ProjectStatusValue; workflowStep: string | null };
export type ProjectStepChange = { projectId: string; companyId: string; number: string | null; before: State; after: State };
export type ProjectStepsReport = {
  migration: typeof MIGRATION_NAME;
  mode: Mode;
  startedAt: string;
  durationMs: number;
  dbHost: string;
  backupPath: string | null;
  counts: { companiesWithSteps: number; projects: number; changed: number };
  changes: ProjectStepChange[];
  rollback?: { sourceReport: string; restored: number };
  message: string;
};

export async function runProjectSteps(options: {
  mode: Mode;
  backupPath?: string | null;
  rollbackReportPath?: string | null;
  reportDir?: string;
  dbHost?: string;
}): Promise<{ report: ProjectStepsReport; reportPath: string }> {
  const db = mongoose.connection.db;
  if (!db) throw new Error("Database connection is not ready");
  const started = Date.now();
  const reportDir = options.reportDir ?? path.join(process.cwd(), "exports", "migrations");
  const projects = db.collection("projects");
  const base = { migration: MIGRATION_NAME, mode: options.mode, startedAt: new Date(started).toISOString(), dbHost: options.dbHost ?? "unknown" } as const;

  if (options.mode === "rollback") {
    if (!options.rollbackReportPath) throw new Error("--rollback requires a report file");
    const source = JSON.parse(await fs.readFile(options.rollbackReportPath, "utf8")) as ProjectStepsReport;
    if (source.migration !== MIGRATION_NAME || source.mode !== "apply") throw new Error("--rollback needs the report of an --apply run of this migration");
    let restored = 0;
    for (const change of source.changes) {
      const result = await projects.updateOne(
        { _id: new mongoose.Types.ObjectId(change.projectId), companyId: new mongoose.Types.ObjectId(change.companyId), status: change.after.status, workflowStep: change.after.workflowStep },
        { $set: { status: change.before.status, workflowStep: change.before.workflowStep } }
      );
      restored += result.modifiedCount;
    }
    return finish({ ...base, durationMs: Date.now() - started, backupPath: source.backupPath, counts: { companiesWithSteps: 0, projects: 0, changed: 0 }, changes: [], rollback: { sourceReport: options.rollbackReportPath, restored }, message: `Rollback applied: ${restored} of ${source.changes.length} projects restored.` }, reportDir);
  }

  const apply = options.mode === "apply";
  if (apply) {
    if (!options.backupPath) throw new Error("--apply requires --backup-path <path> (run npm run export:mongodb-json first)");
    if (!existsSync(options.backupPath)) throw new Error(`Backup path does not exist: ${options.backupPath}`);
  }

  const definitions = await db.collection("workflowdefinitions").find({ entity: "project", isActive: true }).toArray();
  const changes: ProjectStepChange[] = [];
  let scanned = 0;
  for (const definition of definitions) {
    const steps = (definition.steps ?? []) as WorkflowStepLike[];
    for await (const project of projects.find({ companyId: definition.companyId, deletedAt: null }, { projection: { _id: 1, number: 1, status: 1, workflowStep: 1 } })) {
      scanned += 1;
      const before: State = { status: project.status as ProjectStatusValue, workflowStep: (project.workflowStep as string | null | undefined) ?? null };
      const after = alignStepAndStatus({ steps }, before);
      if (!after) continue;
      if (apply) {
        const result = await projects.updateOne({ _id: project._id, companyId: definition.companyId, status: before.status, workflowStep: before.workflowStep }, { $set: after });
        if (result.modifiedCount !== 1) continue;
      }
      changes.push({ projectId: String(project._id), companyId: String(definition.companyId), number: (project.number as string | null) ?? null, before, after });
    }
  }

  return finish(
    {
      ...base,
      durationMs: Date.now() - started,
      backupPath: options.backupPath ?? null,
      counts: { companiesWithSteps: definitions.length, projects: scanned, changed: changes.length },
      changes,
      message: apply ? "Applied." : "Dry run: nothing was written (the list shows what --apply would change).",
    },
    reportDir
  );
}

async function finish(report: ProjectStepsReport, reportDir: string) {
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
    const { report, reportPath } = await runProjectSteps({ mode, backupPath: argValue(argv, "--backup-path"), rollbackReportPath, dbHost: host });
    for (const change of report.changes.slice(0, 100)) {
      console.log(`  ${change.number ?? change.projectId}: ${change.before.workflowStep ?? "-"} / ${change.before.status} → ${change.after.workflowStep} / ${change.after.status}`);
    }
    console.log(`[${MIGRATION_NAME}] companies with steps ${report.counts.companiesWithSteps} · projects ${report.counts.projects} · ${mode === "apply" ? "changed" : "would change"} ${report.counts.changed}`);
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

if (process.argv[1] && /20261211-project-steps\.ts$/.test(process.argv[1])) void main();
