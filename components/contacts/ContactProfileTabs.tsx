'use client';

/** Tabs of a client or supplier profile. Many activities: they wrap on a computer and scroll sideways on a phone. */
import { useEffect, useRef, type ReactNode } from 'react';

import { useLocale } from '@/components/providers/locale-provider';
import { HorizontalScrollArea } from '@/components/ui/horizontal-scroll-area';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { translate } from '@/lib/i18n/messages';

export type ProfileTab = { value: string; label: string; count?: number; content: ReactNode };

export function ContactProfileTabs({ tabs, active, onChange, ...rest }: { tabs: ProfileTab[]; active: string; onChange: (value: string) => void } & Record<`data-${string}`, unknown>) {
  const { locale } = useLocale();
  // A tab from the address that this contact does not have (other role, no permission): the timeline.
  const value = tabs.some((tab) => tab.value === active) ? active : tabs[0]?.value;
  // On a phone the open tab may be outside the row (address with ?tab=): bring it into view, without moving the page.
  const rowRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const row = rowRef.current;
    const tab = row?.querySelector<HTMLElement>('[role="tab"][aria-selected="true"]');
    if (!row || !tab) return;
    row.scrollLeft += tab.getBoundingClientRect().left - row.getBoundingClientRect().left - (row.clientWidth - tab.offsetWidth) / 2;
  }, [value, tabs.length]);
  return (
    <Tabs value={value} onValueChange={onChange} className="min-w-0 gap-4" {...rest}>
      <HorizontalScrollArea viewportRef={rowRef} labels={{ left: translate(locale, 'contacts.previousTabs'), right: translate(locale, 'contacts.nextTabs') }} className="pb-1">
        <TabsList className="h-auto w-max justify-start gap-1.5 rounded-none bg-transparent p-0 group-data-horizontal/tabs:h-auto md:w-full md:flex-wrap" data-testid="contact-tabs">
          {tabs.map((tab) => (
            <TabsTrigger
              key={tab.value}
              value={tab.value}
              data-testid={`contact-tab-${tab.value}`}
              className="h-auto min-h-9 flex-none rounded-full border border-border bg-background px-3 py-1.5 text-sm text-muted-foreground hover:bg-muted data-active:border-primary data-active:bg-primary data-active:text-primary-foreground dark:data-active:border-primary dark:data-active:bg-primary dark:data-active:text-primary-foreground"
            >
              {tab.label}
              {tab.count ? <span className="rounded-full bg-foreground/10 px-1.5 text-[11px] font-semibold tabular-nums">{tab.count}</span> : null}
            </TabsTrigger>
          ))}
        </TabsList>
      </HorizontalScrollArea>
      {tabs.map((tab) => (
        <TabsContent key={tab.value} value={tab.value} className="min-w-0">
          {tab.content}
        </TabsContent>
      ))}
    </Tabs>
  );
}
