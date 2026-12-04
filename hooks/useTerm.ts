'use client';

/**
 * M09/F1: company terminology in the UI.
 *
 *   const { term, termLabel } = useTerm();
 *   term('project', { plural: true })        // "Job sites" for a construction company, "Projects" by default
 *   termLabel(t('newProject'), 'project')     // "New job site"; exactly t('newProject') without terminology
 *
 * The map comes from /api/me `user.terminology` (company terminology merged with the applied templates); the
 * precedence is lib/terminology.ts resolveTerm (company → templates → default `terms.*`), not re-implemented here.
 * Pages that already call useAuthMe() use useTermFor(user?.terminology) to avoid a second /api/me request.
 */
import { useMemo } from 'react';

import { useLocale } from '@/components/providers/locale-provider';
import { useAuthMe } from '@/hooks/useAuthMe';
import { createTermFormatter, type TermFormatter, type TerminologyMap } from '@/lib/terminology-client';

export type { TermOptions } from '@/lib/terminology-client';

export function useTermFor(terminology: TerminologyMap | null | undefined): TermFormatter {
  const { locale } = useLocale();
  return useMemo(() => createTermFormatter(terminology ?? null, locale), [terminology, locale]);
}

export function useTerm(): TermFormatter {
  const { user } = useAuthMe();
  return useTermFor(user?.terminology);
}
