'use client';

import { useRouter } from 'next/navigation';
import { useState, type FormEvent } from 'react';

import { Loader2Icon, PlusIcon, SendIcon, Trash2Icon, XIcon } from 'lucide-react';
import { toast } from 'sonner';
import useSWR from 'swr';

import { CatalogueSearchInput } from '@/components/catalogue/CatalogueSearchInput';
import { SupplierCombobox } from '@/components/materials/pickers';
import { ItemOrigin } from '@/components/purchasing/ItemOrigin';
import { ProjectSelect, useCanPickProject } from '@/components/projects/ProjectSelect';
import { useLocale } from '@/components/providers/locale-provider';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import { UnitInput } from '@/components/ui/unit-input';
import { apiFieldErrors, apiMessageText, sendBusinessRequest } from '@/hooks/business-query';
import { fetchJson } from '@/hooks/useCustomFields';
import type { PriceRequestItem } from '@/hooks/usePriceRequests';
import { translate } from '@/lib/i18n/messages';
import { unitText } from '@/lib/units/display';
import { readableEmailText, withEmailTokens } from '@/lib/purchasing/email-tokens';
import { parseQuantityText, toDecimalText } from '@/lib/materials/ui-format';
import { createPriceRequestSchema, PRICE_REQUEST_ITEMS_MAX, PRICE_REQUEST_SUPPLIERS_MAX } from '@/validators/price-request.schema';

export type PriceRequestPrefill = {
  materialId?: string | null;
  description: string;
  quantity?: number | null;
  unit?: string | null;
  supplier?: { id: string; label: string; email: string | null } | null;
};

/** `link`: the catalogue article behind the line (UX-25), null for a text typed freely. */
type DraftItem = { key: string; materialId: string | null; supplierItemId: string | null; link: string | null; description: string; quantity: string; unit: string };
type DraftSupplier = { supplierId: string; name: string; email: string; knownEmail: boolean };

let draftCounter = 0;
const nextKey = () => `item-${(draftCounter += 1)}`;

/**
 * Client spec 21 Dec 2026 §5.3 « Demander un prix »: article(s) + quantity (from the materials, any catalogue — own or
 * supplier — or free text), the site concerned, « Besoin pour le », then the same e-mail to N suppliers (3 in general).
 * POST /api/price-requests; opens the comparison page.
 */
export function NewPriceRequestDialog({ open, onOpenChange, prefill, projectId: initialProjectId }: { open: boolean; onOpenChange: (open: boolean) => void; prefill?: PriceRequestPrefill | null; projectId?: string | null }) {
  const router = useRouter();
  const { locale } = useLocale();
  const lang = locale === 'fr' ? 'fr' : 'en';
  const t = (key: string, vars?: Record<string, string | number>) => translate(locale, `purchasing.requests.${key}`, vars);
  const canPickProject = useCanPickProject();
  const [items, setItems] = useState<DraftItem[]>(() => [
    {
      key: nextKey(),
      materialId: prefill?.materialId ?? null,
      supplierItemId: null,
      link: prefill?.materialId ? prefill.description : null,
      description: prefill?.description ?? '',
      quantity: prefill?.quantity ? toDecimalText(prefill.quantity, lang) : '',
      unit: unitText(prefill?.unit),
    },
  ]);
  const [suppliers, setSuppliers] = useState<DraftSupplier[]>(() =>
    prefill?.supplier ? [{ supplierId: prefill.supplier.id, name: prefill.supplier.label, email: prefill.supplier.email ?? '', knownEmail: Boolean(prefill.supplier.email) }] : [],
  );
  const [projectId, setProjectId] = useState(initialProjectId ?? '');
  const [neededBy, setNeededBy] = useState('');
  const { data: template } = useSWR<{ template: { subject: string; body: string } }>(open ? `/api/price-requests/email-template?locale=${lang}` : null, fetchJson, { revalidateOnFocus: false });
  const [subject, setSubject] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  // The company's « Demande de prix » text, shown until the user edits it.
  // Client report 24 Dec 2026 P3-22: words in brackets instead of raw codes; they become the codes again when sent.
  const subjectText = subject ?? readableEmailText(template?.template?.subject ?? '', lang);
  const messageText = message ?? readableEmailText(template?.template?.body ?? '', lang);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [saving, setSaving] = useState(false);

  // P2-21: the real address of each supplier is on screen before anything leaves (a supplier proposed by an article or a
  // stock line comes without it).
  const [lookedUp, setLookedUp] = useState<Record<string, true>>({});
  const missing = suppliers.find((entry) => !entry.knownEmail && !entry.email && !lookedUp[entry.supplierId])?.supplierId ?? null;
  useSWR<{ data: { supplier: { email?: string | null } } }>(open && missing ? `/api/suppliers/${missing}` : null, fetchJson, {
    revalidateOnFocus: false,
    shouldRetryOnError: false,
    onSuccess: (response) => {
      const email = response.data?.supplier?.email?.trim() ?? '';
      if (!missing) return;
      setLookedUp((current) => ({ ...current, [missing]: true }));
      if (email) setSuppliers((current) => current.map((entry) => (entry.supplierId === missing && !entry.email ? { ...entry, email, knownEmail: true } : entry)));
    },
    onError: () => {
      if (missing) setLookedUp((current) => ({ ...current, [missing]: true }));
    },
  });

  const updateItem = (key: string, patch: Partial<DraftItem>) => setItems((current) => current.map((item) => (item.key === key ? { ...item, ...patch } : item)));
  const addSupplier = (picked: { id: string; label: string; email: string | null } | null) => {
    if (!picked) return;
    setSuppliers((current) =>
      current.some((entry) => entry.supplierId === picked.id) || current.length >= PRICE_REQUEST_SUPPLIERS_MAX
        ? current
        : [...current, { supplierId: picked.id, name: picked.label, email: picked.email ?? '', knownEmail: Boolean(picked.email) }],
    );
  };

  async function submit(event: FormEvent) {
    event.preventDefault();
    const body = {
      projectId: projectId || null,
      neededBy: neededBy || null,
      items: items.map((item) => {
        const quantity = parseQuantityText(item.quantity);
        return {
          materialId: item.materialId,
          supplierItemId: item.supplierItemId,
          fromCatalogue: item.link !== null,
          description: item.description,
          quantity: typeof quantity === 'number' ? quantity : item.quantity,
          unit: item.unit,
        };
      }),
      suppliers: suppliers.map((entry) => ({ supplierId: entry.supplierId, email: entry.email })),
      subject: withEmailTokens(subjectText, lang),
      message: withEmailTokens(messageText, lang),
    };
    const check = createPriceRequestSchema.safeParse(body);
    if (!check.success) {
      const next: Record<string, string> = {};
      for (const issue of check.error.issues) {
        const field = issue.path.join('.');
        if (!next[field]) next[field] = apiMessageText(locale, issue.message);
      }
      setErrors(next);
      return;
    }
    setErrors({});
    setSaving(true);
    const result = await sendBusinessRequest<{ item: PriceRequestItem; failed: string[] }>('/api/price-requests', 'POST', check.data);
    setSaving(false);
    if (!result.ok) {
      const fields = apiFieldErrors(locale, result.errors);
      const field = (result.payload?.field as string | undefined) ?? null;
      setErrors(field ? { [field]: apiMessageText(locale, result.message) } : Object.keys(fields).length ? fields : { form: apiMessageText(locale, result.message) });
      return;
    }
    if (result.data.failed.length > 0) toast.warning(t('sentWithFailures', { names: result.data.failed.join(', ') }));
    else toast.success(t('sent', { number: result.data.item.number, count: result.data.item.suppliers.length }));
    onOpenChange(false);
    router.push(`/purchase-orders/price-requests/${result.data.item._id}`);
  }

  const fieldError = (key: string) =>
    errors[key] ? (
      <p className="text-xs text-red-700 dark:text-red-300" role="alert">
        {errors[key]}
      </p>
    ) : null;

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[calc(100dvh-1rem)] overflow-y-auto sm:max-w-2xl" data-testid="price-request-new">
        <DialogHeader>
          <DialogTitle>{t('newTitle')}</DialogTitle>
          <DialogDescription>{t('newDescription')}</DialogDescription>
        </DialogHeader>
        <form className="space-y-4" onSubmit={submit} noValidate>
          <fieldset className="space-y-2">
            <legend className="text-sm font-semibold">{t('items')}</legend>
            {items.map((item, index) => (
              <div key={item.key} className="grid grid-cols-[minmax(0,1fr)_minmax(0,1fr)_auto] items-start gap-2 rounded-lg border p-2 sm:grid-cols-[minmax(0,1fr)_6rem_8rem_auto] sm:border-0 sm:p-0" data-testid={`price-request-item-${index}`}>
                <div className="col-span-3 space-y-1 sm:col-span-1">
                  <Label htmlFor={`pr-item-${item.key}`} className="sr-only">
                    {t('description')}
                  </Label>
                  <CatalogueSearchInput
                    id={`pr-item-${item.key}`}
                    value={item.description}
                    // An article of the stock keeps its link while its text is completed; another one does not.
                    onChange={(text) => updateItem(item.key, item.materialId && text.trim() ? { description: text } : { description: text, materialId: null, supplierItemId: null, link: null })}
                    onPick={(hit) => {
                      // The whole line follows the article picked: its unit, and never the stock article of the line before.
                      updateItem(item.key, {
                        description: hit.name,
                        unit: unitText(hit.unit) || (item.link ? '' : item.unit),
                        materialId: null,
                        supplierItemId: hit.source === 'supplier' ? hit.id : null,
                        link: hit.source === 'supplier' && hit.supplierName ? `${hit.name} (${hit.supplierName})` : hit.name,
                      });
                      // Picking a supplier's article also proposes that supplier.
                      if (hit.source === 'supplier' && hit.supplierId) addSupplier({ id: hit.supplierId, label: hit.supplierName ?? '', email: null });
                    }}
                    locale={locale}
                    placeholder={t('descriptionPlaceholder')}
                    maxLength={500}
                    testId={`price-request-description-${index}`}
                    aria-invalid={Boolean(errors[`items.${index}.description`])}
                  />
                  {item.description.trim() ? <ItemOrigin catalogue={item.link !== null} title={item.link} locale={locale} testId={`price-request-origin-${index}`} /> : null}
                  {fieldError(`items.${index}.description`)}
                </div>
                <div className="space-y-1">
                  <Label htmlFor={`pr-qty-${item.key}`} className="sr-only">
                    {t('quantity')}
                  </Label>
                  <Input
                    id={`pr-qty-${item.key}`}
                    inputMode="decimal"
                    autoComplete="off"
                    placeholder={t('quantity')}
                    value={item.quantity}
                    onChange={(event) => updateItem(item.key, { quantity: event.target.value })}
                    aria-invalid={Boolean(errors[`items.${index}.quantity`])}
                    data-testid={`price-request-quantity-${index}`}
                  />
                  {fieldError(`items.${index}.quantity`)}
                </div>
                <div>
                  <Label htmlFor={`pr-unit-${item.key}`} className="sr-only">
                    {t('unit')}
                  </Label>
                  <UnitInput id={`pr-unit-${item.key}`} locale={locale} placeholder={t('unit')} value={item.unit} onChange={(unit) => updateItem(item.key, { unit })} testId={`price-request-unit-${index}`} />
                </div>
                <Button
                  type="button"
                  variant="ghost"
                  size="icon"
                  className="size-10"
                  disabled={items.length === 1}
                  aria-label={t('removeItem', { index: index + 1 })}
                  onClick={() => setItems((current) => current.filter((entry) => entry.key !== item.key))}
                >
                  <Trash2Icon className="size-4" aria-hidden />
                </Button>
              </div>
            ))}
            {fieldError('items')}
            {items.length < PRICE_REQUEST_ITEMS_MAX ? (
              <Button type="button" variant="outline" size="sm" onClick={() => setItems((current) => [...current, { key: nextKey(), materialId: null, supplierItemId: null, link: null, description: '', quantity: '', unit: '' }])} data-testid="price-request-add-item">
                <PlusIcon className="size-4" aria-hidden />
                {t('addItem')}
              </Button>
            ) : null}
          </fieldset>

          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            {canPickProject ? (
              <div className="space-y-1.5">
                <Label htmlFor="pr-project">{t('project')}</Label>
                <ProjectSelect id="pr-project" value={projectId} onChange={setProjectId} noneLabel={t('noProject')} testId="price-request-project" />
              </div>
            ) : null}
            <div className="space-y-1.5">
              <Label htmlFor="pr-needed-by">{t('neededBy')}</Label>
              <Input id="pr-needed-by" type="date" value={neededBy} onChange={(event) => setNeededBy(event.target.value)} data-testid="price-request-needed-by" />
              {fieldError('neededBy')}
            </div>
          </div>

          <fieldset className="space-y-2">
            <legend className="text-sm font-semibold">{t('suppliers')}</legend>
            <p className="text-xs text-muted-foreground">{t('suppliersHint')}</p>
            {suppliers.length > 0 ? (
              <ul className="space-y-2" data-testid="price-request-suppliers">
                {suppliers.map((entry, index) => (
                  <li key={entry.supplierId} className="flex flex-wrap items-center gap-2 rounded-lg border p-2">
                    <span className="min-w-0 flex-1 truncate text-sm font-medium">{entry.name}</span>
                    <Label htmlFor={`pr-supplier-email-${entry.supplierId}`} className="sr-only">
                      {t('supplierEmail', { name: entry.name })}
                    </Label>
                    <Input
                      id={`pr-supplier-email-${entry.supplierId}`}
                      type="email"
                      className="h-9 w-full sm:w-64"
                      placeholder={t('emailPlaceholder')}
                      value={entry.email}
                      onChange={(event) => setSuppliers((current) => current.map((other) => (other.supplierId === entry.supplierId ? { ...other, email: event.target.value } : other)))}
                      aria-invalid={Boolean(errors[`suppliers.${index}.email`])}
                      data-testid={`price-request-supplier-email-${index}`}
                    />
                    <Button type="button" variant="ghost" size="icon" className="size-9" aria-label={t('removeSupplier', { name: entry.name })} onClick={() => setSuppliers((current) => current.filter((other) => other.supplierId !== entry.supplierId))}>
                      <XIcon className="size-4" aria-hidden />
                    </Button>
                    {errors[`suppliers.${index}.email`] || errors[`suppliers.${index}.supplierId`] ? (
                      <p className="w-full text-xs text-red-700 dark:text-red-300" role="alert">
                        {errors[`suppliers.${index}.email`] || errors[`suppliers.${index}.supplierId`]}
                      </p>
                    ) : null}
                  </li>
                ))}
              </ul>
            ) : null}
            {suppliers.length < PRICE_REQUEST_SUPPLIERS_MAX ? (
              <div className="space-y-1">
                <Label htmlFor="pr-supplier-add" className="sr-only">
                  {t('addSupplier')}
                </Label>
                <SupplierCombobox key={suppliers.length} inputId="pr-supplier-add" selected={null} onSelect={addSupplier} testId="price-request-supplier-add" />
              </div>
            ) : null}
            {fieldError('suppliers')}
          </fieldset>

          <div className="space-y-1.5">
            <Label htmlFor="pr-subject">{t('subject')}</Label>
            <Input id="pr-subject" maxLength={300} value={subjectText} onChange={(event) => setSubject(event.target.value)} data-testid="price-request-subject" />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="pr-message">{t('message')}</Label>
            <Textarea id="pr-message" rows={6} maxLength={5000} value={messageText} onChange={(event) => setMessage(event.target.value)} data-testid="price-request-message" />
            <p className="text-xs text-muted-foreground">{t('messageHint')}</p>
          </div>
          {errors.form ? (
            <p className="text-sm text-red-700 dark:text-red-300" role="alert">
              {errors.form}
            </p>
          ) : null}
          <DialogFooter>
            <Button type="button" variant="outline" className="min-h-11 sm:min-h-9" onClick={() => onOpenChange(false)} disabled={saving}>
              {t('cancel')}
            </Button>
            <Button type="submit" className="min-h-11 sm:min-h-9" disabled={saving} data-testid="price-request-send">
              {saving ? <Loader2Icon className="size-4 animate-spin" aria-hidden /> : <SendIcon className="size-4" aria-hidden />}
              {t('send', { count: suppliers.length })}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
