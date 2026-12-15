'use client';

import { useState } from 'react';
import Link from 'next/link';
import { UserPlus, Building2, PenLine, FileText, FolderPlusIcon, ReceiptText, SlidersHorizontalIcon, ChevronDownIcon } from 'lucide-react';

import AddClientModal from '@/components/modals/AddClientModal';
import AddNoteModal from '@/components/modals/AddNoteModal';
import AddSupplierModal from '@/components/modals/AddSupplierModal';
import NewInvoiceModal from '@/components/modals/NewInvoiceModal';
import NewQuoteModal from '@/components/modals/NewQuoteModal';
import { Button } from '@/components/ui/button';
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from '@/components/ui/dropdown-menu';
import { useLocale } from '@/components/providers/locale-provider';
import { useAuthMe } from '@/hooks/useAuthMe';
import { useTermFor } from '@/hooks/useTerm';
import { translate } from '@/lib/i18n/messages';
import { canAccessCrmPath, hasModuleActionAccess, isNavPathHidden } from '@/lib/route-access';
import { companyText } from '@/lib/i18n/company-text';

type OpenModal = 'client' | 'supplier' | 'note' | 'quote' | 'invoice' | null;

interface QuickAddButtonsProps {
  onSuccess?: () => void;
  onCustomize?: () => void;
  customizeLabel?: string;
}

/** One style for every button of the row; the main action is the only filled one. */
const BUTTON = 'h-10 min-w-0 justify-center gap-1.5 rounded-xl px-3 text-sm shadow-sm sm:px-4';

/**
 * Quick actions of the dashboard header. Test report v3 I1: three main buttons in one style and sentence case
 * (« Nouveau devis », « Nouveau chantier », « Ajouter un client »); supplier, note and invoice under « Plus ».
 */
export default function QuickAddButtons({ onSuccess, onCustomize, customizeLabel }: QuickAddButtonsProps) {
  const [open, setOpen] = useState<OpenModal>(null);
  const { locale } = useLocale();
  const { user } = useAuthMe();
  const t = companyText({
    en: { client: 'Add client', supplier: 'Add supplier', note: 'Add note', quote: 'New quote', invoice: 'New invoice', more: 'More', customize: 'Customize' },
    fr: { client: 'Ajouter un client', supplier: 'Ajouter un fournisseur', note: 'Ajouter une note', quote: 'Nouveau devis', invoice: 'Nouvelle facture', more: 'Plus', customize: 'Personnaliser' },
  }[locale], locale);
  const canCreateClient = hasModuleActionAccess({ role: user?.role, modulePermissions: user?.modulePermissions, moduleKey: 'clients', action: 'create' });
  const canCreateSupplier = hasModuleActionAccess({ role: user?.role, modulePermissions: user?.modulePermissions, moduleKey: 'suppliers', action: 'create' });
  const canCreateInvoice = hasModuleActionAccess({ role: user?.role, modulePermissions: user?.modulePermissions, moduleKey: 'invoices', action: 'create' });
  const canCreateQuote = hasModuleActionAccess({ role: user?.role, modulePermissions: user?.modulePermissions, moduleKey: 'quotes', action: 'create' });
  // The company's own word: "New IT project", "New engagement", "New job site"…
  const { termLabel } = useTermFor(user?.terminology);
  const canCreateProject =
    !isNavPathHidden('/projects', user?.hiddenModules) &&
    canAccessCrmPath('/projects', user?.role, user?.modulePermissions, user?.featureFlags) &&
    hasModuleActionAccess({ role: user?.role, modulePermissions: user?.modulePermissions, moduleKey: 'projects', action: 'create' });
  const canCreateNote = hasModuleActionAccess({ role: user?.role, modulePermissions: user?.modulePermissions, moduleKey: 'notes', action: 'create' });
  const hasMore = canCreateSupplier || canCreateNote || canCreateInvoice;

  return (
    <>
      <div className="flex w-full flex-wrap items-center gap-2 sm:justify-end lg:w-auto" data-testid="quick-actions">
        {canCreateQuote ? (
          <Button type="button" size="sm" data-tour-create-quote className={BUTTON} onClick={() => setOpen('quote')}>
            <FileText className="size-3.5 shrink-0" strokeWidth={2} />
            {t.quote}
          </Button>
        ) : null}
        {canCreateProject ? (
          <Button asChild variant="outline" size="sm" className={BUTTON}>
            <Link href="/projects?new=1" data-testid="quick-new-project">
              <FolderPlusIcon className="size-3.5 shrink-0" strokeWidth={2} />
              {termLabel(translate(locale, 'projects.ui.newProject'), 'project')}
            </Link>
          </Button>
        ) : null}
        {canCreateClient ? (
          <Button type="button" variant="outline" size="sm" data-tour-create-client className={BUTTON} onClick={() => setOpen('client')}>
            <UserPlus className="size-3.5 shrink-0" strokeWidth={2} />
            {t.client}
          </Button>
        ) : null}
        {hasMore ? (
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button type="button" variant="outline" size="sm" className={BUTTON} data-testid="quick-more" data-tour-quick-more>
                {t.more}
                <ChevronDownIcon className="size-3.5 shrink-0" strokeWidth={2} />
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end" className="min-w-52">
              {canCreateSupplier ? (
                <DropdownMenuItem data-tour-create-supplier data-testid="quick-add-supplier" onSelect={() => setOpen('supplier')}>
                  <Building2 className="size-4" strokeWidth={1.75} />
                  {t.supplier}
                </DropdownMenuItem>
              ) : null}
              {canCreateNote ? (
                <DropdownMenuItem data-tour-create-note data-testid="quick-add-note" onSelect={() => setOpen('note')}>
                  <PenLine className="size-4" strokeWidth={1.75} />
                  {t.note}
                </DropdownMenuItem>
              ) : null}
              {canCreateInvoice ? (
                <DropdownMenuItem data-tour-new-invoice data-testid="quick-add-invoice" onSelect={() => setOpen('invoice')}>
                  <ReceiptText className="size-4" strokeWidth={1.75} />
                  {t.invoice}
                </DropdownMenuItem>
              ) : null}
            </DropdownMenuContent>
          </DropdownMenu>
        ) : null}
        {onCustomize ? (
          <Button type="button" variant="ghost" size="sm" className={BUTTON} onClick={onCustomize} data-testid="dashboard-customize">
            <SlidersHorizontalIcon className="size-3.5" strokeWidth={2} />
            <span className="sm:hidden">{t.customize}</span>
            <span className="hidden sm:inline">{customizeLabel ?? t.customize}</span>
          </Button>
        ) : null}
      </div>

      {open === 'client' ? <AddClientModal onClose={() => setOpen(null)} onSuccess={onSuccess} /> : null}
      {open === 'supplier' ? <AddSupplierModal onClose={() => setOpen(null)} onSuccess={onSuccess} /> : null}
      {open === 'note' ? <AddNoteModal onClose={() => setOpen(null)} onSuccess={onSuccess} /> : null}
      {open === 'quote' ? <NewQuoteModal onClose={() => setOpen(null)} /> : null}
      {open === 'invoice' ? <NewInvoiceModal onClose={() => setOpen(null)} /> : null}
    </>
  );
}