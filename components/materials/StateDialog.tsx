'use client';

import { useRef, type ReactNode } from 'react';

import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { cn } from '@/lib/utils';

/**
 * M06/F1–F2: a dialog opened from state (no DialogTrigger). Radix would send the focus to <body> on close; the element
 * focused when it opened (the opener button) gets it back, as in components/planning/assign-dialog.tsx.
 */
export function StateDialog({
  open,
  onOpenChange,
  title,
  description,
  children,
  className,
  testId,
  initialFocusSelector,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  title: string;
  description?: string;
  children: ReactNode;
  className?: string;
  testId?: string;
  /** Field focused on open. Never `autoFocus` inside: it takes the focus before the opener is remembered. */
  initialFocusSelector?: string;
}) {
  const returnFocusRef = useRef<HTMLElement | null>(null);
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent
        className={cn('sm:max-w-md', className)}
        data-testid={testId}
        onOpenAutoFocus={(event) => {
          returnFocusRef.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
          const content = event.currentTarget instanceof HTMLElement ? event.currentTarget : null;
          const field = initialFocusSelector ? content?.querySelector<HTMLElement>(initialFocusSelector) : null;
          if (field) {
            event.preventDefault();
            field.focus();
          }
        }}
        onCloseAutoFocus={(event) => {
          const target = returnFocusRef.current;
          returnFocusRef.current = null;
          if (target && target.isConnected) {
            event.preventDefault();
            target.focus();
          }
        }}
      >
        <DialogHeader>
          <DialogTitle>{title}</DialogTitle>
          {description ? <DialogDescription>{description}</DialogDescription> : <DialogDescription className="sr-only">{title}</DialogDescription>}
        </DialogHeader>
        {children}
      </DialogContent>
    </Dialog>
  );
}
