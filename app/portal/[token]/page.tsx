import type { Metadata } from 'next';
import { headers } from 'next/headers';

import { PortalView } from '@/components/garage/portal/PortalView';
import { preferredShareLocale } from '@/lib/share/locale';

/** Garage portal (§18): customer area / insurer-expert claim view behind a magic link (no CRM shell, never indexed). */
export const metadata: Metadata = {
  title: 'ROBY HUB',
  robots: { index: false, follow: false, nocache: true, googleBot: { index: false, follow: false } },
  referrer: 'no-referrer',
};

export default async function PortalPage({ params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  const locale = preferredShareLocale((await headers()).get('accept-language'));
  return <PortalView token={token} locale={locale} />;
}
