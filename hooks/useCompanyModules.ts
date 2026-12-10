'use client';

import useSWR from 'swr';

import { sendBusinessRequest } from '@/hooks/business-query';
import { fetchJson, type ApiError } from '@/hooks/useCustomFields';
import type { ModuleCategoryKey } from '@/lib/modules/modules-page';

type Localized = { en: string; fr: string };

/** GET /api/settings/modules item (db/repository/company-modules.ts CompanyModulesView, JSON). */
export type CompanyModuleItem = {
  key: string;
  name: Localized;
  description: Localized;
  category: ModuleCategoryKey;
  entitled: boolean;
  hidden: boolean;
  reason: string;
  readOnly: boolean;
  includedInPlan: boolean;
  isAddon: boolean;
};

export type CompanyLicence = {
  status: string;
  planKey: string | null;
  planName: Localized | null;
  trialEndsAt: string | null;
  renewalDate: string | null;
  accessEndsAt: string | null;
  readOnlyWarning: boolean;
  cancelledInGrace: boolean;
  source: string;
  limits: { maxUsers: number | null; storageGb: number | null };
  usage: { users: number; storageGb: number };
};

export type CompanyModulesView = { modules: CompanyModuleItem[]; hiddenModuleKeys: string[]; licence: CompanyLicence };

export type DiscoverableModuleItem = {
  key: string;
  name: Localized;
  description: Localized;
  category: ModuleCategoryKey;
  dependsOn: string[];
  prices: { monthlyCents: number | null; yearlyCents: number | null; currency: string };
  trialDays: number;
  /** G-09: listed by the company's industry template (shown first, with a badge). */
  recommended?: boolean;
};

export const COMPANY_MODULES_KEY = '/api/settings/modules';
export const MODULE_CATALOGUE_KEY = '/api/settings/modules/catalogue';

/** M09/F2: the company's modules + licence (settings:view). */
export function useCompanyModules(enabled = true) {
  const { data, error, isLoading, mutate } = useSWR<{ success: boolean; item: CompanyModulesView }>(enabled ? COMPANY_MODULES_KEY : null, fetchJson, {
    revalidateOnFocus: false,
  });
  return { view: data?.item ?? null, error: error as ApiError | undefined, isLoading, mutate };
}

/** M09/F2: modules the company can still request (public, active, not entitled). */
export function useModuleCatalogue(enabled = true) {
  const { data, error, isLoading, mutate } = useSWR<{ success: boolean; items: DiscoverableModuleItem[] }>(enabled ? MODULE_CATALOGUE_KEY : null, fetchJson, {
    revalidateOnFocus: false,
  });
  return { items: data?.items ?? [], error: error as ApiError | undefined, isLoading, mutate };
}

/** PATCH /api/settings/modules { hiddenModuleKeys } (administrator): the full hidden list. */
export function saveHiddenModules(hiddenModuleKeys: string[]) {
  return sendBusinessRequest<{ success: boolean; item: CompanyModulesView }>(COMPANY_MODULES_KEY, 'PATCH', { hiddenModuleKeys });
}

/** POST /api/settings/modules/request { moduleKey, message? } (M11: becomes the Stripe add-on checkout). */
export function requestCompanyModule(moduleKey: string, message: string) {
  const trimmed = message.trim();
  return sendBusinessRequest<{ success: boolean; message: string }>('/api/settings/modules/request', 'POST', trimmed ? { moduleKey, message: trimmed } : { moduleKey });
}
