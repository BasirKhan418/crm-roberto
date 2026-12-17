import type { Metadata } from 'next';
import { headers } from 'next/headers';

import { ExternalPortalView } from '@/components/external/ExternalPortalView';
import { preferredShareLocale } from '@/lib/share/locale';

/** M06/F4: public portal of an external participant's magic link (no CRM shell, no login, never indexed). */
export const metadata: Metadata = {
  title: 'ROBY-HUB',
  robots: { index: false, follow: false, nocache: true, googleBot: { index: false, follow: false } },
  referrer: 'no-referrer',
};

export default async function ExternalPortalPage({ params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  const locale = preferredShareLocale((await headers()).get('accept-language'));
  return <ExternalPortalView token={token} initialLocale={locale} />;
}
