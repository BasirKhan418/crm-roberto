'use client';

import { useCallback, useMemo } from 'react';

import { useLocale } from '@/components/providers/locale-provider';
import { useTermFor } from '@/hooks/useTerm';
import type { OverviewSection } from '@/lib/contacts/overview';
import { translate } from '@/lib/i18n/messages';
import type { TerminologyMap } from '@/lib/terminology-client';

const TERMS: Partial<Record<OverviewSection, string>> = { projects: 'project', tasks: 'task' };

/** Names of the activities of a profile, with the company's words for projects and tasks (« Chantiers », « Ordres de travail »). */
export function useActivityLabels(terminology: TerminologyMap | null | undefined) {
  const { locale } = useLocale();
  const { termOr } = useTermFor(terminology);
  const label = useCallback(
    (section: OverviewSection, plural: boolean) => {
      const text = translate(locale, `contacts.${plural ? 'sections' : 'one'}.${section}`);
      const term = TERMS[section];
      return term ? termOr(text, term, { plural, capitalize: true }) : text;
    },
    [locale, termOr]
  );
  return useMemo(() => ({ plural: (section: OverviewSection) => label(section, true), singular: (section: OverviewSection) => label(section, false) }), [label]);
}
