'use client';

import { useLayoutEffect, useMemo } from 'react';

import { useLocale } from '@/components/providers/locale-provider';
import { useAuthMe } from '@/hooks/useAuthMe';
import { setTranslationAdapter } from '@/lib/i18n/messages';
import { createMessageAdapter } from '@/lib/terminology-client';

/**
 * The company's words (job site, engagement, vehicle file…) in every translated message of the CRM. Rendered once by
 * the CRM frame; removed when the user leaves the CRM (login, Super Admin).
 */
export function CompanyTerms() {
  const { user } = useAuthMe();
  const { refreshLabels } = useLocale();
  const signature = JSON.stringify(user?.terminology ?? {});
  const adapter = useMemo(() => createMessageAdapter(JSON.parse(signature)), [signature]);

  useLayoutEffect(() => {
    if (!adapter) return;
    setTranslationAdapter(adapter);
    refreshLabels();
    return () => setTranslationAdapter(null);
  }, [adapter, refreshLabels]);

  return null;
}
