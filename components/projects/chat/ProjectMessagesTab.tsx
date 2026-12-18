'use client';

import dynamic from 'next/dynamic';

import { useLocale } from '@/components/providers/locale-provider';
import { Skeleton } from '@/components/ui/skeleton';
import { translate } from '@/lib/i18n/messages';

function MessagesLoading() {
  const { locale } = useLocale();
  return (
    <div className="grid gap-4 md:grid-cols-[minmax(0,20rem)_1fr]" role="status" aria-label={translate(locale, 'projectChat.ui.loadingThreads')} data-testid="chat-loading">
      <div className="space-y-2">
        <Skeleton className="h-14 w-full" />
        <Skeleton className="h-14 w-full" />
        <Skeleton className="h-14 w-full" />
      </div>
      <Skeleton className="hidden h-96 w-full md:block" />
    </div>
  );
}

/**
 * M06/F4: project tab "Messages" (registered in app/(crm)/projects/[id]/page.tsx). The chat UI is loaded only when the tab
 * opens, so it adds nothing to the First Load JS of the project page.
 */
const ProjectMessagesWorkspace = dynamic(() => import('@/components/projects/chat/ProjectMessagesWorkspace').then((module) => module.ProjectMessagesWorkspace), {
  ssr: false,
  loading: MessagesLoading,
});

/** `readOnly` (client report 18 Dec 2026 I4): a cancelled or closed project — the conversations are read, nothing is posted or changed. */
export function ProjectMessagesTab({ projectId, readOnly = false }: { projectId: string; readOnly?: boolean }) {
  return <ProjectMessagesWorkspace projectId={projectId} readOnly={readOnly} />;
}
