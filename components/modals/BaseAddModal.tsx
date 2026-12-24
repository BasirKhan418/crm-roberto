'use client';

import type { ReactNode } from 'react';

import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { cn } from '@/lib/utils';

interface BaseAddModalProps {
  title: string;
  description: string;
  onClose: () => void;
  children?: ReactNode;
  panelClassName?: string;
  /** False for a window without anything to lose (choices applied at once) or that asks by itself. */
  guard?: boolean;
}

/**
 * Client report 24 Dec 2026 P1-11: the quick « add » windows use the shared dialog, so X, Escape and a click outside
 * ask before dropping what was typed, like every other window.
 */
export default function BaseAddModal({ title, description, onClose, children, panelClassName, guard = true }: BaseAddModalProps) {
  return (
    <Dialog open onOpenChange={(open) => (open ? null : onClose())} guard={guard}>
      <DialogContent className={cn('sm:max-w-md', panelClassName)}>
        <DialogHeader>
          <DialogTitle>{title}</DialogTitle>
          <DialogDescription>{description}</DialogDescription>
        </DialogHeader>
        <div className="w-full min-w-0 space-y-3">{children}</div>
      </DialogContent>
    </Dialog>
  );
}
