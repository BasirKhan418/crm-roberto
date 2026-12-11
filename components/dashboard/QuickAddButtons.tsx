'use client';

import { useState } from 'react';
import Link from 'next/link';
import { UserPlus, Building2, PenLine, FileText, FolderPlusIcon, ReceiptText, SlidersHorizontalIcon } from 'lucide-react';

import AddClientModal from '@/components/modals/AddClientModal';
import AddNoteModal from '@/components/modals/AddNoteModal';
import AddSupplierModal from '@/components/modals/AddSupplierModal';
import NewInvoiceModal from '@/components/modals/NewInvoiceModal';
import NewQuoteModal from '@/components/modals/NewQuoteModal';
import { Button } from '@/components/ui/button';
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

export default function QuickAddButtons({ onSuccess, onCustomize, customizeLabel }: QuickAddButtonsProps) {
  const [open, setOpen] = useState<OpenModal>(null);
  const { locale } = useLocale();
  const { user } = useAuthMe();
  const t = companyText({
    en: { client: 'Add Client', supplier: 'Add Supplier', note: 'Add Note', quote: 'New Quote', invoice: 'New Invoice' },
    fr: { client: 'Ajouter Client', supplier: 'Ajouter Fournisseur', note: 'Ajouter Note', quote: 'Nouveau Devis', invoice: 'Nouvelle Facture' },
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

  return (
    <>
      <div className="grid w-full grid-cols-2 gap-2 sm:flex sm:flex-wrap sm:justify-end lg:w-auto">
        {onCustomize ? (
          <Button
            type="button"
            variant="outline"
            size="sm"
            className="col-span-2 h-10 w-full justify-center gap-1.5 rounded-2xl border-0 bg-foreground px-4 text-sm text-background shadow-sm hover:bg-foreground hover:text-background sm:col-span-1 sm:w-auto sm:min-w-44"
            onClick={onCustomize}
          >
            <SlidersHorizontalIcon className="size-3.5" strokeWidth={2} />
            <span className="sm:hidden">{locale === 'fr' ? 'Personnaliser' : 'Customize'}</span>
            <span className="hidden sm:inline">{customizeLabel ?? (locale === 'fr' ? 'Personnaliser' : 'Customize')}</span>
          </Button>
        ) : null}
        {canCreateClient ? (
          <Button
            type="button"
            variant="outline"
            size="sm"
            data-tour-create-client
            className="h-auto min-h-10 min-w-0 justify-center gap-1.5 rounded-2xl whitespace-normal py-2 text-center leading-tight sm:min-w-35 border-indigo-300 bg-white px-2 text-sm text-indigo-700 sm:px-4 shadow-sm hover:border-indigo-400 hover:bg-indigo-50 sm:flex-none dark:border-indigo-700 dark:bg-transparent dark:text-indigo-300 dark:hover:bg-indigo-950/40"
            onClick={() => setOpen('client')}
          >
            <UserPlus className="size-3.5 shrink-0" strokeWidth={2} />
            {t.client}
          </Button>
        ) : null}
        {canCreateSupplier ? (
          <Button
            type="button"
            variant="outline"
            size="sm"
            data-tour-create-supplier
            className="h-auto min-h-10 min-w-0 justify-center gap-1.5 rounded-2xl whitespace-normal py-2 text-center leading-tight sm:min-w-35 border-amber-300 bg-white px-2 text-sm text-amber-700 sm:px-4 shadow-sm hover:border-amber-400 hover:bg-amber-50 sm:flex-none dark:border-amber-700 dark:bg-transparent dark:text-amber-300 dark:hover:bg-amber-950/40"
            onClick={() => setOpen('supplier')}
          >
            <Building2 className="size-3.5 shrink-0" strokeWidth={2} />
            {t.supplier}
          </Button>
        ) : null}
        {canCreateNote ? (
          <Button
            type="button"
            variant="outline"
            size="sm"
            data-tour-create-note
            className="h-auto min-h-10 min-w-0 justify-center gap-1.5 rounded-2xl whitespace-normal py-2 text-center leading-tight sm:min-w-35 border-teal-300 bg-white px-2 text-sm text-teal-700 sm:px-4 shadow-sm hover:border-teal-400 hover:bg-teal-50 sm:flex-none dark:border-teal-700 dark:bg-transparent dark:text-teal-300 dark:hover:bg-teal-950/40"
            onClick={() => setOpen('note')}
          >
            <PenLine className="size-3.5 shrink-0" strokeWidth={2} />
            {t.note}
          </Button>
        ) : null}
        {canCreateQuote ? (
          <Button
            type="button"
            size="sm"
            data-tour-create-quote
            className="h-auto min-h-10 min-w-0 justify-center gap-1.5 rounded-2xl whitespace-normal py-2 text-center leading-tight sm:min-w-35 bg-slate-800 px-2 text-sm text-white sm:px-4 shadow-sm hover:bg-slate-900 sm:flex-none dark:bg-slate-700 dark:hover:bg-slate-600"
            onClick={() => setOpen('quote')}
          >
            <FileText className="size-3.5 shrink-0" strokeWidth={2} />
            {t.quote}
          </Button>
        ) : null}
        {canCreateProject ? (
          <Button
            asChild
            variant="outline"
            size="sm"
            className="h-auto min-h-10 min-w-0 justify-center gap-1.5 rounded-2xl whitespace-normal border-sky-300 bg-white px-2 py-2 text-center text-sm leading-tight text-sky-700 shadow-sm hover:border-sky-400 hover:bg-sky-50 sm:min-w-35 sm:px-4 dark:border-sky-700 dark:bg-transparent dark:text-sky-300 dark:hover:bg-sky-950/40"
          >
            <Link href="/projects?new=1" data-testid="quick-new-project">
              <FolderPlusIcon className="size-3.5 shrink-0" strokeWidth={2} />
              {termLabel(translate(locale, 'projects.ui.newProject'), 'project')}
            </Link>
          </Button>
        ) : null}
        {canCreateInvoice ? (
          <Button
            type="button"
            variant="outline"
            size="sm"
            data-tour-new-invoice
            className="h-auto min-h-10 min-w-0 justify-center gap-1.5 rounded-2xl whitespace-normal py-2 text-center leading-tight sm:min-w-35 border-emerald-300 bg-white px-2 text-sm text-emerald-700 sm:px-4 shadow-sm hover:border-emerald-400 hover:bg-emerald-50 sm:flex-none dark:border-emerald-700 dark:bg-transparent dark:text-emerald-300 dark:hover:bg-emerald-950/40"
            onClick={() => setOpen('invoice')}
          >
            <ReceiptText className="size-3.5 shrink-0" strokeWidth={2} />
            {t.invoice}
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