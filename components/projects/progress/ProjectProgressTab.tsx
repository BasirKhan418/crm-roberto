'use client';

import EmptyState from '@/components/ui/EmptyState';
import { useLocale } from '@/components/providers/locale-provider';
import { translate } from '@/lib/i18n/messages';

/**
 * M07/F1 (agent A): Progress tab. Placeholder registered by the lead before Wave 2 so no two agents edit app/projects/[id]/page.tsx;
 * the owning agent replaces this body (keep the export name and the props).
 */
export function ProjectProgressTab({ projectId }: { projectId: string }) {
  const { locale } = useLocale();
  return (
    <div data-testid="project-progress-tab" data-project-id={projectId}>
      <EmptyState message={translate(locale, 'progress.tabLabel')} />
    </div>
  );
}
