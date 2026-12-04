'use client';

/**
 * M09/F3 + F4: SWR hooks of the Super Admin commercial screens (admin session cookie; every route is class "admin").
 * Types mirror the API responses (db/repository/{admin-modules,admin-plans,subscriptions}.ts, industry-templates.ts);
 * dates arrive as ISO strings.
 */
import useSWR from 'swr';

import { ApiError, fetchJson } from '@/hooks/useCustomFields';
import type { BillingCycleValue, LicenceStatusValue, Visibility } from '@/lib/modules/admin-commercial-ui';

export type AdminModule = {
  key: string;
  name: { en: string; fr: string };
  description: { en: string; fr: string };
  category: 'core' | 'addon' | 'premium';
  moduleKeys: string[];
  dependsOn: string[];
  visibility: Visibility;
  allowedCompanyIds: string[];
  isActive: boolean;
  sortOrder: number;
  prices: { monthlyCents: number | null; yearlyCents: number | null; currency: string };
  trialDays: number;
  quota: { storageGb: number | null; voiceMinutes: number | null; videoMinutes: number | null; aiTranscriptionMinutes: number | null };
  persisted: boolean;
  companiesUsing: number;
};

export type AdminPlan = {
  key: string;
  name: { en: string; fr: string };
  description: { en: string; fr: string };
  includedModuleKeys: string[];
  limits: { maxUsers: number | null; storageGb: number | null };
  prices: { monthlyCents: number | null; yearlyCents: number | null; currency: string };
  trialDays: number;
  visibility: Visibility;
  allowedCompanyIds: string[];
  isActive: boolean;
  sortOrder: number;
  highlight: boolean;
  companiesUsing: number;
};

export type Pagination = { page: number; limit: number; total: number; totalPages: number };

export type SubscriptionOverviewRow = {
  companyId: string;
  company: { name: string; slug: string; status: string; industryKey: string | null };
  planKey: string | null;
  planName: { en: string; fr: string } | null;
  source: 'legacy' | 'subscription';
  status: LicenceStatusValue | null;
  billingCycle: BillingCycleValue | null;
  users: { used: number; limit: number | null };
  storage: { usedBytes: number; limitGb: number | null };
  addons: Array<{ moduleKey: string; quantity: number }>;
  trialEndsAt: string | null;
  renewalDate: string | null;
  currentPeriodEnd: string | null;
  cancelAt: string | null;
  readOnlyWarning: boolean;
  entitledModuleCount: number;
};

export type ModuleEntitlementView = { entitled: boolean; hidden: boolean; reason: string; readOnly: boolean };

export type SubscriptionDetail = {
  company: { id: string; name: string; slug: string; status: string; industryKey: string | null };
  subscription: null | {
    planKey: string | null;
    billingCycle: BillingCycleValue;
    status: LicenceStatusValue;
    addons: Array<{ moduleKey: string; quantity: number }>;
    overrides: Array<{ moduleKey: string; enabled: boolean; reason: string }>;
    extraUsers: number;
    extraStorageGb: number;
    trialEndsAt: string | null;
    currentPeriodStart: string | null;
    currentPeriodEnd: string | null;
    renewalDate: string | null;
    graceDays: number;
    cancelAt: string | null;
    cancellationReason: string | null;
    updatedAt?: string;
  };
  entitlements: null | {
    source: 'legacy' | 'subscription';
    suspended: boolean;
    status: LicenceStatusValue;
    readOnlyWarning: boolean;
    cancelledInGrace: boolean;
    expired: boolean;
    accessEndsAt: string | null;
    planKey: string | null;
    limits: { maxUsers: number | null; storageGb: number | null };
    modules: Record<string, ModuleEntitlementView>;
    hiddenModuleKeys: string[];
  };
  allowedTransitions: LicenceStatusValue[];
};

export type LicencePreview = {
  saved: false;
  diff: {
    gained: string[];
    lost: string[];
    limits: { maxUsers: { from: number | null; to: number | null }; storageGb: { from: number | null; to: number | null } };
    status: { from: string | null; to: string | null };
    changes: Array<{ action: string; from: unknown; to: unknown }>;
  };
};

export type AdminTemplateListItem = {
  key: string;
  name: { en: string; fr: string };
  description: { en: string; fr: string };
  version: number;
  isPublished: boolean;
  companiesUsing: number;
};

const swrOptions = { revalidateOnFocus: false } as const;

export function useAdminModules() {
  const { data, error, isLoading, mutate } = useSWR<{ success: boolean; items: AdminModule[] }>('/api/admin/modules', fetchJson, swrOptions);
  return { modules: data?.items ?? [], isLoading, error: error as ApiError | undefined, mutate };
}

export function useAdminPlans() {
  const { data, error, isLoading, mutate } = useSWR<{ success: boolean; items: AdminPlan[] }>('/api/admin/plans', fetchJson, swrOptions);
  return { plans: data?.items ?? [], isLoading, error: error as ApiError | undefined, mutate };
}

export function useAdminSubscriptions(query: string) {
  const key = `/api/admin/subscriptions${query ? `?${query}` : ''}`;
  const { data, error, isLoading, mutate } = useSWR<{ success: boolean; items: SubscriptionOverviewRow[]; pagination: Pagination }>(key, fetchJson, {
    ...swrOptions,
    keepPreviousData: true,
  });
  return { rows: data?.items ?? [], pagination: data?.pagination ?? null, isLoading, error: error as ApiError | undefined, mutate };
}

export function useAdminSubscriptionDetail(companyId: string | null) {
  const { data, error, isLoading, mutate } = useSWR<{ success: boolean; item: SubscriptionDetail }>(companyId ? `/api/admin/subscriptions/${companyId}` : null, fetchJson, swrOptions);
  return { detail: data?.item ?? null, isLoading, error: error as ApiError | undefined, mutate };
}

export function useAdminTemplates(enabled: boolean) {
  const { data, error, isLoading } = useSWR<{ success: boolean; items: AdminTemplateListItem[] }>(enabled ? '/api/admin/templates' : null, fetchJson, swrOptions);
  return { templates: data?.items ?? [], isLoading, error: error as ApiError | undefined };
}

/** M09 (lead): one module request (GET /api/admin/module-requests, M09-D13). */
export type AdminModuleRequest = {
  id: string;
  companyId: string;
  companyName: string;
  companySlug: string | null;
  moduleKey: string;
  message: string | null;
  requestedBy: { id: string; name: string | null; email: string | null } | null;
  requestedAt: string;
};

export function useAdminModuleRequests() {
  const { data, error, isLoading, mutate } = useSWR<{ success: boolean; items: AdminModuleRequest[]; pagination: Pagination }>(
    '/api/admin/module-requests?limit=20',
    fetchJson,
    swrOptions
  );
  return { requests: data?.items ?? [], pagination: data?.pagination ?? null, isLoading, error: error as ApiError | undefined, mutate };
}

/** Admin mutation error: the server message (often an i18n key) + its field errors. */
export class AdminRequestError extends ApiError {
  constructor(
    message: string,
    status: number,
    readonly fieldErrors: Record<string, string[]>,
    readonly extra: Record<string, unknown>
  ) {
    super(message, status);
  }
}

/** JSON request to an admin route; throws AdminRequestError on a non-2xx answer. */
export async function sendAdminJson<T>(url: string, method: 'POST' | 'PATCH' | 'DELETE', body?: unknown): Promise<T> {
  const response = await fetch(url, {
    method,
    headers: body === undefined ? undefined : { 'Content-Type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const payload = (await response.json().catch(() => ({}))) as Record<string, unknown>;
  if (!response.ok || payload.success === false) {
    const { message, fieldErrors, ...extra } = payload;
    throw new AdminRequestError(
      typeof message === 'string' && message ? message : `HTTP ${response.status}`,
      response.status,
      (fieldErrors as Record<string, string[]> | undefined) ?? {},
      extra
    );
  }
  return payload as T;
}
