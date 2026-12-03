/**
 * M07/B1: CompanySettings.billing with defaults (settings created before M07 have no billing object). Server-only.
 */
import type mongoose from "mongoose";

import { getCompanySettings } from "@/db/repository/company-settings";
import { DEFAULT_BILLING_SETTINGS, type AdvanceRecoveryMode } from "@/lib/construction/constants";

export type BillingSettings = {
  advanceRecoveryMode: AdvanceRecoveryMode;
  allowProgressOverrun: boolean;
  hideAmountsOnCompletion: boolean;
  amendmentValidityDays: number;
  completionLinkValidityDays: number;
};

function positiveInt(value: unknown, fallback: number): number {
  return typeof value === "number" && Number.isInteger(value) && value >= 1 && value <= 365 ? value : fallback;
}

/** Pure: stored billing settings (possibly missing / partial) → complete settings. */
export function resolveBillingSettings(stored: Partial<BillingSettings> | null | undefined): BillingSettings {
  return {
    advanceRecoveryMode: stored?.advanceRecoveryMode === "final" ? "final" : DEFAULT_BILLING_SETTINGS.advanceRecoveryMode,
    allowProgressOverrun: stored?.allowProgressOverrun === true,
    hideAmountsOnCompletion: stored?.hideAmountsOnCompletion === true,
    amendmentValidityDays: positiveInt(stored?.amendmentValidityDays, DEFAULT_BILLING_SETTINGS.amendmentValidityDays),
    completionLinkValidityDays: positiveInt(stored?.completionLinkValidityDays, DEFAULT_BILLING_SETTINGS.completionLinkValidityDays),
  };
}

export async function getBillingSettings(companyId: string | mongoose.Types.ObjectId): Promise<BillingSettings> {
  const settings = await getCompanySettings(companyId);
  return resolveBillingSettings(settings.billing as Partial<BillingSettings> | undefined);
}
