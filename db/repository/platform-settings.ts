/**
 * Platform settings (registration mode + universal trial), singleton PlatformSettings "default".
 *
 * The trial's modules, user limit, storage and length are mirrored on the private Plan "trial" on every save, so the
 * entitlement resolver treats a trial licence exactly like any plan. Reads are cached for 15 s per process (the
 * settings change rarely; every quota check reads them).
 */
import mongoose from "mongoose";

import ConnectDb from "@/db/connectDb";
import Plan from "@/db/models/Plan";
import PlatformSettings from "@/db/models/PlatformSettings";
import { recordAuditLog } from "@/db/repository/audit";
import { SYSTEM_ACTOR_ID } from "@/db/repository/admin-commercial-common";
import { CATALOGUE_MODULE_KEYS, isCoreModuleKey } from "@/lib/modules/catalogue";
import { invalidateEntitlements } from "@/lib/modules/entitlements";
import {
  DEFAULT_TRIAL_MODULE_KEYS,
  mergePlatformSettings,
  normalizePlatformSettings,
  TRIAL_PLAN_KEY,
  type PlatformSettingsUpdate,
  type PlatformSettingsView,
} from "@/lib/trial/config";

const CACHE_MS = 15_000;
let cached: { at: number; value: PlatformSettingsView } | null = null;

export function clearPlatformSettingsCache(): void {
  cached = null;
}

export async function getPlatformSettings(options: { fresh?: boolean } = {}): Promise<PlatformSettingsView> {
  if (!options.fresh && cached && Date.now() - cached.at < CACHE_MS) return cached.value;
  await ConnectDb();
  const doc = await PlatformSettings.findOne({ key: "default" }).lean();
  const value = normalizePlatformSettings(doc);
  cached = { at: Date.now(), value };
  return value;
}

/** Keeps only known, non-core module keys (core modules are always on and never listed on a plan). */
export function sanitizeTrialModuleKeys(keys: string[]): string[] {
  const known = new Set<string>(CATALOGUE_MODULE_KEYS);
  return [...new Set(keys)].filter((key) => known.has(key) && !isCoreModuleKey(key));
}

/** Creates or refreshes the private Plan "trial" from the settings. */
export async function syncTrialPlan(settings: PlatformSettingsView): Promise<void> {
  await ConnectDb();
  await Plan.updateOne(
    { key: TRIAL_PLAN_KEY },
    {
      $set: {
        includedModuleKeys: sanitizeTrialModuleKeys(settings.trial.moduleKeys),
        "limits.maxUsers": settings.trial.maxUsers,
        "limits.storageGb": settings.trial.storageGb > 0 ? settings.trial.storageGb : null,
        trialDays: settings.trial.durationDays,
        visibility: "private",
        isActive: true,
      },
      $setOnInsert: {
        key: TRIAL_PLAN_KEY,
        name: { en: "Free trial", fr: "Essai gratuit" },
        description: { en: "The universal free trial of ROBY HUB.", fr: "L'essai gratuit universel de ROBY HUB." },
        sortOrder: 0,
        highlight: false,
      },
    },
    { upsert: true }
  );
}

export async function updatePlatformSettings(update: PlatformSettingsUpdate, actor: { adminId: string; ipAddress?: string | null }): Promise<PlatformSettingsView> {
  await ConnectDb();
  const before = await getPlatformSettings({ fresh: true });
  const next = mergePlatformSettings(before, update);
  next.trial.moduleKeys = sanitizeTrialModuleKeys(next.trial.moduleKeys);
  const adminObjectId = mongoose.Types.ObjectId.isValid(actor.adminId) ? new mongoose.Types.ObjectId(actor.adminId) : null;
  await PlatformSettings.updateOne(
    { key: "default" },
    { $set: { registration: next.registration, trial: next.trial, updatedByAdminId: adminObjectId }, $setOnInsert: { key: "default" } },
    { upsert: true }
  );
  clearPlatformSettingsCache();
  const saved = await getPlatformSettings({ fresh: true });
  await syncTrialPlan(saved);
  await invalidateEntitlements();
  await recordAuditLog({
    entityType: "platform",
    entityId: "settings",
    companyId: SYSTEM_ACTOR_ID,
    action: "updated",
    performedBy: actor.adminId,
    fieldName: "platformSettings",
    oldValue: { registration: before.registration, trial: before.trial },
    newValue: { registration: saved.registration, trial: saved.trial },
    ipAddress: actor.ipAddress ?? null,
    source: "api",
  }).catch((error) => console.error("[platform-settings] audit failed", error));
  return saved;
}

/**
 * Ensures the settings row and the trial plan exist (first start, tests, every trial start, the Super Admin page).
 * A row that no Super Admin has saved yet and lists no trial module gets the default modules: rows created before the
 * model had that default were stored with an empty list, which gave trial companies no modules at all.
 */
export async function ensurePlatformDefaults(): Promise<PlatformSettingsView> {
  await ConnectDb();
  await PlatformSettings.updateOne({ key: "default" }, { $setOnInsert: { key: "default" } }, { upsert: true });
  const filled = await PlatformSettings.updateOne(
    { key: "default", updatedByAdminId: null, "trial.moduleKeys": { $size: 0 } },
    { $set: { "trial.moduleKeys": [...DEFAULT_TRIAL_MODULE_KEYS] } }
  );
  clearPlatformSettingsCache();
  const settings = await getPlatformSettings({ fresh: true });
  const plan = await Plan.exists({ key: TRIAL_PLAN_KEY });
  if (!plan || filled.modifiedCount > 0) await syncTrialPlan(settings);
  if (filled.modifiedCount > 0) await invalidateEntitlements();
  return settings;
}
