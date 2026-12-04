/**
 * M09 gate: READ-ONLY verification after `npm run migrate:subscriptions -- --apply` (feature flags → subscriptions).
 *
 * For every non-deleted company it compares what the company sees NOW (resolved feature flags through the real
 * entitlement loader, suspension ignored exactly like the migration's own pre-write check) with its legacy
 * Company.featureFlags (normalized; pilots listed with --pilot-slugs additionally expect construction = true):
 *   - "migrated"  = the subscription carries the migration's overrides (reason "migrated from featureFlags"): must
 *                   match on all 14 keys,
 *   - "legacy"    = no subscription yet (M09-D4 legacy fallback): must match (it resolves to the legacy flags),
 *   - "managed"   = a subscription the Super Admin configured since (plan / own overrides): listed, not compared
 *                   (its modules are intentionally different from the legacy flags).
 * Any mismatch → exit code 2. It never writes to the database; the JSON report goes to exports/migrations/.
 *
 * Safety: prints the target DB host; a production host (PRODUCTION_DB_HOSTS / non-local) needs
 * --i-know-this-is-production even though the script only reads (ask the project owner before running it there).
 *
 *   npx tsx scripts/migrations/verify-feature-flags-to-subscriptions.ts [--pilot-slugs a,b,c,d]
 */
import { promises as fs } from "fs";
import path from "path";

import dotenv from "dotenv";
import mongoose from "mongoose";

import Company from "@/db/models/Company";
import CompanySubscription from "@/db/models/CompanySubscription";
import { MIGRATED_REASON } from "@/db/repository/legacy-flag-overrides";
import { COMPANY_FEATURE_KEYS, normalizeCompanyFeatureFlags, type CompanyFeatureKey } from "@/lib/company-feature-keys";
import { entitlementContextForCompany, featureFlagsIgnoringSuspension } from "@/lib/modules/entitlements";
import { dbHostOf, isProductionUri } from "@/scripts/migrations/20261130-backfill-company-id";

export const VERIFY_NAME = "verify-feature-flags-to-subscriptions";

type Kind = "migrated" | "legacy" | "managed";
export type VerifyMismatch = { companyId: string; slug: string | null; kind: Kind; key: CompanyFeatureKey; expected: boolean; resolved: boolean };
export type VerifyReport = {
  verification: typeof VERIFY_NAME;
  startedAt: string;
  durationMs: number;
  dbHost: string;
  pilotSlugs: string[];
  counts: { companies: number; migrated: number; legacy: number; managed: number; compared: number; mismatches: number };
  managed: Array<{ companyId: string; slug: string | null; planKey: string | null }>;
  mismatches: VerifyMismatch[];
  message: string;
};

type CompanyRow = Parameters<typeof entitlementContextForCompany>[0] & { slug?: string | null; featureFlags?: unknown; deletedAt?: Date | null };
type SubscriptionRow = { companyId: mongoose.Types.ObjectId; planKey?: string | null; overrides?: Array<{ reason?: string | null }> };

export async function verifyFeatureFlagsMigration(options: { pilotSlugs?: string[]; dbHost?: string; reportDir?: string; now?: Date } = {}) {
  const started = Date.now();
  const pilots = new Set((options.pilotSlugs ?? []).map((slug) => slug.trim().toLowerCase()).filter(Boolean));
  const [companies, subscriptions] = await Promise.all([
    Company.find({ deletedAt: null }).sort({ _id: 1 }).lean<CompanyRow[]>(),
    CompanySubscription.find({}).select("companyId planKey overrides").lean<SubscriptionRow[]>(),
  ]);
  const byCompany = new Map(subscriptions.map((row) => [String(row.companyId), row]));
  const report: VerifyReport = {
    verification: VERIFY_NAME,
    startedAt: new Date(started).toISOString(),
    durationMs: 0,
    dbHost: options.dbHost ?? "unknown",
    pilotSlugs: [...pilots],
    counts: { companies: companies.length, migrated: 0, legacy: 0, managed: 0, compared: 0, mismatches: 0 },
    managed: [],
    mismatches: [],
    message: "",
  };

  for (const company of companies) {
    const companyId = String(company._id);
    const slug = company.slug ?? null;
    const subscription = byCompany.get(companyId);
    const migrated = Boolean(subscription?.overrides?.some((override) => override.reason === MIGRATED_REASON)) && !subscription?.planKey;
    const kind: Kind = !subscription ? "legacy" : migrated ? "migrated" : "managed";
    report.counts[kind] += 1;
    if (kind === "managed") {
      report.managed.push({ companyId, slug, planKey: subscription?.planKey ?? null });
      continue;
    }
    const context = await entitlementContextForCompany(company, options.now ?? new Date());
    if (!context) continue;
    const resolved = featureFlagsIgnoringSuspension(context);
    const expected = normalizeCompanyFeatureFlags(company.featureFlags as Parameters<typeof normalizeCompanyFeatureFlags>[0]);
    if (kind === "migrated" && slug && pilots.has(slug.toLowerCase())) expected.construction = true;
    report.counts.compared += 1;
    for (const key of COMPANY_FEATURE_KEYS) {
      if (resolved[key] !== expected[key]) report.mismatches.push({ companyId, slug, kind, key, expected: expected[key], resolved: resolved[key] });
    }
  }

  report.counts.mismatches = report.mismatches.length;
  report.durationMs = Date.now() - started;
  report.message =
    report.mismatches.length === 0
      ? `OK: ${report.counts.compared} companies compared (${report.counts.migrated} migrated, ${report.counts.legacy} legacy), 0 mismatches; ${report.counts.managed} managed by a plan / Super Admin (not compared).`
      : `FAILED: ${report.mismatches.length} mismatches across ${new Set(report.mismatches.map((m) => m.companyId)).size} companies.`;

  const reportDir = options.reportDir ?? path.join(process.cwd(), "exports", "migrations");
  await fs.mkdir(reportDir, { recursive: true });
  const reportPath = path.join(reportDir, `${VERIFY_NAME}-${report.startedAt.replace(/[:.]/g, "-")}.json`);
  await fs.writeFile(reportPath, `${JSON.stringify(report, null, 2)}\n`, "utf8");
  return { report, reportPath, exitCode: report.mismatches.length === 0 ? (0 as const) : (2 as const) };
}

function argValue(argv: string[], name: string): string | null {
  const index = argv.indexOf(name);
  return index >= 0 && argv[index + 1] ? argv[index + 1] : null;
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
  console.log(`[${VERIFY_NAME}] target DB host: ${host} · read only`);
  if (isProductionUri(uri) && !argv.includes("--i-know-this-is-production")) {
    console.error(`[${VERIFY_NAME}] Production host (${host}): pass --i-know-this-is-production (read only; ask the project owner first).`);
    process.exit(1);
  }
  await mongoose.connect(uri);
  try {
    const { report, reportPath, exitCode } = await verifyFeatureFlagsMigration({ pilotSlugs: (argValue(argv, "--pilot-slugs") ?? "").split(","), dbHost: host });
    for (const mismatch of report.mismatches.slice(0, 50)) {
      console.error(`  MISMATCH ${mismatch.slug ?? mismatch.companyId} (${mismatch.kind}) ${mismatch.key}: legacy ${mismatch.expected} → now ${mismatch.resolved}`);
    }
    console.log(`[${VERIFY_NAME}] ${report.message}`);
    console.log(`[${VERIFY_NAME}] report: ${path.relative(process.cwd(), reportPath)}`);
    await mongoose.disconnect();
    process.exit(exitCode);
  } catch (error) {
    console.error(`[${VERIFY_NAME}] failed:`, error instanceof Error ? error.message : error);
    await mongoose.disconnect().catch(() => undefined);
    process.exit(1);
  }
}

const invokedDirectly = process.argv[1] && /verify-feature-flags-to-subscriptions\.ts$/.test(process.argv[1]);
if (invokedDirectly) {
  void main();
}
