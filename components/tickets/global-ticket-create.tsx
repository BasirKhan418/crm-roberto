'use client';

import { useState } from 'react';

import { MessageSquarePlusIcon } from 'lucide-react';

import { CreateTicketDialog } from '@/components/tickets/create-ticket-dialog';
import { Button } from '@/components/ui/button';
import { DropdownMenuItem } from '@/components/ui/dropdown-menu';
import { useLocale } from '@/components/providers/locale-provider';
import { useAuthMe } from '@/hooks/useAuthMe';
import { hasModuleActionAccess } from '@/lib/route-access';

type GlobalTicketCreateProps = {
  trigger?: 'button' | 'menu-item';
  onSelect?: () => void;
};

/** The signed-in user may create tickets (tickets on, tickets:manage). */
export function useCanCreateTicket(): boolean {
  const { user, loading } = useAuthMe();
  return (
    !loading &&
    user?.featureFlags?.tickets !== false &&
    hasModuleActionAccess({ role: user?.role, modulePermissions: user?.modulePermissions, moduleKey: 'tickets', action: 'manage' })
  );
}

/**
 * "New ticket". As a menu item, pass `onSelect` and render the dialog outside the menu (a menu unmounts its content
 * when it closes, which would close the dialog at once).
 */
export function GlobalTicketCreate({ trigger = 'button', onSelect }: GlobalTicketCreateProps) {
  const [open, setOpen] = useState(false);
  const { locale } = useLocale();
  const canCreate = useCanCreateTicket();

  if (!canCreate) {
    return null;
  }

  const label = locale === 'fr' ? 'Nouveau ticket' : 'New ticket';

  return (
    <>
      {trigger === 'menu-item' ? (
        <DropdownMenuItem onSelect={() => (onSelect ? onSelect() : setOpen(true))} data-testid="menu-new-ticket">
          <MessageSquarePlusIcon className="size-4" />
          {label}
        </DropdownMenuItem>
      ) : (
        <Button
          type="button"
          variant="outline"
          size="sm"
          className="h-9 rounded-full px-3"
          aria-label={label}
          onClick={() => setOpen(true)}
        >
          <MessageSquarePlusIcon className="size-4" />
          <span className="hidden sm:inline">{label}</span>
        </Button>
      )}

      {trigger === 'button' || !onSelect ? <CreateTicketDialog open={open} onOpenChange={setOpen} locale={locale} /> : null}
    </>
  );
}
