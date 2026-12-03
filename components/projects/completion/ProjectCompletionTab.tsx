'use client';

import EmptyState from '@/components/ui/EmptyState';
import { useLocale } from '@/components/providers/locale-provider';
import { translate } from '@/lib/i18n/messages';

/**
 * M07/F4 (agent C): Completion tab. Placeholder registered by the lead before Wave 2 so no two agents edit app/projects/[id]/page.tsx;
 * the owning agent replaces this body (keep the export name and the props).
 */
export function ProjectCompletionTab({ projectId }: { projectId: string }) {
  const { locale } = useLocale();
  return (
    <div data-testid="project-completion-tab" data-project-id={projectId}>
      <EmptyState message={translate(locale, 'completion.tabLabel')} />
    </div>
  );
}
