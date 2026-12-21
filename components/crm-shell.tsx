'use client';

import type { CSSProperties, ReactNode } from 'react';
import { createContext, useCallback, useContext, useLayoutEffect, useMemo, useState } from 'react';
import { usePathname } from 'next/navigation';

import { AppSidebar } from '@/components/app-sidebar';
import { LicenceBanner } from '@/components/licence-banner';
import { CompanyTerms } from '@/components/providers/company-terms';
import { FeedbackProvider } from '@/components/feedback/feedback-dialog';
import { TrialBanner } from '@/components/trial/trial-banner';
import { TrialUpsellListener } from '@/components/trial/trial-upsell-listener';
import { CrmWorkspaceGuard } from '@/components/workspace-guard';
import FirstVisitGuide from '@/components/onboarding/first-visit-guide';
import { SiteHeader } from '@/components/site-header';
import { NavigationGuardProvider } from '@/components/navigation/NavigationGuardProvider';
import { SidebarInset, SidebarProvider } from '@/components/ui/sidebar';
import { cn } from '@/lib/utils';

interface CrmShellProps {
  title: string;
  children: ReactNode;
  contentClassName?: string;
}

type CrmPageInfo = { title: string; contentClassName?: string };

/** Set by CrmFrame: pages rendered inside it report their title instead of drawing a second frame. */
const CrmFrameContext = createContext<((page: CrmPageInfo) => void) | null>(null);

/**
 * The app frame: sidebar, header and content panel. Rendered once by app/(crm)/layout.tsx so it stays
 * mounted while the user moves between pages (the sidebar keeps its scroll position and never reloads);
 * only the page content changes. `page` is used when the frame is rendered for a single page.
 */
export function CrmFrame({ children, page }: { children: ReactNode; page?: CrmPageInfo }) {
  const pathname = usePathname();
  const [reportedPage, setReportedPage] = useState<CrmPageInfo>({ title: '' });
  const reportPage = useCallback((next: CrmPageInfo) => {
    setReportedPage((previous) =>
      previous.title === next.title && previous.contentClassName === next.contentClassName ? previous : next
    );
  }, []);
  const { title, contentClassName } = page ?? reportedPage;

  const shellTone = useMemo(() => {
    if (pathname.startsWith('/clients') || pathname.startsWith('/contacts')) {
      return 'bg-[#eef4ff] dark:bg-slate-950/20';
    }
    if (pathname.startsWith('/suppliers')) {
      return 'bg-[#eef9f7] dark:bg-slate-950/20';
    }
    if (pathname.startsWith('/catalogue')) {
      return 'bg-[#f2f8ee] dark:bg-slate-950/20';
    }
    if (pathname.startsWith('/quotes')) {
      return 'bg-white dark:bg-slate-950/20';
    }
    if (pathname.startsWith('/invoices')) {
      return 'bg-white dark:bg-slate-950/20';
    }
    if (pathname.startsWith('/notes')) {
      return 'bg-[#f6f1ff] dark:bg-slate-950/20';
    }
    if (pathname.startsWith('/profile') || pathname.startsWith('/settings')) {
      return 'bg-[#eef6fb] dark:bg-slate-950/20';
    }
    if (pathname.startsWith('/dashboard')) {
      return 'bg-[#f3f7fb] dark:bg-slate-950/20';
    }

    return 'bg-[#f5f7fa] dark:bg-slate-950/20';
  }, [pathname]);

  const panelTone = 'rounded-2xl border border-slate-200/80 bg-white dark:border-slate-800/70 dark:bg-slate-950/40';

  return (
    <CrmFrameContext.Provider value={reportPage}>
      {/* Client spec 21 Dec 2026 §1.1: unsaved changes are protected on every way out of a screen. */}
      <NavigationGuardProvider>
      <CompanyTerms />
      <CrmWorkspaceGuard />
      <FeedbackProvider>
      <SidebarProvider
        style={
          {
            '--sidebar-width': 'calc(var(--spacing) * 72)',
            '--header-height': 'calc(var(--spacing) * 12)',
          } as CSSProperties
        }
      >
        <AppSidebar variant="inset" />
        <SidebarInset>
          <SiteHeader title={title} />
          <main className="flex min-h-0 flex-1 flex-col">
            <div
              className={cn(
                '@container/main flex min-h-0 min-w-0 flex-1 flex-col gap-4 px-4 py-4 pb-[calc(1rem+var(--app-safe-area-bottom)+var(--app-keyboard-inset-height))] scroll-pb-[calc(5rem+var(--app-keyboard-inset-height))] lg:px-6 lg:py-6',
                shellTone,
                contentClassName,
              )}
            >
              {/* M09/F1: licence banner (trial ending, payment overdue, cancelled in grace). */}
              <LicenceBanner />
              {/* Universal free trial: days left / read-only notice, and the "subscribe" dialog on any trial refusal. */}
              <TrialBanner />
              <TrialUpsellListener />
              <div className={cn('min-w-0 overflow-x-clip p-3 sm:p-4', panelTone)}>
                <div className="flex min-w-0 flex-col gap-4 *:min-w-0">
                  {children}
                </div>
              </div>
            </div>
          </main>
          <FirstVisitGuide />
        </SidebarInset>
      </SidebarProvider>
      </FeedbackProvider>
      </NavigationGuardProvider>
    </CrmFrameContext.Provider>
  );
}

/**
 * Wraps a CRM page. Inside the shared frame (every page under app/(crm)) it only gives the frame the
 * page's title and spacing; on its own it draws the whole frame.
 */
export default function CrmShell({ title, children, contentClassName }: CrmShellProps) {
  const reportPage = useContext(CrmFrameContext);

  // Before paint, so the header never shows the previous page's title.
  useLayoutEffect(() => {
    reportPage?.({ title, contentClassName });
  }, [reportPage, title, contentClassName]);

  if (reportPage) {
    return <>{children}</>;
  }
  return <CrmFrame page={{ title, contentClassName }}>{children}</CrmFrame>;
}
