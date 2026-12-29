'use client';

import { useEffect, useRef, useState, type ReactNode } from 'react';

import { XIcon } from 'lucide-react';

import { useLocale } from '@/components/providers/locale-provider';
import { Button } from '@/components/ui/button';
import { Drawer, DrawerClose, DrawerContent, DrawerDescription, DrawerHeader, DrawerTitle } from '@/components/ui/drawer';
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from '@/components/ui/sheet';
import type { WindowGuardOption } from '@/components/ui/window-guard';
import { useIsMobile } from '@/hooks/use-mobile';
import { cn } from '@/lib/utils';

/**
 * Drawer or side sheet, decided when the panel opens. Client report 28 Dec 2026 BUG-12: turning a phone (or narrowing
 * the window) while the panel was open swapped one for the other, which rebuilt the form and lost what was typed.
 */
function usePanelMode(open: boolean): boolean {
  const isMobile = useIsMobile();
  const latest = useRef(isMobile);
  useEffect(() => {
    latest.current = isMobile;
  }, [isMobile]);
  const [kept, setKept] = useState<boolean | null>(null);
  useEffect(() => {
    if (!open) return;
    // The screen size is only known just after the first display (useIsMobile).
    const timer = window.setTimeout(() => setKept(latest.current), 250);
    return () => {
      window.clearTimeout(timer);
      setKept(null);
    };
  }, [open]);
  return kept ?? isMobile;
}

const FOOTER = 'flex shrink-0 justify-end gap-2 border-t bg-popover px-4 pt-3 pb-[calc(0.75rem+env(safe-area-inset-bottom,0px))]';

/**
 * M03/F2: side Sheet on desktop, bottom Drawer below 768 px (same pattern as /settings/workflows).
 * Used by the Business Center forms (project, task, appointment) and the mobile filter panel.
 */
export function ResponsivePanel({
  open,
  onOpenChange,
  title,
  description,
  children,
  footer,
  className,
  testId,
  initialFocusSelector,
  guard,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  title: string;
  description?: string;
  children: ReactNode;
  /** Buttons that stay visible under the scrolling content (a submit button outside its form needs `form={id}`). */
  footer?: ReactNode;
  className?: string;
  testId?: string;
  /** Element focused on open instead of the first field (e.g. the submit button when everything is pre-filled). */
  initialFocusSelector?: string;
  /** Unsaved changes (components/ui/window-guard.tsx): automatic unless set; false for filters and previews. */
  guard?: WindowGuardOption;
}) {
  const isMobile = usePanelMode(open);
  const { locale } = useLocale();
  // M04/T6: panels open from state (no DialogTrigger), so Radix would send focus to <body> on close. The element
  // focused when the panel opens (the opener) gets the focus back when it closes.
  const returnFocusRef = useRef<HTMLElement | null>(null);
  const focusHandlers = {
    // Browser re-test 22 Dec 2026: Escape in an open suggestion list (catalogue search…) closes that list only, never
    // the whole panel with what was typed in it.
    onEscapeKeyDown: (event: KeyboardEvent) => {
      const target = event.target instanceof Element ? event.target : null;
      if (target?.closest('[role="combobox"][aria-expanded="true"]')) event.preventDefault();
    },
    onOpenAutoFocus: (event: Event) => {
      returnFocusRef.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
      if (!initialFocusSelector) return;
      const content = event.currentTarget instanceof HTMLElement ? event.currentTarget : null;
      const target = content?.querySelector<HTMLElement>(initialFocusSelector);
      if (target) {
        event.preventDefault();
        target.focus();
      }
    },
    onCloseAutoFocus: (event: Event) => {
      const target = returnFocusRef.current;
      returnFocusRef.current = null;
      if (target && target.isConnected) {
        event.preventDefault();
        target.focus();
      }
    },
  };
  if (isMobile) {
    return (
      <Drawer open={open} onOpenChange={onOpenChange} guard={guard}>
        {/* clip: with "hidden" the browser could still scroll the drawer itself to a field further down, title and buttons included. */}
        <DrawerContent {...focusHandlers} className={cn('supports-[overflow:clip]:overflow-clip max-h-[calc(var(--app-viewport-height)-0.75rem)]', className)} data-testid={testId}>
          {/* Phones: an explicit close button (a swipe down is not obvious, and Android's back gesture leaves the page). */}
          <DrawerClose asChild>
            <Button type="button" variant="ghost" size="icon" className="absolute top-2 right-2 size-11 rounded-full" aria-label={locale === 'fr' ? 'Fermer' : 'Close'} data-testid="panel-close">
              <XIcon className="size-5" aria-hidden />
            </Button>
          </DrawerClose>
          <DrawerHeader className="px-14">
            <DrawerTitle>{title}</DrawerTitle>
            {description ? <DrawerDescription>{description}</DrawerDescription> : <DrawerDescription className="sr-only">{title}</DrawerDescription>}
          </DrawerHeader>
          {/* relative: hidden absolutely-positioned inputs (Radix checkbox/select) stay inside this scroll area instead of
              stretching the panel itself (a second scrollbar and an empty area below the form). */}
          <div className="relative min-h-0 flex-1 overflow-y-auto px-4 pb-4">{children}</div>
          {footer ? <div className={FOOTER}>{footer}</div> : null}
        </DrawerContent>
      </Drawer>
    );
  }
  return (
    <Sheet open={open} onOpenChange={onOpenChange} guard={guard}>
      <SheetContent {...focusHandlers} side="right" className={cn('w-full gap-0 sm:max-w-xl data-[side=right]:sm:max-w-xl', className)} data-testid={testId}>
        <SheetHeader>
          <SheetTitle>{title}</SheetTitle>
          {description ? <SheetDescription>{description}</SheetDescription> : <SheetDescription className="sr-only">{title}</SheetDescription>}
        </SheetHeader>
        {/* relative: hidden absolutely-positioned inputs (Radix checkbox/select) stay inside this scroll area instead of
              stretching the panel itself (a second scrollbar and an empty area below the form). */}
          <div className="relative min-h-0 flex-1 overflow-y-auto px-4 pb-4">{children}</div>
          {footer ? <div className={FOOTER}>{footer}</div> : null}
      </SheetContent>
    </Sheet>
  );
}
