import type { Metadata } from 'next';

import { PublicAmendmentView } from '@/components/projects/amendments/PublicAmendmentView';

/** M07/F2 (agent A): the customer's amendment page (no CRM shell, no login, never indexed; public in proxy.ts). */
export const metadata: Metadata = {
  title: 'ROBY',
  robots: { index: false, follow: false, nocache: true, googleBot: { index: false, follow: false } },
  referrer: 'no-referrer',
};

export default async function AmendmentPublicPage({ params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  return <PublicAmendmentView token={token} />;
}
