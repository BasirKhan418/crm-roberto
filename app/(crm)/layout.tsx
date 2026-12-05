import type { ReactNode } from 'react';

import { CrmFrame } from '@/components/crm-shell';

/**
 * Every CRM page shares this frame (sidebar, header, content panel). It stays mounted while the user moves
 * between pages, so the sidebar does not reload or lose its scroll position; only the page content changes.
 */
export default function CrmLayout({ children }: { children: ReactNode }) {
  return <CrmFrame>{children}</CrmFrame>;
}
