/**
 * M10/B6: sets up the 4 pilot companies (APPLUX, ZENITH, Faya Meubles Marques, AC Création) — `npm run setup:pilots`.
 *
 *   npm run setup:pilots                          dry run (default): prints the plan, writes NOTHING
 *   npm run setup:pilots -- --apply               applies it (refused while any "TODO" remains)
 *   … --admin-email <email>                       Super Admin recorded as the actor (default: the oldest Admin)
 *   … --i-know-this-is-production                 required when MONGO_URI is not localhost / 127.0.0.1
 *
 * Input: scripts/pilots/pilots.json (committed, NO personal data: ownerEmail / ownerName are "TODO") merged by slug
 * with the git-ignored scripts/pilots/pilots.local.json (real owner emails; personal data never committed).
 * Template / plan per pilot = M10-D6 (to be confirmed by the client before --apply).
 *
 * For each pilot, through the SAME services the Super Admin uses (no raw writes):
 *   1. company: db/repository/super-admin.ts createCompany (create) — an existing slug is updated, never recreated;
 *   2. owner: the INVITATION flow (db/repository/company.ts createCompanyInvitation + the invitation email of
 *      POST /api/settings/users); the script never sets a password — the owner chooses it on /signup;
 *   3. licence: db/repository/subscriptions.ts updateSubscription (source "manual", status "active", planKey);
 *   4. features: listed keys that the plan does not resolve to the wanted value become subscription overrides
 *      (same call; reason "pilot setup (M10/B6)");
 *   5. industry template: db/repository/industry-templates.ts applyTemplateToCompany (published only; idempotent per
 *      template version).
 * Idempotent: a second --apply reports 0 changes and sends no invitation.
 */
import { promises as fs } from "fs";
import path from "path";

import dotenv from "dotenv";
import mongoose from "mongoose";

import ConnectDb from "@/db/connectDb";
import Admin from "@/db/models/Admin";
import Company from "@/db/models/Company";
import CompanySubscription from "@/db/models/CompanySubscription";
import Plan from "@/db/models/Plan";
import User from "@/db/models/User";
import { createCompanyInvitation, getCompanyInvitationBranding } from "@/db/repository/company";
import { applyTemplateToCompany, isPublishedTemplateKey, previewTemplateForCompany } from "@/db/repository/industry-templates";
import { adminFeatureFlagsOf } from "@/db/repository/legacy-flag-overrides";
import { updateSubscription } from "@/db/repository/subscriptions";
import { createCompany } from "@/db/repository/super-admin";
import { sendInvitationEmail } from "@/emails/auth/sendInvitationEmail";
import { appBaseUrl } from "@/lib/app-url";
import { COMPANY_FEATURE_KEYS, type CompanyFeatureKey } from "@/lib/company-feature-keys";
import { dbHostOf, isProductionUri } from "@/scripts/migrations/20261130-backfill-company-id";

export const PILOTS_FILE = path.join("scripts", "pilots", "pilots.json");
export const PILOTS_LOCAL_FILE = path.join("scripts", "pilots", "pilots.local.json");
export const PILOT_OVERRIDE_REASON = "pilot setup (M10/B6)";
const TODO = "TODO";

export type PilotDefinition = {
  slug: string;
  name: string;
  industryTemplate: string;
  plan: string;
  features: Partial<Record<CompanyFeatureKey, boolean>>;
  locale: "en" | "fr";
  ownerEmail: string;
  ownerName?: string;
};

export type PilotChange = { slug: string; action: string; detail?: unknown };

export type PilotRunResult = {
  apply: boolean;
  changes: PilotChange[];
  /** Planned (dry run) or done (apply) changes per slug. */
  perPilot: Record<string, PilotChange[]>;
  invitationsSent: number;
};

export class PilotSetupError extends Error {}

// ── input ───────────────────────────────────────────────────────────────────

async function readJson(file: string): Promise<unknown | null> {
  try {
    return JSON.parse(await fs.readFile(file, "utf8")) as unknown;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return null;
    throw new PilotSetupError(`cannot read ${file}: ${error instanceof Error ? error.message : String(error)}`);
  }
}

/** Committed definitions merged (by slug) with the local overrides; validates every field. */
export async function loadPilotDefinitions(files: { base?: string; local?: string } = {}): Promise<PilotDefinition[]> {
  const base = await readJson(files.base ?? PILOTS_FILE);
  if (!Array.isArray(base)) throw new PilotSetupError(`${files.base ?? PILOTS_FILE} must be a JSON array`);
  const local = await readJson(files.local ?? PILOTS_LOCAL_FILE);
  if (local !== null && !Array.isArray(local)) throw new PilotSetupError(`${files.local ?? PILOTS_LOCAL_FILE} must be a JSON array`);
  const overrides = new Map<string, Record<string, unknown>>();
  for (const row of (local ?? []) as Array<Record<string, unknown>>) {
    if (typeof row?.slug !== "string") throw new PilotSetupError("every pilots.local.json entry needs a slug");
    overrides.set(row.slug, row);
  }
  const slugs = new Set<string>();
  return (base as Array<Record<string, unknown>>).map((raw) => {
    const row = { ...raw, ...(overrides.get(String(raw.slug)) ?? {}) } as Record<string, unknown>;
    const slug = String(row.slug ?? "");
    if (!/^[a-z0-9-]{2,140}$/.test(slug)) throw new PilotSetupError(`invalid slug "${slug}"`);
    if (slugs.has(slug)) throw new PilotSetupError(`duplicate slug "${slug}"`);
    slugs.add(slug);
    for (const key of ["name", "industryTemplate", "plan", "ownerEmail"] as const) {
      if (typeof row[key] !== "string" || !(row[key] as string).trim()) throw new PilotSetupError(`${slug}: "${key}" is required`);
    }
    const features = (row.features ?? {}) as Record<string, unknown>;
    for (const [key, value] of Object.entries(features)) {
      if (!(COMPANY_FEATURE_KEYS as readonly string[]).includes(key) || typeof value !== "boolean") throw new PilotSetupError(`${slug}: invalid feature "${key}"`);
    }
    const locale = row.locale === "en" ? "en" : "fr";
    return {
      slug,
      name: String(row.name).trim(),
      industryTemplate: String(row.industryTemplate),
      plan: String(row.plan),
      features: features as PilotDefinition["features"],
      locale,
      ownerEmail: String(row.ownerEmail).trim().toLowerCase(),
      ownerName: typeof row.ownerName === "string" ? row.ownerName.trim() : undefined,
    };
  });
}

/** "slug.field" of every value still equal to "TODO" (case-insensitive). */
export function todoMarkers(pilots: PilotDefinition[]): string[] {
  const markers: string[] = [];
  for (const pilot of pilots) {
    for (const [key, value] of Object.entries(pilot)) {
      if (typeof value === "string" && value.trim().toUpperCase() === TODO) markers.push(`${pilot.slug}.${key}`);
    }
  }
  return markers;
}

// ── guard ───────────────────────────────────────────────────────────────────

/** Throws unless the target is local or the human passed --i-know-this-is-production. */
export function assertTargetAllowed(uri: string, iKnowThisIsProduction: boolean): void {
  if (isProductionUri(uri) && !iKnowThisIsProduction) {
    throw new PilotSetupError(`Refusing to run against a production host (${dbHostOf(uri)}). Pass --i-know-this-is-production (human only).`);
  }
}

// ── run ─────────────────────────────────────────────────────────────────────

type LeanCompany = { _id: mongoose.Types.ObjectId; name: string; slug: string; ownerUserId: mongoose.Types.ObjectId; industryKey?: string | null };

async function resolveAdminId(adminEmail: string | undefined): Promise<string | null> {
  const admin = adminEmail
    ? await Admin.findOne({ email: adminEmail.trim().toLowerCase() }).select("_id").lean<{ _id: mongoose.Types.ObjectId } | null>()
    : await Admin.findOne({}).sort({ createdAt: 1, _id: 1 }).select("_id").lean<{ _id: mongoose.Types.ObjectId } | null>();
  return admin ? String(admin._id) : null;
}

async function sendOwnerInvitation(params: { pilot: PilotDefinition; companyId: string; companyName: string; token: string; expiresAt: Date; baseUrl: string }) {
  const branding = await getCompanyInvitationBranding(params.companyId);
  const invitationUrl = `${params.baseUrl}/signup?invitationToken=${encodeURIComponent(params.token)}`;
  return sendInvitationEmail({
    email: params.pilot.ownerEmail,
    invitationUrl,
    invitedByName: "ROBY HUB",
    inviteeName: params.pilot.ownerName,
    role: "administrator",
    expiresAt: params.expiresAt,
    companyName: (branding.success ? branding.branding?.companyName : null) || params.companyName,
    companyLogoUrl: (branding.success ? branding.branding?.logoUrl : null) || undefined,
    locale: params.pilot.locale,
  });
}

/** Overrides needed so every listed feature resolves to the wanted value (null flags = no licence yet). */
function overridesFor(pilot: PilotDefinition, planModules: string[], flags: Record<string, boolean> | null, current: Array<{ moduleKey: string; enabled: boolean }>) {
  const wanted: Array<{ moduleKey: string; enabled: boolean; reason: string }> = [];
  for (const [moduleKey, enabled] of Object.entries(pilot.features)) {
    const existing = current.find((row) => row.moduleKey === moduleKey);
    if (existing) {
      if (existing.enabled !== enabled) wanted.push({ moduleKey, enabled: Boolean(enabled), reason: PILOT_OVERRIDE_REASON });
      continue;
    }
    const resolved = flags ? flags[moduleKey] : planModules.includes(moduleKey);
    if (Boolean(resolved) !== enabled) wanted.push({ moduleKey, enabled: Boolean(enabled), reason: PILOT_OVERRIDE_REASON });
  }
  return wanted;
}

export async function runPilotSetup(options: {
  apply: boolean;
  pilots?: PilotDefinition[];
  files?: { base?: string; local?: string };
  adminEmail?: string;
  baseUrl?: string;
  log?: (line: string) => void;
}): Promise<PilotRunResult> {
  const log = options.log ?? ((line: string) => console.log(line));
  const pilots = options.pilots ?? (await loadPilotDefinitions(options.files));
  const todos = todoMarkers(pilots);
  if (options.apply && todos.length > 0) {
    throw new PilotSetupError(`Refusing to --apply while TODO values remain (${todos.join(", ")}). Put the real values in ${PILOTS_LOCAL_FILE}.`);
  }
  await ConnectDb();
  const baseUrl = (options.baseUrl || appBaseUrl()).replace(/\/+$/, "");
  const adminId = await resolveAdminId(options.adminEmail);
  if (options.apply && !adminId) throw new PilotSetupError("No Super Admin found (run seed:admin first or pass --admin-email).");

  const result: PilotRunResult = { apply: options.apply, changes: [], perPilot: {}, invitationsSent: 0 };
  const record = (slug: string, action: string, detail?: unknown) => {
    const change = { slug, action, ...(detail === undefined ? {} : { detail }) };
    result.changes.push(change);
    (result.perPilot[slug] ??= []).push(change);
    log(`[setup-pilots] ${options.apply ? "" : "(dry run) "}${slug}: ${action}${detail === undefined ? "" : ` ${JSON.stringify(detail)}`}`);
  };

  for (const pilot of pilots) {
    result.perPilot[pilot.slug] ??= [];
    if (!(await isPublishedTemplateKey(pilot.industryTemplate))) throw new PilotSetupError(`${pilot.slug}: industry template "${pilot.industryTemplate}" is not a published template (run seed:templates).`);
    const plan = await Plan.findOne({ key: pilot.plan }).select("key isActive includedModuleKeys").lean<{ key: string; isActive: boolean; includedModuleKeys: string[] } | null>();
    if (!plan || !plan.isActive) throw new PilotSetupError(`${pilot.slug}: plan "${pilot.plan}" does not exist or is inactive (run seed:catalogue).`);

    let company = await Company.findOne({ slug: pilot.slug, deletedAt: null }).select("_id name slug ownerUserId industryKey").lean<LeanCompany | null>();

    // 1 + 2. Company and owner (invitation; never a password).
    if (!company) {
      const other = await User.findOne({ email: pilot.ownerEmail }).select("_id companyId").lean<{ _id: mongoose.Types.ObjectId; companyId?: mongoose.Types.ObjectId | null } | null>();
      if (other) throw new PilotSetupError(`${pilot.slug}: ${pilot.ownerEmail} already belongs to another account; fix pilots.local.json.`);
      record(pilot.slug, "company_created", { name: pilot.name });
      record(pilot.slug, "owner_invited", { role: "administrator" });
      if (options.apply) {
        // The invitation creates the pending owner (placeholder password, no login possible) in a reserved company
        // id; createCompany (the Super Admin service) then makes them the owner/administrator of the new company and
        // the invitation is re-issued for that company so the emailed token is the live one.
        const reservedId = new mongoose.Types.ObjectId();
        const pending = await createCompanyInvitation({ companyId: String(reservedId), invitedByUserId: adminId!, email: pilot.ownerEmail, role: "administrator", name: pilot.ownerName });
        if (!pending.success || !pending.userId) throw new PilotSetupError(`${pilot.slug}: invitation failed (${pending.message})`);
        const created = await createCompany({ name: pilot.name, slug: pilot.slug, ownerUserId: pending.userId, featureFlags: pilot.features, performedBy: adminId! });
        if (!created.success) {
          await User.deleteOne({ _id: pending.userId, invitationStatus: "pending", companyId: reservedId });
          throw new PilotSetupError(`${pilot.slug}: createCompany failed (${created.message})`);
        }
        const invitation = await createCompanyInvitation({ companyId: String(created.data._id), invitedByUserId: adminId!, email: pilot.ownerEmail, role: "administrator", name: pilot.ownerName });
        if (!invitation.success || !invitation.token || !invitation.invitationExpiresAt) throw new PilotSetupError(`${pilot.slug}: invitation failed (${invitation.message})`);
        const email = await sendOwnerInvitation({ pilot, companyId: String(created.data._id), companyName: pilot.name, token: invitation.token, expiresAt: invitation.invitationExpiresAt, baseUrl });
        if (!email.success) log(`[setup-pilots] ${pilot.slug}: WARNING invitation email not sent (${email.message}); resend it from Settings → Users.`);
        else result.invitationsSent += 1;
        company = await Company.findOne({ _id: created.data._id }).select("_id name slug ownerUserId industryKey").lean<LeanCompany | null>();
      }
    } else {
      if (company.name !== pilot.name) log(`[setup-pilots] ${pilot.slug}: note: existing name "${company.name}" differs from "${pilot.name}" (left unchanged; rename in /admin).`);
      const owner = await User.findOne({ email: pilot.ownerEmail }).select("_id companyId role invitationStatus").lean<{ _id: mongoose.Types.ObjectId; companyId?: mongoose.Types.ObjectId | null; invitationStatus?: string } | null>();
      if (owner && String(owner.companyId ?? "") !== String(company._id)) throw new PilotSetupError(`${pilot.slug}: ${pilot.ownerEmail} belongs to another company.`);
      if (!owner) {
        record(pilot.slug, "owner_invited", { role: "administrator" });
        if (options.apply) {
          const invitation = await createCompanyInvitation({ companyId: String(company._id), invitedByUserId: adminId!, email: pilot.ownerEmail, role: "administrator", name: pilot.ownerName });
          if (!invitation.success || !invitation.token || !invitation.invitationExpiresAt) throw new PilotSetupError(`${pilot.slug}: invitation failed (${invitation.message})`);
          const email = await sendOwnerInvitation({ pilot, companyId: String(company._id), companyName: company.name, token: invitation.token, expiresAt: invitation.invitationExpiresAt, baseUrl });
          if (email.success) result.invitationsSent += 1;
        }
      }
    }

    // 3 + 4. Licence (manual, active, plan) + feature overrides.
    const companyId = company ? String(company._id) : null;
    const subscription = companyId
      ? await CompanySubscription.findOne({ companyId: company!._id }).select("planKey status source overrides").lean<{ planKey: string | null; status: string; source: string; overrides: Array<{ moduleKey: string; enabled: boolean }> } | null>()
      : null;
    const change: Record<string, unknown> = {};
    if (!subscription || subscription.planKey !== pilot.plan) change.planKey = pilot.plan;
    if (!subscription || subscription.status !== "active") change.status = "active";
    if (!subscription) change.billingCycle = "custom";
    if (subscription && subscription.source !== "manual") log(`[setup-pilots] ${pilot.slug}: note: licence source is "${subscription.source}" (left unchanged).`);
    if (Object.keys(change).length > 0) record(pilot.slug, subscription ? "subscription_updated" : "subscription_created", { planKey: pilot.plan, status: "active", source: "manual" });
    if (options.apply && companyId && Object.keys(change).length > 0) {
      await updateSubscription(companyId, { ...change, ...(change.status && subscription ? { statusReason: PILOT_OVERRIDE_REASON } : {}) } as never, { adminId: adminId! });
    }
    // Overrides computed against the licence as it now is (dry run on a new company: the plan's modules).
    const flags = companyId && (options.apply || subscription) && change.planKey === undefined ? ((await adminFeatureFlagsOf(companyId)) as Record<string, boolean> | null) : null;
    const currentOverrides = companyId ? ((await CompanySubscription.findOne({ companyId: company!._id }).select("overrides").lean<{ overrides: Array<{ moduleKey: string; enabled: boolean }> } | null>())?.overrides ?? []) : [];
    const overrides = overridesFor(pilot, plan.includedModuleKeys, flags, currentOverrides);
    if (overrides.length > 0) {
      record(pilot.slug, "features_overridden", overrides.map(({ moduleKey, enabled }) => ({ moduleKey, enabled })));
      if (options.apply && companyId) await updateSubscription(companyId, { setOverrides: overrides }, { adminId: adminId! });
    }

    // 5. Industry template (published; idempotent per version).
    if (companyId) {
      const preview = await previewTemplateForCompany({ companyId, key: pilot.industryTemplate, publishedOnly: true });
      if (!preview.success) throw new PilotSetupError(`${pilot.slug}: template preview failed (${preview.message})`);
      if (!preview.data.plan.alreadyApplied) {
        record(pilot.slug, "template_applied", { key: pilot.industryTemplate, version: preview.data.template.version });
        if (options.apply) {
          const applied = await applyTemplateToCompany({ companyId, key: pilot.industryTemplate, publishedOnly: true, expectedPlanHash: preview.data.planHash, actorId: adminId! });
          if (!applied.success) throw new PilotSetupError(`${pilot.slug}: template apply failed (${applied.message})`);
        }
      }
    } else {
      record(pilot.slug, "template_applied", { key: pilot.industryTemplate });
    }
  }

  log(`[setup-pilots] ${options.apply ? "applied" : "dry run"}: ${result.changes.length} change(s), ${result.invitationsSent} invitation email(s) sent.`);
  if (!options.apply && todos.length > 0) log(`[setup-pilots] TODO values to supply in ${PILOTS_LOCAL_FILE} before --apply: ${todos.join(", ")}`);
  return result;
}

async function main() {
  dotenv.config({ path: ".env.local" });
  dotenv.config();
  const argv = process.argv.slice(2);
  const uri = process.env.MONGO_URI || "";
  if (!uri) throw new PilotSetupError("MONGO_URI is not set");
  console.log(`[setup-pilots] target DB host: ${dbHostOf(uri)}`);
  assertTargetAllowed(uri, argv.includes("--i-know-this-is-production"));
  const adminIndex = argv.indexOf("--admin-email");
  try {
    await runPilotSetup({ apply: argv.includes("--apply"), adminEmail: adminIndex >= 0 ? argv[adminIndex + 1] : undefined });
  } finally {
    await mongoose.disconnect();
  }
}

const invokedDirectly = process.argv[1] && /setup-pilot-companies\.ts$/.test(process.argv[1]);
if (invokedDirectly) {
  void main().catch((error) => {
    console.error("[setup-pilots] failed:", error instanceof Error ? error.message : error);
    process.exit(1);
  });
}
