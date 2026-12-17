import type { Metadata } from 'next';
import { headers } from 'next/headers';

import { PublicShareView } from '@/components/share/PublicShareView';
import { preferredShareLocale } from '@/lib/share/locale';

/** M03/F5: public page of a secure share link (no CRM shell, no login, never indexed). */
export const metadata: Metadata = {
  title: 'ROBY-HUB',
  robots: { index: false, follow: false, nocache: true, googleBot: { index: false, follow: false } },
  referrer: 'no-referrer',
};

export default async function SharePage({ params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  const locale = preferredShareLocale((await headers()).get('accept-language'));
  return <PublicShareView token={token} locale={locale} />;
}
