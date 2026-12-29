'use client';

import { useEffect, useState, type FormEvent } from 'react';

import { FileSpreadsheetIcon, Loader2Icon, PencilIcon, PlusIcon, SearchIcon, Trash2Icon } from 'lucide-react';
import { toast } from 'sonner';
import useSWR from 'swr';

import { unitText } from '@/lib/units/display';
import { MoneyOrHidden } from '@/components/business/MoneyOrHidden';
import { useLocale } from '@/components/providers/locale-provider';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { UnitInput } from '@/components/ui/unit-input';
import { Label } from '@/components/ui/label';
import { Skeleton } from '@/components/ui/skeleton';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { apiFieldErrors, apiMessageText, buildKey, sendBusinessRequest } from '@/hooks/business-query';
import { fetchJson } from '@/hooks/useCustomFields';
import type { Pagination } from '@/hooks/useMaterials';
import { ClientImportFileError, parseClientImportFile, type ClientImportTable } from '@/lib/clients/import';
import { translate, type TranslationLocale } from '@/lib/i18n/messages';
import { toDecimalText, toPriceText } from '@/lib/materials/ui-format';
import {
  guessSupplierCatalogueMapping,
  isSupplierCatalogueHeader,
  setSupplierCatalogueMappingField,
  SUPPLIER_CATALOGUE_FIELDS,
  supplierCatalogueRow,
  type SupplierCatalogueField,
  type SupplierCatalogueMapping,
} from '@/lib/purchasing/supplier-catalogue-import';
import { parseDecimalInput } from '@/lib/tenders/review-editor';

type CatalogueItem = {
  _id: string;
  supplierId: string;
  reference: string | null;
  name: string;
  unit: string | null;
  packaging: { label: string; contentQty: number | null } | null;
  listPriceExclTax?: number | null;
  category: string | null;
  negotiatedPriceExclTax?: number | null;
  negotiatedAt: string | null;
  updatedAt: string | null;
};
type ListResponse = { items: CatalogueItem[]; pagination: Pagination; categories: string[]; withPrices: boolean };
type ImportReport = { dryRun: boolean; created: number; updated: number; skipped: Array<{ row: number; field: string; message: string }> };

function packText(locale: TranslationLocale, packaging: CatalogueItem['packaging'], unit: string | null) {
  if (!packaging) return '–';
  return packaging.contentQty ? `${packaging.label} · ${toDecimalText(packaging.contentQty, locale === 'fr' ? 'fr' : 'en')}${unit ? ` ${unitText(unit)}` : ''}` : packaging.label;
}

/** Add / edit one supplier article (réf., désignation, unité, conditionnement, prix tarif, prix négocié, catégorie). */
function ItemDialog({ supplierId, item, withPrices, onOpenChange, onSaved }: { supplierId: string; item: CatalogueItem | null; withPrices: boolean; onOpenChange: (open: boolean) => void; onSaved: () => void }) {
  const { locale } = useLocale();
  const lang = locale === 'fr' ? 'fr' : 'en';
  const t = (key: string, vars?: Record<string, string | number>) => translate(locale, `purchasing.catalogue.${key}`, vars);
  const [values, setValues] = useState(() => ({
    reference: item?.reference ?? '',
    name: item?.name ?? '',
    unit: item?.unit ?? '',
    packLabel: item?.packaging?.label ?? '',
    packContent: item?.packaging?.contentQty ? toDecimalText(item.packaging.contentQty, lang) : '',
    listPrice: typeof item?.listPriceExclTax === 'number' ? toPriceText(item.listPriceExclTax, lang) : '',
    negotiatedPrice: typeof item?.negotiatedPriceExclTax === 'number' ? toPriceText(item.negotiatedPriceExclTax, lang) : '',
    category: item?.category ?? '',
  }));
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [saving, setSaving] = useState(false);
  const set = (key: keyof typeof values) => (event: { target: { value: string } }) => setValues((current) => ({ ...current, [key]: event.target.value }));

  async function submit(event: FormEvent) {
    event.preventDefault();
    const price = (text: string) => (text.trim() ? parseDecimalInput(text, 4) : null);
    const content = values.packContent.trim() ? parseDecimalInput(values.packContent, 3) : null;
    const next: Record<string, string> = {};
    if (price(values.listPrice) === undefined) next.listPriceExclTax = translate(locale, 'purchasing.validation.invalidPrice');
    if (price(values.negotiatedPrice) === undefined) next.negotiatedPriceExclTax = translate(locale, 'purchasing.validation.invalidPrice');
    if (content === undefined) next.packaging = translate(locale, 'materials.validation.invalidQuantity');
    if (Object.keys(next).length) {
      setErrors(next);
      return;
    }
    const body: Record<string, unknown> = {
      reference: values.reference,
      name: values.name,
      unit: values.unit,
      category: values.category,
      packaging: values.packLabel.trim() ? { label: values.packLabel, contentQty: content ?? null } : null,
    };
    if (withPrices) {
      body.listPriceExclTax = price(values.listPrice);
      body.negotiatedPriceExclTax = price(values.negotiatedPrice);
    }
    setSaving(true);
    const result = item
      ? await sendBusinessRequest(`/api/suppliers/${supplierId}/catalogue/${item._id}`, 'PATCH', body)
      : await sendBusinessRequest(`/api/suppliers/${supplierId}/catalogue`, 'POST', body);
    setSaving(false);
    if (!result.ok) {
      const fields = apiFieldErrors(locale, result.errors);
      const field = (result.payload?.field as string | undefined) ?? null;
      setErrors(Object.keys(fields).length ? fields : field ? { [field]: apiMessageText(locale, result.message) } : { form: apiMessageText(locale, result.message) });
      return;
    }
    toast.success(item ? t('saved') : t('created'));
    onSaved();
    onOpenChange(false);
  }

  const field = (key: keyof typeof values, label: string, errorKey: string, props: Record<string, unknown> = {}) => (
    <div className="space-y-1.5">
      <Label htmlFor={`sc-${key}`}>{label}</Label>
      <Input id={`sc-${key}`} value={values[key]} onChange={set(key)} aria-invalid={Boolean(errors[errorKey])} data-testid={`supplier-catalogue-${key}`} {...props} />
      {errors[errorKey] ? <p className="text-xs text-red-700 dark:text-red-300">{errors[errorKey]}</p> : null}
    </div>
  );

  return (
    <Dialog open onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[calc(100dvh-1rem)] overflow-y-auto sm:max-w-lg" data-testid="supplier-catalogue-item-dialog">
        <DialogHeader>
          <DialogTitle>{item ? t('editTitle') : t('addTitle')}</DialogTitle>
          <DialogDescription>{t('itemDescription')}</DialogDescription>
        </DialogHeader>
        <form className="space-y-3" onSubmit={submit} noValidate>
          {field('name', t('colName'), 'name', { maxLength: 300 })}
          <div className="grid grid-cols-2 gap-3">
            {field('reference', t('colReference'), 'reference', { maxLength: 80 })}
            <div className="space-y-1.5">
              <Label htmlFor="sc-unit">{t('colUnit')}</Label>
              <UnitInput id="sc-unit" locale={locale} value={values.unit} onChange={(unit) => setValues((current) => ({ ...current, unit }))} invalid={Boolean(errors.unit)} testId="supplier-catalogue-unit" />
              {errors.unit ? <p className="text-xs text-red-700 dark:text-red-300">{errors.unit}</p> : null}
            </div>
            {field('packLabel', t('packLabel'), 'packaging', { maxLength: 60, placeholder: t('packLabelPlaceholder') })}
            {field('packContent', t('packContent'), 'packaging.contentQty', { inputMode: 'decimal', placeholder: '24' })}
            {withPrices ? field('listPrice', t('colListPrice'), 'listPriceExclTax', { inputMode: 'decimal' }) : null}
            {withPrices ? field('negotiatedPrice', t('colNegotiated'), 'negotiatedPriceExclTax', { inputMode: 'decimal' }) : null}
          </div>
          {field('category', t('colCategory'), 'category', { maxLength: 120 })}
          {errors.form ? (
            <p className="text-sm text-red-700 dark:text-red-300" role="alert">
              {errors.form}
            </p>
          ) : null}
          <DialogFooter>
            <Button type="button" variant="outline" onClick={() => onOpenChange(false)} disabled={saving}>
              {t('cancel')}
            </Button>
            <Button type="submit" disabled={saving} data-testid="supplier-catalogue-save">
              {saving ? <Loader2Icon className="size-4 animate-spin" aria-hidden /> : null}
              {t('save')}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

/** Import the supplier's price list: file → columns (guessed, adjustable) → preview (server dry run) → import. */
function ImportDialog({ supplierId, onOpenChange, onDone }: { supplierId: string; onOpenChange: (open: boolean) => void; onDone: () => void }) {
  const { locale } = useLocale();
  const t = (key: string, vars?: Record<string, string | number>) => translate(locale, `purchasing.catalogue.${key}`, vars);
  const [table, setTable] = useState<ClientImportTable | null>(null);
  const [mapping, setMapping] = useState<SupplierCatalogueMapping>([]);
  const [report, setReport] = useState<ImportReport | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function readFile(file: File | null | undefined) {
    if (!file) return;
    setError(null);
    setReport(null);
    try {
      const parsed = await parseClientImportFile(new Uint8Array(await file.arrayBuffer()), file.name, isSupplierCatalogueHeader);
      setTable(parsed);
      setMapping(guessSupplierCatalogueMapping(parsed.headers));
    } catch (err) {
      setTable(null);
      setError(t(`fileErrors.${err instanceof ClientImportFileError ? err.code : 'unreadable'}`));
    }
  }

  const rows = table ? table.rows.map((row) => ({ row: row.row, ...supplierCatalogueRow(row.cells, mapping) })) : [];
  const localIssues = rows.filter((row) => row.issues.length > 0);
  const hasName = mapping.includes('name');

  async function run(dryRun: boolean) {
    if (!table) return;
    setBusy(true);
    const result = await sendBusinessRequest<{ report: ImportReport }>(`/api/suppliers/${supplierId}/catalogue/import`, 'POST', {
      dryRun,
      rows: rows.filter((row) => row.issues.length === 0).map((row) => ({ row: row.row, body: row.body })),
    });
    setBusy(false);
    if (!result.ok) {
      setError(apiMessageText(locale, result.message));
      return;
    }
    setReport(result.data.report);
    if (!dryRun) {
      toast.success(t('imported', { created: result.data.report.created, updated: result.data.report.updated }));
      onDone();
      onOpenChange(false);
    }
  }

  return (
    <Dialog open onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[calc(100dvh-1rem)] overflow-y-auto sm:max-w-3xl" data-testid="supplier-catalogue-import">
        <DialogHeader>
          <DialogTitle>{t('importTitle')}</DialogTitle>
          <DialogDescription>{t('importDescription')}</DialogDescription>
        </DialogHeader>
        <div className="space-y-3">
          <label htmlFor="sc-import-file" className="flex min-h-14 cursor-pointer items-center justify-center gap-2 rounded-lg border border-dashed px-3 text-sm font-medium hover:bg-muted/40">
            <FileSpreadsheetIcon className="size-5" aria-hidden />
            {t('chooseFile')}
          </label>
          <input id="sc-import-file" type="file" accept=".xlsx,.csv,text/csv,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" className="sr-only" onChange={(event) => void readFile(event.target.files?.[0])} data-testid="supplier-catalogue-import-file" />
          {error ? (
            <p className="text-sm text-red-700 dark:text-red-300" role="alert">
              {error}
            </p>
          ) : null}
          {table ? (
            <>
              <p className="text-sm">{t('rowsRead', { count: table.rows.length })}</p>
              <div className="overflow-x-auto rounded-lg border">
                <table className="w-full text-xs">
                  <thead>
                    <tr>
                      {table.headers.map((header, column) => (
                        <th key={`${header}-${column}`} className="border-b p-2 text-left align-top font-normal">
                          <span className="block truncate font-semibold">{header || t('columnN', { n: column + 1 })}</span>
                          <select
                            className="mt-1 h-8 w-full rounded border bg-background px-1"
                            value={mapping[column] ?? ''}
                            aria-label={t('columnFor', { header: header || String(column + 1) })}
                            onChange={(event) => {
                              setReport(null);
                              setMapping((current) => setSupplierCatalogueMappingField(current, column, (event.target.value || null) as SupplierCatalogueField | null));
                            }}
                            data-testid={`supplier-catalogue-map-${column}`}
                          >
                            <option value="">{t('ignore')}</option>
                            {SUPPLIER_CATALOGUE_FIELDS.map((value) => (
                              <option key={value} value={value}>
                                {t(`fields.${value}`)}
                              </option>
                            ))}
                          </select>
                        </th>
                      ))}
                    </tr>
                  </thead>
                  <tbody>
                    {table.rows.slice(0, 5).map((row) => (
                      <tr key={row.row}>
                        {table.headers.map((_, column) => (
                          <td key={column} className="max-w-40 truncate border-b p-2">
                            {row.cells[column] ?? ''}
                          </td>
                        ))}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              {!hasName ? <p className="text-sm text-amber-800 dark:text-amber-200">{t('nameColumnRequired')}</p> : null}
              {localIssues.length > 0 ? (
                <p className="text-xs text-amber-800 dark:text-amber-200">
                  {t('rowsWithIssues', { count: localIssues.length, rows: localIssues.slice(0, 10).map((row) => row.row).join(', ') })}
                </p>
              ) : null}
              {report ? (
                <div className="rounded-lg border bg-muted/40 p-3 text-sm" data-testid="supplier-catalogue-import-report">
                  <p className="font-medium">{t('previewResult', { created: report.created, updated: report.updated, skipped: report.skipped.length })}</p>
                  {report.skipped.length > 0 ? (
                    <ul className="mt-1 space-y-0.5 text-xs">
                      {report.skipped.slice(0, 10).map((entry) => (
                        <li key={`${entry.row}-${entry.field}`}>{t('skippedRow', { row: entry.row, message: apiMessageText(locale, entry.message) })}</li>
                      ))}
                    </ul>
                  ) : null}
                </div>
              ) : null}
            </>
          ) : null}
        </div>
        <DialogFooter>
          <Button type="button" variant="outline" onClick={() => onOpenChange(false)} disabled={busy}>
            {t('cancel')}
          </Button>
          {report?.dryRun ? (
            <Button type="button" onClick={() => void run(false)} disabled={busy || !hasName} data-testid="supplier-catalogue-import-confirm">
              {busy ? <Loader2Icon className="size-4 animate-spin" aria-hidden /> : null}
              {t('importConfirm', { count: report.created + report.updated })}
            </Button>
          ) : (
            <Button type="button" onClick={() => void run(true)} disabled={busy || !table || !hasName} data-testid="supplier-catalogue-import-preview">
              {busy ? <Loader2Icon className="size-4 animate-spin" aria-hidden /> : null}
              {t('preview')}
            </Button>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

/**
 * Client spec 21 Dec 2026 §5.1: the supplier's own catalogue on its record — list (réf., désignation, unité,
 * conditionnement, prix tarif, prix négocié, catégorie), search, add / edit / delete, import of its price list.
 */
export function SupplierCataloguePanel({ supplierId, canEdit }: { supplierId: string; canEdit: boolean }) {
  const { locale } = useLocale();
  const t = (key: string, vars?: Record<string, string | number>) => translate(locale, `purchasing.catalogue.${key}`, vars);
  const [searchInput, setSearchInput] = useState('');
  const [search, setSearch] = useState('');
  const [page, setPage] = useState(1);
  const [dialog, setDialog] = useState<{ kind: 'item'; item: CatalogueItem | null } | { kind: 'import' } | { kind: 'delete'; item: CatalogueItem } | null>(null);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    const timer = window.setTimeout(() => {
      setSearch(searchInput.trim());
      setPage(1);
    }, 300);
    return () => window.clearTimeout(timer);
  }, [searchInput]);
  const { data, isLoading, error, mutate } = useSWR<ListResponse>(buildKey(`/api/suppliers/${supplierId}/catalogue`, { search, page, limit: 25 }), fetchJson, { revalidateOnFocus: false, keepPreviousData: true });
  const items = data?.items ?? [];
  const withPrices = data?.withPrices ?? false;

  async function remove(item: CatalogueItem) {
    setBusy(true);
    const result = await sendBusinessRequest(`/api/suppliers/${supplierId}/catalogue/${item._id}`, 'DELETE');
    setBusy(false);
    if (!result.ok) {
      toast.error(apiMessageText(locale, result.message));
      return;
    }
    toast.success(t('deleted', { name: item.name }));
    setDialog(null);
    void mutate();
  }

  return (
    <section className="space-y-3" data-testid="supplier-catalogue">
      <div className="flex flex-col gap-2 sm:flex-row sm:items-end sm:justify-between">
        <div className="relative sm:w-72">
          <Label htmlFor="sc-search" className="sr-only">
            {t('search')}
          </Label>
          <SearchIcon className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted-foreground" aria-hidden />
          <Input id="sc-search" className="h-10 pl-9" maxLength={100} placeholder={t('search')} value={searchInput} onChange={(event) => setSearchInput(event.target.value)} data-testid="supplier-catalogue-search" />
        </div>
        {canEdit ? (
          <div className="flex flex-wrap gap-2">
            <Button type="button" variant="outline" onClick={() => setDialog({ kind: 'import' })} data-testid="supplier-catalogue-import-open">
              <FileSpreadsheetIcon className="size-4" aria-hidden />
              {t('import')}
            </Button>
            <Button type="button" onClick={() => setDialog({ kind: 'item', item: null })} data-testid="supplier-catalogue-add">
              <PlusIcon className="size-4" aria-hidden />
              {t('add')}
            </Button>
          </div>
        ) : null}
      </div>
      {error ? (
        <p className="text-sm text-red-700 dark:text-red-300">{t('loadFailed')}</p>
      ) : isLoading && items.length === 0 ? (
        <Skeleton className="h-40 w-full rounded-xl" />
      ) : items.length === 0 ? (
        <p className="rounded-lg border bg-muted/30 p-4 text-sm text-muted-foreground" data-testid="supplier-catalogue-empty">
          {search ? t('emptyFiltered') : t('empty')}
        </p>
      ) : (
        <div className="overflow-x-auto rounded-xl border bg-card">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>{t('colReference')}</TableHead>
                <TableHead>{t('colName')}</TableHead>
                <TableHead>{t('colUnit')}</TableHead>
                <TableHead>{t('colPackaging')}</TableHead>
                {withPrices ? <TableHead className="text-right">{t('colListPrice')}</TableHead> : null}
                {withPrices ? <TableHead className="text-right">{t('colNegotiated')}</TableHead> : null}
                <TableHead>{t('colCategory')}</TableHead>
                {canEdit ? <TableHead className="text-right">{t('colActions')}</TableHead> : null}
              </TableRow>
            </TableHeader>
            <TableBody>
              {items.map((item) => (
                <TableRow key={item._id} data-testid={`supplier-catalogue-row-${item._id}`}>
                  <TableCell className="text-xs whitespace-nowrap">{item.reference ?? '–'}</TableCell>
                  <TableCell className="max-w-72 font-medium">
                    <span className="block truncate">{item.name}</span>
                  </TableCell>
                  <TableCell className="text-xs">{unitText(item.unit) || '–'}</TableCell>
                  <TableCell className="text-xs whitespace-nowrap">{packText(locale, item.packaging, item.unit)}</TableCell>
                  {withPrices ? (
                    <TableCell className="text-right whitespace-nowrap">
                      <MoneyOrHidden euros={item.listPriceExclTax} fallback="–" />
                    </TableCell>
                  ) : null}
                  {withPrices ? (
                    <TableCell className="text-right font-semibold whitespace-nowrap">
                      <MoneyOrHidden euros={item.negotiatedPriceExclTax} fallback="–" />
                    </TableCell>
                  ) : null}
                  <TableCell className="text-xs">{item.category ?? '–'}</TableCell>
                  {canEdit ? (
                    <TableCell className="text-right whitespace-nowrap">
                      <Button type="button" variant="ghost" size="icon" className="size-8" aria-label={t('editNamed', { name: item.name })} onClick={() => setDialog({ kind: 'item', item })}>
                        <PencilIcon className="size-4" aria-hidden />
                      </Button>
                      <Button type="button" variant="ghost" size="icon" className="size-8" aria-label={t('deleteNamed', { name: item.name })} onClick={() => setDialog({ kind: 'delete', item })}>
                        <Trash2Icon className="size-4" aria-hidden />
                      </Button>
                    </TableCell>
                  ) : null}
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </div>
      )}
      {data?.pagination && data.pagination.totalPages > 1 ? (
        <div className="flex items-center justify-between gap-2 text-xs text-muted-foreground">
          <span>{t('total', { count: data.pagination.total })}</span>
          <span className="flex gap-2">
            <Button variant="outline" size="sm" disabled={page <= 1} onClick={() => setPage((value) => value - 1)}>
              {t('previous')}
            </Button>
            <Button variant="outline" size="sm" disabled={page >= data.pagination.totalPages} onClick={() => setPage((value) => value + 1)}>
              {t('next')}
            </Button>
          </span>
        </div>
      ) : null}
      {dialog?.kind === 'item' ? <ItemDialog supplierId={supplierId} item={dialog.item} withPrices={withPrices} onOpenChange={(open) => (open ? null : setDialog(null))} onSaved={() => void mutate()} /> : null}
      {dialog?.kind === 'import' ? <ImportDialog supplierId={supplierId} onOpenChange={(open) => (open ? null : setDialog(null))} onDone={() => void mutate()} /> : null}
      {dialog?.kind === 'delete' ? (
        <Dialog open onOpenChange={(open) => (open ? null : setDialog(null))}>
          <DialogContent className="sm:max-w-md" data-testid="supplier-catalogue-delete">
            <DialogHeader>
              <DialogTitle>{t('deleteTitle', { name: dialog.item.name })}</DialogTitle>
              <DialogDescription>{t('deleteDescription')}</DialogDescription>
            </DialogHeader>
            <DialogFooter>
              <Button type="button" variant="outline" onClick={() => setDialog(null)} disabled={busy}>
                {t('cancel')}
              </Button>
              <Button type="button" variant="destructive" onClick={() => void remove(dialog.item)} disabled={busy} data-testid="supplier-catalogue-delete-confirm">
                {busy ? <Loader2Icon className="size-4 animate-spin" aria-hidden /> : <Trash2Icon className="size-4" aria-hidden />}
                {t('delete')}
              </Button>
            </DialogFooter>
          </DialogContent>
        </Dialog>
      ) : null}
    </section>
  );
}
