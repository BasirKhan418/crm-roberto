'use client';

import useSWR from 'swr';

import { sendBusinessRequest } from '@/hooks/business-query';
import { fetchJson, type ApiError } from '@/hooks/useCustomFields';
import type { PlanLike } from '@/lib/templates/template-editor';

type Localized = { en: string; fr: string };

/** GET /api/settings/templates (db/repository/industry-templates.ts CompanyTemplateOverview, JSON). */
export type CompanyTemplateItem = {
  key: string;
  name: Localized;
  description: Localized;
  icon: string;
  version: number;
  suggestedPlanKey: string | null;
  moduleKeys: string[];
  counts: { customFields: number; workflows: number; terminology: number; productUnits: number; dashboardWidgets: number };
};

export type CompanyTemplatesResponse = {
  success: boolean;
  items: CompanyTemplateItem[];
  current: { industryKey: string | null; appliedTemplates: Array<{ key: string; version: number; appliedAt: string }> };
};

export type TemplatePreviewItem = { template: { key: string; version: number; name: Localized }; plan: PlanLike; planHash: string };
export type TemplateApplyItem = TemplatePreviewItem & { applied: boolean; summary: { create: number; skip: number; conflict: number } };

export const COMPANY_TEMPLATES_KEY = '/api/settings/templates';

/** M09/F6: published templates + the company's industry and applied templates (settings:view). */
export function useCompanyTemplates(enabled = true) {
  const { data, error, isLoading, mutate } = useSWR<CompanyTemplatesResponse>(enabled ? COMPANY_TEMPLATES_KEY : null, fetchJson, { revalidateOnFocus: false });
  return { data: data ?? null, error: error as ApiError | undefined, isLoading, mutate };
}

/** POST /api/settings/templates/preview { key }: the plan + its planHash (no writes). */
export function previewCompanyTemplate(key: string) {
  return sendBusinessRequest<{ success: boolean; item: TemplatePreviewItem }>('/api/settings/templates/preview', 'POST', { key });
}

/** POST /api/settings/templates/apply { key, planHash } (administrator): 409 when the plan changed since the preview. */
export function applyCompanyTemplate(key: string, planHash: string) {
  return sendBusinessRequest<{ success: boolean; item: TemplateApplyItem }>('/api/settings/templates/apply', 'POST', { key, planHash });
}
