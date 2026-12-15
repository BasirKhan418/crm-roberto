import type { Metadata } from 'next';

import { PublicCompletionView } from '@/components/projects/completion/public/PublicCompletionView';

/** M07/F4: public completion-report acceptance page (secure link; no CRM shell, no login, never indexed). */
export const metadata: Metadata = {
  title: 'ROBY HUB',
  robots: { index: false, follow: false, nocache: true, googleBot: { index: false, follow: false } },
  referrer: 'no-referrer',
};

export default async function PublicCompletionPage({ params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  return <PublicCompletionView token={token} />;
}
