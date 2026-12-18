'use client';

import Link from 'next/link';

import { translate } from '@/lib/i18n/messages';
import type { AgendaMode } from '@/lib/calendar/feed-rules';
import { cn } from '@/lib/utils';

export type AgendaTab = AgendaMode | 'planning';

/**
 * Approved compact mockups (18 Dec 2026): one header for the Agenda and the Planning — the title and the tabs
 * « Agenda général | Agenda interne | Tout afficher | Planning métier (garage: Planning atelier) » on one line.
 * The agenda tabs stay on /calendar (?tab=), the planning tab is /planning.
 */
export function AgendaHeader({
  locale,
  active,
  showAgenda,
  showPlanning,
  workshop,
  onAgendaTab,
}: {
  locale: 'en' | 'fr';
  active: AgendaTab;
  showAgenda: boolean;
  showPlanning: boolean;
  workshop: boolean;
  /** On /calendar the agenda tabs switch in place; elsewhere they are links. */
  onAgendaTab?: (mode: AgendaMode) => void;
}) {
  const t = (key: string) => translate(locale, `planner.${key}`);
  const tabs: Array<{ key: AgendaTab; label: string }> = [
    ...(showAgenda
      ? (['general', 'internal', 'all'] as const).map((key) => ({ key, label: t(`tabs.${key}`) }))
      : []),
    ...(showPlanning ? [{ key: 'planning' as const, label: t(workshop ? 'tabs.planning_workshop' : 'tabs.planning_field') }] : []),
  ];
  const tabClass = (on: boolean) =>
    cn(
      // Mockup: text tabs, the active one in the navy accent and underlined.
      'inline-flex min-h-11 items-center border-b-2 px-1.5 text-sm font-semibold whitespace-nowrap transition-colors sm:min-h-8',
      on ? 'border-primary text-primary' : 'border-transparent text-muted-foreground hover:text-foreground'
    );

  return (
    <div className="flex min-w-0 flex-wrap items-center gap-x-4 gap-y-1">
      <h1 className="font-heading text-xl font-bold tracking-tight">{t('title')}</h1>
      {tabs.length > 1 ? (
        <nav aria-label={t('title')} className="-mx-1 flex max-w-full gap-3 overflow-x-auto px-1" data-testid="agenda-tabs">
          {tabs.map((tab) => {
            const on = tab.key === active;
            if (tab.key !== 'planning' && onAgendaTab) {
              const mode = tab.key;
              return (
                <button key={tab.key} type="button" className={tabClass(on)} aria-current={on ? 'page' : undefined} onClick={() => onAgendaTab(mode)} data-testid={`agenda-tab-${tab.key}`}>
                  {tab.label}
                </button>
              );
            }
            return (
              <Link
                key={tab.key}
                href={tab.key === 'planning' ? '/planning' : `/calendar?tab=${tab.key}`}
                className={tabClass(on)}
                aria-current={on ? 'page' : undefined}
                data-testid={`agenda-tab-${tab.key}`}
              >
                {tab.label}
              </Link>
            );
          })}
        </nav>
      ) : null}
    </div>
  );
}
