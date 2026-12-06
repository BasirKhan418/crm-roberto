/**
 * Brings existing workspaces to the industry rules (one run after the release that connects the 12 templates):
 *
 *   1. modules hidden automatically by the former trial rule (every trial module the template did not list, e.g.
 *      Dashboard for IT services) are shown again, unless the company changed its hidden modules itself (a
 *      "hidden_modules" history entry): the change is recorded as history action "hidden_modules" (by: null);
 *   2. the construction family follows the industry (db/repository/industry-workspace.ts alignModulesWithIndustry:
 *      hidden outside the building trades, never for a company that already has construction data);
 *   3. the latest version of the industry template is applied (additions only: existing fields, workflows and terms
 *      are kept; a company that only had applied templates gets the latest one as its industry);
 *   4. a missing company profile is created from the company, owner and sign-up data.
 *
 * Dry run by default (nothing written, JSON report in exports/migrations/); --apply writes.
 *
 *   npx tsx scripts/migrations/20261207-industry-workspaces.ts [--apply] [--company <id>] [--i-know-this-is-production]
 */
import { promises as fs } from "fs";
import path from "path";

import dotenv from "dotenv";
import mongoose from "mongoose";

import Company from "@/db/models/Company";
import CompanyProfile from "@/db/models/CompanyProfile";
import CompanySubscription from "@/db/models/CompanySubscription";
import IndustryTemplate from "@/db/models/IndustryTemplate";
import { ensureCompanyProfile } from "@/db/repository/cprofile";
import { applyTemplateToCompany } from "@/db/repository/industry-templates";
import { alignModulesWithIndustry } from "@/db/repository/industry-workspace";
import { isConstructionFamilyKey } from "@/lib/industry/modules";
import { invalidateEntitlements } from "@/lib/modules/entitlements";
import { dbHostOf, isProductionUri } from "@/scripts/migrations/20261130-backfill-company-id";

export const MIGRATION_NAME = "industry-workspaces";

type CompanyRow = {
  _id: mongoose.Types.ObjectId;
  name?: string;
  ownerUserId?: mongoose.Types.ObjectId | null;
  industryKey?: string | null;
  trial?: { startedAt?: Date | null } | null;
  appliedTemplates?: Array<{ key: string; version: number; appliedAt: Date }>;
};
type SubscriptionRow = { hiddenModuleKeys?: string[]; history?: Array<{ action?: string }> };

export type CompanyOutcome = {
  companyId: string;
  name: string;
  industryKey: string | null;
  unhidden: string[];
  hiddenAfter: string[] | null;
  template: { key: string; from: number | null; to: number; applied: boolean; error?: string } | null;
  profileCreated: boolean;
};

/** Hidden modules that came from the former trial rule: a trial company that never chose its hidden modules. */
function trialRuleLeftovers(company: CompanyRow, subscription: SubscriptionRow | null): string[] {
  if (!company.trial?.startedAt || !subscription) return [];
  if ((subscription.history ?? []).some((entry) => entry.action === "hidden_modules")) return [];
  return (subscription.hiddenModuleKeys ?? []).filter((key) => !isConstructionFamilyKey(key));
}

export async function migrateIndustryWorkspaces(options: { apply: boolean; companyId?: string | null }): Promise<CompanyOutcome[]> {
  const filter: Record<string, unknown> = { deletedAt: null };
  if (options.companyId) filter._id = new mongoose.Types.ObjectId(options.companyId);
  const companies = await Company.find(filter).select("name ownerUserId industryKey trial appliedTemplates").lean<CompanyRow[]>();
  const templates = new Map(
    (await IndustryTemplate.find({}).select("key version").lean<Array<{ key: string; version?: number }>>()).map((row) => [row.key, row.version ?? 1])
  );
  const outcomes: CompanyOutcome[] = [];

  for (const company of companies) {
    const companyId = company._id;
    const latestApplied = [...(company.appliedTemplates ?? [])].sort((a, b) => new Date(b.appliedAt).getTime() - new Date(a.appliedAt).getTime())[0] ?? null;
    const industryKey = company.industryKey ?? latestApplied?.key ?? null;
    const outcome: CompanyOutcome = { companyId: String(companyId), name: company.name ?? "", industryKey, unhidden: [], hiddenAfter: null, template: null, profileCreated: false };

    // 1. former trial rule
    const subscription = await CompanySubscription.findOne({ companyId }).select("hiddenModuleKeys history").lean<SubscriptionRow | null>();
    outcome.unhidden = trialRuleLeftovers(company, subscription);
    if (options.apply && outcome.unhidden.length > 0) {
      const before = subscription?.hiddenModuleKeys ?? [];
      const after = before.filter((key) => !outcome.unhidden.includes(key));
      await CompanySubscription.updateOne(
        { companyId },
        { $set: { hiddenModuleKeys: after }, $push: { history: { at: new Date(), by: null, action: "hidden_modules", from: before, to: after } } }
      );
      await invalidateEntitlements(companyId);
    }

    // 3 before 2: applying sets Company.industryKey, which the module alignment reads.
    const version = industryKey ? templates.get(industryKey) : undefined;
    const appliedVersion = (company.appliedTemplates ?? []).filter((entry) => entry.key === industryKey).reduce<number | null>((max, entry) => Math.max(max ?? 0, entry.version), null);
    if (industryKey && version !== undefined && (appliedVersion === null || appliedVersion < version || !company.industryKey)) {
      outcome.template = { key: industryKey, from: appliedVersion, to: version, applied: false };
      if (options.apply && company.ownerUserId) {
        const result = await applyTemplateToCompany({ companyId, key: industryKey, publishedOnly: false, actorId: String(company.ownerUserId) });
        if (result.success) outcome.template.applied = true;
        else outcome.template.error = result.message;
      }
    }

    // 2. construction family
    if (options.apply) outcome.hiddenAfter = (await alignModulesWithIndustry({ companyId })).hidden;

    // 4. company profile
    if (company.ownerUserId && !(await CompanyProfile.exists({ companyId }))) {
      outcome.profileCreated = options.apply ? await ensureCompanyProfile({ companyId, ownerUserId: company.ownerUserId }) : true;
    }
    outcomes.push(outcome);
  }
  return outcomes;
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
  const apply = argv.includes("--apply");
  console.log(`[${MIGRATION_NAME}] target DB host: ${host} · mode: ${apply ? "apply" : "dry-run"}`);
  if (isProductionUri(uri) && !argv.includes("--i-know-this-is-production")) {
    console.error(`[${MIGRATION_NAME}] Refusing to run against a production host (${host}) without --i-know-this-is-production.`);
    process.exit(1);
  }
  await mongoose.connect(uri);
  try {
    const startedAt = new Date();
    const outcomes = await migrateIndustryWorkspaces({ apply, companyId: argValue(argv, "--company") });
    for (const row of outcomes) {
      const parts = [
        row.unhidden.length ? `show again: ${row.unhidden.join(", ")}` : null,
        row.template ? `template ${row.template.key} v${row.template.from ?? "-"}→v${row.template.to}${row.template.error ? ` (failed: ${row.template.error})` : ""}` : null,
        row.hiddenAfter ? `hidden now: [${row.hiddenAfter.join(", ")}]` : null,
        row.profileCreated ? "profile created" : null,
      ].filter(Boolean);
      if (parts.length) console.log(`  ${row.companyId} ${row.name} (${row.industryKey ?? "no industry"}): ${parts.join(" · ")}`);
    }
    const dir = path.join(process.cwd(), "exports", "migrations");
    await fs.mkdir(dir, { recursive: true });
    const reportPath = path.join(dir, `${MIGRATION_NAME}-${apply ? "apply" : "dry-run"}-${startedAt.toISOString().replace(/[:.]/g, "-")}.json`);
    await fs.writeFile(reportPath, JSON.stringify({ migration: MIGRATION_NAME, mode: apply ? "apply" : "dry-run", dbHost: host, startedAt, companies: outcomes }, null, 2));
    console.log(`[${MIGRATION_NAME}] ${outcomes.length} companies · report: ${path.relative(process.cwd(), reportPath)}`);
    await mongoose.disconnect();
    process.exit(0);
  } catch (error) {
    console.error(`[${MIGRATION_NAME}] failed:`, error instanceof Error ? error.message : error);
    await mongoose.disconnect().catch(() => undefined);
    process.exit(1);
  }
}

const invokedDirectly = process.argv[1] && /20261207-industry-workspaces\.ts$/.test(process.argv[1]);
if (invokedDirectly) void main();
