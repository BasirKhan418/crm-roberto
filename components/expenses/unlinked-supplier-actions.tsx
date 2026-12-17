'use client';

/**
 * Client report 17 Dec 2026 (R18): a supplier read on the receipt but not linked used to show « <name> (à créer) »
 * with no way to act on it. Two real actions now: « Créer le fournisseur » (creates the supplier with that name and
 * links it to the expense) and « Rattacher » (links an existing supplier). Also offered in the payment dialog.
 */
import { useState } from 'react';

import { Link2Icon, Loader2Icon, PlusIcon } from 'lucide-react';
import { toast } from 'sonner';

import { Button } from '@/components/ui/button';
import { createInlineExpenseSupplier, type ExpenseLookupSupplier } from '@/hooks/useExpenseLookups';
import { localizeServerMessage } from '@/lib/i18n/client-locale';
import { cn } from '@/lib/utils';

type UnlinkedSupplierActionsProps = {
  expenseId: string;
  supplierName: string;
  suppliers: readonly ExpenseLookupSupplier[];
  locale: 'en' | 'fr';
  /** `prompt`: the light banner shown in the payment dialog. */
  variant?: 'inline' | 'prompt';
  disabled?: boolean;
  onLinked: () => Promise<void> | void;
  /** A supplier was created: the caller refreshes its supplier list. */
  onSupplierCreated?: () => Promise<void> | void;
};

const COPY = {
  fr: {
    create: 'Créer le fournisseur',
    link: 'Rattacher',
    pick: 'Choisir un fournisseur existant',
    cancel: 'Annuler',
    created: 'Fournisseur créé et rattaché à la dépense',
    linked: 'Fournisseur rattaché à la dépense',
    failed: 'Impossible de rattacher le fournisseur',
    noSuppliers: 'Aucun fournisseur enregistré',
    prompt: (name: string) => `« ${name} » a été lu sur le justificatif mais n'est rattaché à aucun fournisseur.`,
  },
  en: {
    create: 'Create supplier',
    link: 'Link',
    pick: 'Pick an existing supplier',
    cancel: 'Cancel',
    created: 'Supplier created and linked to the expense',
    linked: 'Supplier linked to the expense',
    failed: 'Unable to link the supplier',
    noSuppliers: 'No supplier yet',
    prompt: (name: string) => `"${name}" was read on the receipt but is not linked to a supplier.`,
  },
} as const;

function normalizedSupplierName(value: string | null | undefined): string {
  return (value || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/\s+/g, ' ')
    .trim()
    .toLowerCase();
}

/** The registered supplier whose name (or company name) matches the one read on the receipt. */
export function findSupplierByName(suppliers: readonly ExpenseLookupSupplier[], name: string): ExpenseLookupSupplier | null {
  const wanted = normalizedSupplierName(name);
  if (!wanted) return null;
  return (
    suppliers.find(
      (supplier) => normalizedSupplierName(supplier.fullName) === wanted || normalizedSupplierName(supplier.companyName) === wanted
    ) ?? null
  );
}

async function linkSupplierToExpense(expenseId: string, supplierId: string, fallbackMessage: string) {
  const response = await fetch(`/api/expenses/${expenseId}`, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ supplierId }),
  });
  const payload = (await response.json().catch(() => null)) as { success?: boolean; message?: string } | null;
  if (!response.ok || !payload?.success) {
    throw new Error(localizeServerMessage(payload?.message || fallbackMessage));
  }
}

export function UnlinkedSupplierActions({
  expenseId,
  supplierName,
  suppliers,
  locale,
  variant = 'inline',
  disabled = false,
  onLinked,
  onSupplierCreated,
}: UnlinkedSupplierActionsProps) {
  const t = COPY[locale];
  const [busy, setBusy] = useState<'create' | 'link' | null>(null);
  const [picking, setPicking] = useState(false);

  async function handleCreate() {
    if (busy) return;
    setBusy('create');
    try {
      // A supplier with the same name (e.g. created by an earlier click whose link failed) is reused, never duplicated.
      const existing = findSupplierByName(suppliers, supplierName);
      const supplierId = existing ? existing._id : (await createInlineExpenseSupplier({ fullName: supplierName }))._id;
      if (!existing) await onSupplierCreated?.();
      await linkSupplierToExpense(expenseId, supplierId, t.failed);
      toast.success(t.created);
      await onLinked();
    } catch (error) {
      toast.error(error instanceof Error ? error.message : t.failed);
    } finally {
      setBusy(null);
    }
  }

  async function handleLink(supplierId: string) {
    if (busy || !supplierId) return;
    setBusy('link');
    try {
      await linkSupplierToExpense(expenseId, supplierId, t.failed);
      toast.success(t.linked);
      setPicking(false);
      await onLinked();
    } catch (error) {
      toast.error(error instanceof Error ? error.message : t.failed);
    } finally {
      setBusy(null);
    }
  }

  const actions = (
    <div className="flex flex-wrap items-center gap-1.5">
      <Button type="button" size="sm" variant="outline" className="h-8" disabled={disabled || Boolean(busy)} onClick={() => void handleCreate()}>
        {busy === 'create' ? <Loader2Icon className="size-3.5 animate-spin" /> : <PlusIcon className="size-3.5" />}
        {t.create}
      </Button>
      {picking ? (
        <>
          <select
            aria-label={t.pick}
            className="h-8 max-w-56 rounded-md border border-input bg-background px-2 text-sm"
            defaultValue=""
            disabled={disabled || Boolean(busy) || suppliers.length === 0}
            onChange={(event) => void handleLink(event.target.value)}
          >
            <option value="">{suppliers.length ? t.pick : t.noSuppliers}</option>
            {suppliers.map((supplier) => (
              <option key={supplier._id} value={supplier._id}>
                {supplier.fullName || supplier.companyName}
              </option>
            ))}
          </select>
          {busy === 'link' ? <Loader2Icon className="size-3.5 animate-spin text-muted-foreground" /> : null}
          <Button type="button" size="sm" variant="ghost" className="h-8" disabled={Boolean(busy)} onClick={() => setPicking(false)}>
            {t.cancel}
          </Button>
        </>
      ) : (
        <Button type="button" size="sm" variant="outline" className="h-8" disabled={disabled || Boolean(busy)} onClick={() => setPicking(true)}>
          <Link2Icon className="size-3.5" />
          {t.link}
        </Button>
      )}
    </div>
  );

  if (variant === 'inline') return actions;

  return (
    <div
      className={cn(
        'space-y-2 rounded-lg border border-amber-300/80 bg-amber-50 p-3 text-sm text-amber-900',
        'dark:border-amber-800/70 dark:bg-amber-950/35 dark:text-amber-100'
      )}
    >
      <p>{t.prompt(supplierName)}</p>
      {actions}
    </div>
  );
}
