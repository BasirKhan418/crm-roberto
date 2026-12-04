'use client';

import useSWR from 'swr';

import { sendBusinessRequest } from '@/hooks/business-query';
import { fetchJson, type ApiError } from '@/hooks/useCustomFields';
import type { IndustryTemplateInput, UpdateIndustryTemplateInput } from '@/lib/templates/validate-template';

type Localized = { en: string; fr: string };

/** GET /api/admin/templates item (db/repository/industry-templates.ts AdminTemplateListItem, JSON). */
export type AdminTemplateListItem = {
  key: string;
  name: Localized;
  description: Localized;
  icon: string;
  version: number;
  isPublished: boolean;
  sortOrder: number;
  companiesUsing: number;
  counts: { customFields: number; workflows: number; terminology: number; productUnits: number; dashboardWidgets: number; moduleKeys: number };
  updatedAt: string | null;
};

/** GET /api/admin/templates/[key] item (IndustryTemplateRecord + companiesUsing, JSON). */
export type AdminTemplateRecord = IndustryTemplateInput & { version: number; isPublished: boolean; companiesUsing: number; updatedAt?: string };

/** GET /api/admin/modules item (subset the Modules tab reads). */
export type AdminModuleOption = { key: string; name: Localized; category: string; isActive: boolean; sortOrder: number };
/** GET /api/admin/plans item (subset the General tab reads). */
export type AdminPlanOption = { key: string; name: Localized; isActive: boolean };

export const ADMIN_TEMPLATES_KEY = '/api/admin/templates';
export const adminTemplateKey = (key: string) => `/api/admin/templates/${encodeURIComponent(key)}`;
export const adminTemplateExportUrl = (key: string) => `/api/admin/templates/${encodeURIComponent(key)}/export`;

export function useAdminTemplateList() {
  const { data, error, isLoading, mutate } = useSWR<{ success: boolean; items: AdminTemplateListItem[] }>(ADMIN_TEMPLATES_KEY, fetchJson, { revalidateOnFocus: false });
  return { items: data?.items ?? [], error: error as ApiError | undefined, isLoading, mutate };
}

export function useAdminTemplate(key: string | null) {
  const { data, error, isLoading, mutate } = useSWR<{ success: boolean; item: AdminTemplateRecord }>(key ? adminTemplateKey(key) : null, fetchJson, {
    revalidateOnFocus: false,
    shouldRetryOnError: false,
  });
  return { item: data?.item ?? null, error: error as ApiError | undefined, isLoading, mutate };
}

export function useAdminModuleOptions() {
  const { data, error, isLoading } = useSWR<{ success: boolean; items: AdminModuleOption[] }>('/api/admin/modules', fetchJson, { revalidateOnFocus: false, shouldRetryOnError: false });
  return { items: data?.items ?? [], error: error as ApiError | undefined, isLoading };
}

export function useAdminPlanOptions() {
  const { data } = useSWR<{ success: boolean; items: AdminPlanOption[] }>('/api/admin/plans', fetchJson, { revalidateOnFocus: false, shouldRetryOnError: false });
  return data?.items ?? [];
}

export function createAdminTemplate(body: { key: string; name: Localized }) {
  return sendBusinessRequest<{ success: boolean; item: AdminTemplateRecord }>(ADMIN_TEMPLATES_KEY, 'POST', body);
}

export function updateAdminTemplate(key: string, body: UpdateIndustryTemplateInput) {
  return sendBusinessRequest<{ success: boolean; item: AdminTemplateRecord }>(adminTemplateKey(key), 'PATCH', body);
}

export function duplicateAdminTemplate(sourceKey: string, body: { key: string; name?: Localized }) {
  return sendBusinessRequest<{ success: boolean; item: AdminTemplateRecord }>(`${adminTemplateKey(sourceKey)}/duplicate`, 'POST', body);
}

export function importAdminTemplate(template: Record<string, unknown>, key?: string) {
  return sendBusinessRequest<{ success: boolean; item: AdminTemplateRecord }>(`${ADMIN_TEMPLATES_KEY}/import`, 'POST', key ? { template, key } : { template });
}
