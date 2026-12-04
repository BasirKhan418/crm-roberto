/**
 * M09/B3: legacy Company.featureFlags → CompanySubscription (00-GROUND-RULES.md §9, M07 invoice-kind pattern).
 *
 * For every non-deleted company WITHOUT a CompanySubscription, creates one: source "manual", status mirroring
 * Company.status (suspended → "suspended"), planKey null, billingCycle "custom", and one EXPLICIT override per
 * COMPANY_FEATURE_KEYS entry (enabled = the normalized legacy value, reason "migrated from featureFlags"), so the
 * resolved featureFlags are identical to today. Pilot companies (--pilot-slugs a,b,c,d: APPLUX, ZENITH, Faya Meubles
 * Marques, AC Création) additionally get the construction override enabled.
 * Company.featureFlags is never modified or deleted (rollback path; companies without a subscription keep resolving
 * to it, M09-D4).
 *
 * Verification (always, also in a dry run, BEFORE any write): for every company the migration would create a
 * subscription for, resolveEntitlements(company, planned subscription, plan null, DB module definitions) must give
 * EXACTLY the legacy flags (all 14 keys; pilots: construction true) — suspension is compared as if active (the flags
 * a suspended company keeps). Any difference → the report lists `mismatches`, NOTHING is written, exit code 2.
 * Companies that already have a subscription are skipped (idempotent) and reported in `existing`.
 *
 * Safety protocol:
 *   1. prints the target DB host; refuses a production host unless --i-know-this-is-production,
 *   2. dry run by default; --apply writes (requires --backup-path <existing path>),
 *   3. idempotent (a second --apply creates 0),
 *   4. writes a JSON report to exports/migrations/feature-flags-to-subscriptions-<timestamp>.json (created ids),
 *   5. --rollback <report.json> deletes exactly the subscriptions that report created,
 *   6. run `npm run export:mongodb-json` (or mongodump) BEFORE --apply and pass its path.
 *
 *   npm run migrate:subscriptions                                                  # dry run (report only)
 *   npm run migrate:subscriptions -- --apply --backup-path <dir> [--pilot-slugs a,b,c,d]
 *   npm run migrate:subscriptions -- --rollback <report.json>
 */
import { existsSync, promises as fs } from "fs";
import path from "path";

import dotenv from "dotenv";
import mongoose from "mongoose";

import Company from "@/db/models/Company";
import CompanySubscription from "@/db/models/CompanySubscription";
import ModuleDefinition from "@/db/models/ModuleDefinition";
import { legacySubscriptionOverrides, MIGRATED_REASON } from "@/db/repository/legacy-flag-overrides";
import { COMPANY_FEATURE_KEYS, normalizeCompanyFeatureFlags, type CompanyFeatureFlags, type CompanyFeatureKey } from "@/lib/company-feature-keys";
import { invalidateEntitlements } from "@/lib/modules/entitlements";
import { resolveEntitlements, type ModuleDefinitionInput, type SubscriptionInput } from "@/lib/modules/resolve-entitlements";
import { dbHostOf, isProductionUri } from "@/scripts/migrations/20261130-backfill-company-id";

export const MIGRATION_NAME = "feature-flags-to-subscriptions";
export const PILOT_REASON = "pilot company (migration --pilot-slugs)";

type Mode = "dry-run" | "apply" | "rollback";
type ObjectId = mongoose.Types.ObjectId;

export type Mismatch = { companyId: string; slug: string | null; key: CompanyFeatureKey; expected: boolean; resolved: boolean };

export type FeatureFlagsMigrationReport = {
  migration: typeof MIGRATION_NAME;
  mode: Mode;
  startedAt: string;
  durationMs: number;
  dbHost: string;
  backupPath: string | null;
  pilotSlugs: string[];
  counts: { companies: number; deleted: number; existing: number; toCreate: number; created: number; pilots: number; mismatches: number };
  /** Companies that already had a subscription (skipped). */
  existing: string[];
  /** apply: the subscriptions this run created (rollback deletes exactly these). */
  created: Array<{ subscriptionId: string; companyId: string; slug: string | null; pilot: boolean }>;
  /** Pilot slugs that matched no company. */
  unknownPilotSlugs: string[];
  mismatches: Mismatch[];
  rollback?: { sourceReport: string; deleted: number };
  message: string;
};

export type RunOptions = {
  mode: Mode;
  backupPath?: string | null;
  rollbackReportPath?: string | null;
  reportDir?: string;
  dbHost?: string;
  pilotSlugs?: string[];
  now?: Date;
};

export type RunResult = { report: FeatureFlagsMigrationReport; reportPath: string; exitCode: 0 | 2 };

type CompanyRow = { _id: ObjectId; slug?: string | null; status?: string; deletedAt?: Date | null; featureFlags?: Partial<CompanyFeatureFlags> | null };

/** The subscription document the migration creates for one company. */
export function plannedSubscription(company: CompanyRow, params: { pilot: boolean; now: Date }) {
  const suspended = (company.status ?? "active") === "suspended";
  const overrides = legacySubscriptionOverrides(company.featureFlags, { reason: MIGRATED_REASON, setBy: null, setAt: params.now }).map((row) =>
    params.pilot && row.moduleKey === "construction" ? { ...row, enabled: true, reason: PILOT_REASON } : row
  );
  return {
    _id: new mongoose.Types.ObjectId(),
    companyId: company._id,
    planKey: null,
    billingCycle: "custom" as const,
    status: suspended ? ("suspended" as const) : ("active" as const),
    source: "manual" as const,
    addons: [],
    extraUsers: 0,
    extraStorageGb: 0,
    overrides,
    hiddenModuleKeys: [],
    graceDays: 14,
    suspendedAt: suspended ? params.now : null,
    history: [{ at: params.now, by: null, action: "migrated", from: { source: "featureFlags" }, to: { planKey: null, status: suspended ? "suspended" : "active", pilot: params.pilot } }],
  };
}

/** Legacy flags the company must keep (pilots: + construction). */
export function expectedFlags(company: CompanyRow, pilot: boolean): CompanyFeatureFlags {
  const legacy = normalizeCompanyFeatureFlags(company.featureFlags ?? null);
  return pilot ? { ...legacy, construction: true } : legacy;
}

/** Resolved flags of the company with the planned subscription (suspension compared as active). */
export function resolvedFlagsWith(company: CompanyRow, subscription: SubscriptionInput, moduleDefinitions: ModuleDefinitionInput[], now: Date): CompanyFeatureFlags | null {
  const resolved = resolveEntitlements({
    company: { id: String(company._id), status: "active", deletedAt: null, featureFlags: company.featureFlags ?? null },
    subscription: { ...subscription, status: "active" },
    plan: null,
    moduleDefinitions,
    now,
  });
  return resolved?.featureFlags ?? null;
}

export async function runFeatureFlagsToSubscriptions(options: RunOptions): Promise<RunResult> {
  if (!mongoose.connection.db) throw new Error("Database connection is not ready");
  const started = Date.now();
  const now = options.now ?? new Date();
  const reportDir = options.reportDir ?? path.join(process.cwd(), "exports", "migrations");

  if (options.mode === "rollback") return rollback(options, reportDir, started);
  if (options.mode === "apply") {
    if (!options.backupPath) throw new Error("--apply requires --backup-path <path> (run npm run export:mongodb-json first)");
    if (!existsSync(options.backupPath)) throw new Error(`Backup path does not exist: ${options.backupPath}`);
  }

  const pilotSlugs = [...new Set((options.pilotSlugs ?? []).map((slug) => slug.trim().toLowerCase()).filter(Boolean))];
  const [companies, subscriptions, moduleDefinitions] = await Promise.all([
    Company.find({}).select("_id slug status deletedAt featureFlags").sort({ _id: 1 }).lean<CompanyRow[]>(),
    CompanySubscription.find({}).select("companyId").lean<Array<{ companyId: ObjectId }>>(),
    ModuleDefinition.find({}).select("key category dependsOn visibility allowedCompanyIds isActive quota").lean<ModuleDefinitionInput[]>(),
  ]);
  const withSubscription = new Set(subscriptions.map((row) => String(row.companyId)));
  const live = companies.filter((company) => !company.deletedAt);
  const existing = live.filter((company) => withSubscription.has(String(company._id))).map((company) => String(company._id));
  const targets = live.filter((company) => !withSubscription.has(String(company._id)));
  const slugs = new Set(live.map((company) => (company.slug ?? "").toLowerCase()));

  const planned = targets.map((company) => {
    const pilot = pilotSlugs.includes((company.slug ?? "").toLowerCase());
    return { company, pilot, doc: plannedSubscription(company, { pilot, now }) };
  });

  // Verification (all 14 keys), always before writing.
  const mismatches: Mismatch[] = [];
  for (const { company, pilot, doc } of planned) {
    const expected = expectedFlags(company, pilot);
    const resolved = resolvedFlagsWith(company, doc as unknown as SubscriptionInput, moduleDefinitions, now);
    for (const key of COMPANY_FEATURE_KEYS) {
      const value = resolved?.[key] ?? false;
      if (value !== expected[key]) mismatches.push({ companyId: String(company._id), slug: company.slug ?? null, key, expected: expected[key], resolved: value });
    }
  }

  const created: FeatureFlagsMigrationReport["created"] = [];
  const apply = options.mode === "apply" && mismatches.length === 0;
  if (apply) {
    for (const { company, pilot, doc } of planned) {
      try {
        await CompanySubscription.create(doc);
        created.push({ subscriptionId: String(doc._id), companyId: String(company._id), slug: company.slug ?? null, pilot });
      } catch (error) {
        // A subscription created meanwhile (Super Admin, concurrent run): the unique companyId index keeps it.
        if ((error as { code?: unknown })?.code !== 11000) throw error;
      }
    }
    for (const row of created) await invalidateEntitlements(row.companyId);
  }

  const report: FeatureFlagsMigrationReport = {
    migration: MIGRATION_NAME,
    mode: options.mode,
    startedAt: new Date(started).toISOString(),
    durationMs: Date.now() - started,
    dbHost: options.dbHost ?? "unknown",
    backupPath: options.backupPath ?? null,
    pilotSlugs,
    counts: {
      companies: companies.length,
      deleted: companies.length - live.length,
      existing: existing.length,
      toCreate: planned.length,
      created: created.length,
      pilots: planned.filter((row) => row.pilot).length,
      mismatches: mismatches.length,
    },
    existing,
    created,
    unknownPilotSlugs: pilotSlugs.filter((slug) => !slugs.has(slug)),
    mismatches,
    message:
      mismatches.length > 0
        ? "Verification failed: resolved flags differ from the legacy flags (see mismatches). Nothing was written."
        : apply
          ? "Applied: every created subscription resolves to the company's legacy flags."
          : "Dry run: nothing was written (toCreate shows what --apply would create; verification passed).",
  };
  const reportPath = await writeReport(reportDir, report);
  return { report, reportPath, exitCode: mismatches.length > 0 ? 2 : 0 };
}

async function writeReport(reportDir: string, report: FeatureFlagsMigrationReport): Promise<string> {
  await fs.mkdir(reportDir, { recursive: true });
  const stamp = report.startedAt.replace(/[:.]/g, "-");
  const suffix = report.mode === "apply" ? "" : `-${report.mode}`;
  const reportPath = path.join(reportDir, `${MIGRATION_NAME}-${stamp}${suffix}.json`);
  await fs.writeFile(reportPath, `${JSON.stringify(report, null, 2)}\n`);
  return reportPath;
}

async function rollback(options: RunOptions, reportDir: string, started: number): Promise<RunResult> {
  if (!options.rollbackReportPath) throw new Error("--rollback requires a report file");
  const source = JSON.parse(await fs.readFile(options.rollbackReportPath, "utf8")) as FeatureFlagsMigrationReport;
  if (source.migration !== MIGRATION_NAME || source.mode !== "apply") {
    throw new Error("--rollback needs the report of an --apply run of this migration");
  }
  let deleted = 0;
  for (const row of source.created ?? []) {
    const result = await CompanySubscription.deleteOne({ _id: new mongoose.Types.ObjectId(row.subscriptionId), companyId: new mongoose.Types.ObjectId(row.companyId) });
    deleted += result.deletedCount ?? 0;
    await invalidateEntitlements(row.companyId);
  }
  const report: FeatureFlagsMigrationReport = {
    migration: MIGRATION_NAME,
    mode: "rollback",
    startedAt: new Date(started).toISOString(),
    durationMs: Date.now() - started,
    dbHost: options.dbHost ?? "unknown",
    backupPath: source.backupPath,
    pilotSlugs: source.pilotSlugs ?? [],
    counts: { companies: 0, deleted: 0, existing: 0, toCreate: 0, created: 0, pilots: 0, mismatches: 0 },
    existing: [],
    created: [],
    unknownPilotSlugs: [],
    mismatches: [],
    rollback: { sourceReport: options.rollbackReportPath, deleted },
    message: "Rollback applied: the subscriptions created by the source report are deleted; those companies resolve to their legacy flags again.",
  };
  const reportPath = await writeReport(reportDir, report);
  return { report, reportPath, exitCode: 0 };
}

// ── CLI ───────────────────────────────────────────────────────────────────────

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
    console.error(
      `[${MIGRATION_NAME}] Refusing to run against a production host (${host}). ` +
        "Set PRODUCTION_DB_HOSTS to the real production host(s) to unlock staging/local, or pass --i-know-this-is-production."
    );
    process.exit(1);
  }

  await mongoose.connect(uri);
  try {
    const { report, reportPath, exitCode } = await runFeatureFlagsToSubscriptions({
      mode,
      backupPath: argValue(argv, "--backup-path"),
      rollbackReportPath,
      dbHost: host,
      pilotSlugs: (argValue(argv, "--pilot-slugs") ?? "").split(","),
    });
    const c = report.counts;
    console.log(
      `  companies ${c.companies} · deleted ${c.deleted} · with subscription ${c.existing} · ${mode === "apply" ? "created" : "would create"} ${mode === "apply" ? c.created : c.toCreate} · pilots ${c.pilots} · mismatches ${c.mismatches}`
    );
    if (report.unknownPilotSlugs.length > 0) console.warn(`  unknown pilot slugs: ${report.unknownPilotSlugs.join(", ")}`);
    for (const mismatch of report.mismatches.slice(0, 50)) {
      console.error(`  MISMATCH ${mismatch.slug ?? mismatch.companyId} ${mismatch.key}: legacy ${mismatch.expected} → resolved ${mismatch.resolved}`);
    }
    if (report.rollback) console.log(`  rollback: deleted ${report.rollback.deleted}`);
    console.log(`[${MIGRATION_NAME}] ${report.message}`);
    console.log(`[${MIGRATION_NAME}] report: ${path.relative(process.cwd(), reportPath)}`);
    await mongoose.disconnect();
    process.exit(exitCode);
  } catch (error) {
    console.error(`[${MIGRATION_NAME}] failed:`, error instanceof Error ? error.message : error);
    await mongoose.disconnect().catch(() => undefined);
    process.exit(1);
  }
}

const invokedDirectly = process.argv[1] && /20261205-feature-flags-to-subscriptions\.ts$/.test(process.argv[1]);
if (invokedDirectly) {
  void main();
}
