'use client';

import { useEffect, useState } from 'react';

import { CoinsIcon, HistoryIcon, PackagePlusIcon, PencilIcon, PlusIcon, ScaleIcon, SearchIcon, ShoppingCartIcon, SlidersHorizontalIcon } from 'lucide-react';

import { unitText } from '@/lib/units/display';
import { MoneyOrHidden } from '@/components/business/MoneyOrHidden';
import { AdjustStockDialog } from '@/components/materials/AdjustStockDialog';
import { LowStockBadge } from '@/components/materials/material-badges';
import { MaterialFormPanel } from '@/components/materials/MaterialFormPanel';
import { MovementsPanel } from '@/components/materials/MovementsPanel';
import { NewPriceRequestDialog } from '@/components/purchasing/NewPriceRequestDialog';
import { PriceHistoryDialog } from '@/components/purchasing/PriceHistoryDialog';
import { QuickOrderDialog } from '@/components/purchasing/QuickOrderDialog';
import { useLocale } from '@/components/providers/locale-provider';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import EmptyState from '@/components/ui/EmptyState';
import ErrorMessage from '@/components/ui/ErrorMessage';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Skeleton } from '@/components/ui/skeleton';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { useIsMobile } from '@/hooks/use-mobile';
import { useMaterials, useRefreshMaterials, type MaterialItem } from '@/hooks/useMaterials';
import { translate } from '@/lib/i18n/messages';
import type { MaterialsUiAccess } from '@/lib/materials/ui-access';
import { formatPackBreakdown, hasPack, packsText, quantityWithUnit, suggestedRefill } from '@/lib/materials/packs';
import { formatQuantity, formatQuantityWithUnit } from '@/lib/materials/ui-format';
import { cn } from '@/lib/utils';
import { looksLikeQuantity } from '@/lib/units/catalog';

const PAGE_SIZE = 20;

type Dialog =
  | { kind: 'create'; name?: string }
  | { kind: 'edit'; material: MaterialItem }
  | { kind: 'adjust'; material: MaterialItem }
  | { kind: 'receive'; material: MaterialItem }
  | { kind: 'movements'; material: MaterialItem }
  | { kind: 'order'; material: MaterialItem }
  | { kind: 'priceRequest'; material: MaterialItem }
  | { kind: 'history'; material: MaterialItem }
  | null;
type SortKey = 'name' | 'supplier' | 'category' | 'available';

/**
 * M06/F1: the materials catalogue (GET /api/materials): search, low-stock and active filters, a table on desktop and
 * cards on phones, create / edit (Sheet), "Adjust stock" (materials:manage) and "Movements" (ledger drawer).
 * The purchase price column exists only when the API returned prices (M06-D5).
 */
export function MaterialsWorkspace({ access, canPickSupplier, canOrder = false }: { access: MaterialsUiAccess; canPickSupplier: boolean; canOrder?: boolean }) {
  const { locale } = useLocale();
  const isMobile = useIsMobile();
  const t = (key: string, vars?: Record<string, string | number>) => translate(locale, `materials.ui.${key}`, vars);
  const p = (key: string, vars?: Record<string, string | number>) => translate(locale, `purchasing.stock.${key}`, vars);
  const lang = locale === 'fr' ? 'fr' : 'en';
  const [supplierFilter, setSupplierFilter] = useState('');
  const [categoryFilter, setCategoryFilter] = useState('');
  const [sort, setSort] = useState<SortKey>('name');
  const [searchInput, setSearchInput] = useState('');
  const [search, setSearch] = useState('');
  // The low-stock notification links to /materials?lowStock=true: open the list on that filter (the workspace mounts
  // in the browser, once the user is loaded).
  const [lowStock, setLowStock] = useState(() => typeof window !== 'undefined' && new URLSearchParams(window.location.search).get('lowStock') === 'true');
  const [activeFilter, setActiveFilter] = useState<'true' | 'false' | ''>('true');
  const [page, setPage] = useState(1);
  const [dialog, setDialog] = useState<Dialog>(null);
  const refresh = useRefreshMaterials();

  useEffect(() => {
    const timer = window.setTimeout(() => {
      setSearch(searchInput.trim());
      setPage(1);
    }, 300);
    return () => window.clearTimeout(timer);
  }, [searchInput]);

  const { materials, pagination, filters, isLoading, error, mutate } = useMaterials({
    search,
    lowStock: lowStock ? 'true' : '',
    isActive: activeFilter,
    supplierId: supplierFilter,
    category: categoryFilter,
    sort: sort === 'name' ? '' : sort,
    page,
    limit: PAGE_SIZE,
  });
  const showPrice = materials.some((material) => typeof material.purchasePriceExclTax === 'number');
  const hasFilters = Boolean(search || lowStock || activeFilter !== 'true' || supplierFilter || categoryFilter);
  // Client spec 21 Dec 2026 §5.2: « 50 tubes · 2 palettes + 2 tubes » when the article has a pack.
  const stockText = (material: MaterialItem, value: number) => (hasPack(material.packaging) ? formatPackBreakdown(value, material.unit, material.packaging, lang) : formatQuantity(locale, value));
  // A suggested order is whole packs: « 1 palette (24 tubes) » reads better than « 24 tubes · 1 palette + 0 tube ».
  const orderText = (material: MaterialItem, value: number) => {
    const pack = material.packaging;
    if (!hasPack(pack) || value % pack.contentQty !== 0) return stockText(material, value);
    return `${packsText(value / pack.contentQty, pack, lang)} (${quantityWithUnit(value, material.unit, lang)})`;
  };
  const suggestion = (material: MaterialItem) => {
    const refill = suggestedRefill({ available: material.available, reorderLevel: material.reorderLevel, packaging: material.packaging });
    return refill > 0 ? refill : null;
  };

  const availableCell = (material: MaterialItem) => (
    <span className="inline-flex flex-wrap items-center gap-1.5">
      <span className={cn('font-semibold tabular-nums', material.lowStock && 'text-red-700 dark:text-red-300')} data-testid={`materials-available-${material._id}`}>
        {stockText(material, material.available)}
      </span>
      {material.lowStock ? <LowStockBadge locale={locale} testId={`materials-low-${material._id}`} /> : null}
    </span>
  );

  const actions = (material: MaterialItem, mobile: boolean) => (
    <div className={cn('flex flex-wrap gap-2', mobile ? '' : 'justify-end')}>
      {access.canEdit ? (
        <Button type="button" variant="ghost" size="sm" className="min-h-11 sm:min-h-8" onClick={() => setDialog({ kind: 'edit', material })} aria-label={t('editNamed', { name: material.name })} data-testid={`materials-edit-${material._id}`}>
          <PencilIcon className="size-4" aria-hidden />
          {mobile ? t('edit') : null}
        </Button>
      ) : null}
      {access.canEdit ? (
        <Button type="button" variant="outline" size="sm" className="min-h-11 sm:min-h-8" onClick={() => setDialog({ kind: 'receive', material })} data-testid={`materials-receive-${material._id}`}>
          <PackagePlusIcon className="size-4" aria-hidden />
          {p('receive')}
        </Button>
      ) : null}
      {access.canAdjust ? (
        <Button type="button" variant="outline" size="sm" className="min-h-11 sm:min-h-8" onClick={() => setDialog({ kind: 'adjust', material })} data-testid={`materials-adjust-${material._id}`}>
          <SlidersHorizontalIcon className="size-4" aria-hidden />
          {t('adjustStock')}
        </Button>
      ) : null}
      {/* Client spec 21 Dec 2026 §5.3: « Commander » (known supplier → order) and « Demander un prix » next to the stock. */}
      {canOrder && (material.supplier || canPickSupplier) ? (
        <Button
          type="button"
          variant={material.lowStock ? 'default' : 'outline'}
          size="sm"
          className="min-h-11 sm:min-h-8"
          onClick={() => setDialog({ kind: 'order', material })}
          data-testid={`materials-order-${material._id}`}
        >
          <ShoppingCartIcon className="size-4" aria-hidden />
          {p('order')}
        </Button>
      ) : null}
      {canOrder && canPickSupplier ? (
        <Button type="button" variant="outline" size="sm" className="min-h-11 sm:min-h-8" onClick={() => setDialog({ kind: 'priceRequest', material })} data-testid={`materials-price-request-${material._id}`}>
          <ScaleIcon className="size-4" aria-hidden />
          {p('requestPrice')}
        </Button>
      ) : null}
      {(material.priceHistory?.length ?? 0) > 0 ? (
        <Button type="button" variant="ghost" size="sm" className="min-h-11 sm:min-h-8" onClick={() => setDialog({ kind: 'history', material })} data-testid={`materials-history-${material._id}`}>
          <CoinsIcon className="size-4" aria-hidden />
          {p('history')}
        </Button>
      ) : null}
      <Button type="button" variant="outline" size="sm" className="min-h-11 sm:min-h-8" onClick={() => setDialog({ kind: 'movements', material })} data-testid={`materials-movements-${material._id}`}>
        <HistoryIcon className="size-4" aria-hidden />
        {t('movements')}
      </Button>
    </div>
  );

  return (
    <div className="space-y-4">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <h1 className="font-heading text-2xl font-bold tracking-tight">{translate(locale, 'materials.entityNamePlural')}</h1>
          <p className="mt-0.5 text-sm text-muted-foreground">{t('subtitle')}</p>
        </div>
        {access.canCreate ? (
          <Button type="button" className="min-h-11 sm:min-h-9" onClick={() => setDialog({ kind: 'create' })} data-testid="materials-create">
            <PlusIcon className="size-4" aria-hidden />
            {t('newMaterial')}
          </Button>
        ) : null}
      </div>

      <div className="flex flex-col gap-3 sm:flex-row sm:flex-wrap sm:items-end">
        <div className="space-y-1.5 sm:min-w-64 sm:flex-1">
          <Label htmlFor="materials-search">{t('search')}</Label>
          <div className="relative">
            <SearchIcon className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted-foreground" aria-hidden />
            <Input id="materials-search" className="h-10 pl-9" maxLength={100} value={searchInput} placeholder={t('searchPlaceholder')} onChange={(event) => setSearchInput(event.target.value)} data-testid="materials-search" />
          </div>
        </div>
        <div className="space-y-1.5 sm:w-48">
          <Label htmlFor="materials-active-filter">{t('activeFilter')}</Label>
          <select
            id="materials-active-filter"
            className="h-10 w-full rounded-md border bg-background px-2 text-sm"
            value={activeFilter}
            onChange={(event) => {
              setActiveFilter(event.target.value as 'true' | 'false' | '');
              setPage(1);
            }}
          >
            <option value="true">{t('activeOnly')}</option>
            <option value="false">{t('inactiveOnly')}</option>
            <option value="">{t('allMaterials')}</option>
          </select>
        </div>
        <div className="space-y-1.5 sm:w-48">
          <Label htmlFor="materials-supplier-filter">{t('supplier')}</Label>
          <select
            id="materials-supplier-filter"
            className="h-10 w-full rounded-md border bg-background px-2 text-sm"
            value={supplierFilter}
            onChange={(event) => {
              setSupplierFilter(event.target.value);
              setPage(1);
            }}
            data-testid="materials-supplier-filter"
          >
            <option value="">{p('allSuppliers')}</option>
            {(filters?.suppliers ?? []).map((supplier) => (
              <option key={supplier._id} value={supplier._id}>
                {supplier.name}
              </option>
            ))}
          </select>
        </div>
        <div className="space-y-1.5 sm:w-48">
          <Label htmlFor="materials-category-filter">{t('fieldCategory')}</Label>
          <select
            id="materials-category-filter"
            className="h-10 w-full rounded-md border bg-background px-2 text-sm"
            value={categoryFilter}
            onChange={(event) => {
              setCategoryFilter(event.target.value);
              setPage(1);
            }}
            data-testid="materials-category-filter"
          >
            <option value="">{p('allCategories')}</option>
            {(filters?.categories ?? []).map((category) => (
              <option key={category} value={category}>
                {category}
              </option>
            ))}
          </select>
        </div>
        <div className="space-y-1.5 sm:w-44">
          <Label htmlFor="materials-sort">{p('sortBy')}</Label>
          <select
            id="materials-sort"
            className="h-10 w-full rounded-md border bg-background px-2 text-sm"
            value={sort}
            onChange={(event) => {
              setSort(event.target.value as SortKey);
              setPage(1);
            }}
            data-testid="materials-sort"
          >
            {(['name', 'supplier', 'category', 'available'] as const).map((value) => (
              <option key={value} value={value}>
                {p(`sort.${value}`)}
              </option>
            ))}
          </select>
        </div>
        <div className="flex min-h-10 items-center gap-2">
          <Checkbox
            id="materials-low-stock"
            checked={lowStock}
            onCheckedChange={(value) => {
              setLowStock(value === true);
              setPage(1);
            }}
            data-testid="materials-low-stock-filter"
          />
          <Label htmlFor="materials-low-stock" className="font-normal">
            {t('lowStockOnly')}
          </Label>
        </div>
      </div>

      {error ? (
        <div className="space-y-2">
          <ErrorMessage message={t('loadFailed')} />
          <Button type="button" variant="outline" size="sm" onClick={() => void mutate()}>
            {t('retry')}
          </Button>
        </div>
      ) : isLoading && materials.length === 0 ? (
        <div className="space-y-2" role="status" aria-label={t('loading')}>
          {Array.from({ length: 6 }).map((_, index) => (
            <Skeleton key={index} className="h-12 w-full rounded-xl" />
          ))}
        </div>
      ) : materials.length === 0 ? (
        <EmptyState message={hasFilters ? t('emptyFiltered') : t('empty')} actionLabel={!hasFilters && access.canCreate ? t('createFirst') : undefined} onAction={() => setDialog({ kind: 'create' })} />
      ) : (
        <>
          {isMobile ? (
            <ul className="space-y-3" data-testid="materials-cards">
              {materials.map((material) => (
                <li key={material._id} className="space-y-2 rounded-2xl border bg-card p-4 shadow-sm" data-testid={`materials-row-${material._id}`}>
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <p className="truncate text-sm font-semibold">{material.name}</p>
                      <p className="truncate text-xs text-muted-foreground">{[material.sku, material.category, material.isActive ? null : t('inactive')].filter(Boolean).join(' · ') || t('noSku')}</p>
                    </div>
                    {material.lowStock ? <LowStockBadge locale={locale} /> : null}
                  </div>
                  <dl className="grid grid-cols-3 gap-2 text-xs">
                    <div>
                      <dt className="text-muted-foreground">{t('onHand')}</dt>
                      <dd className="font-semibold">{formatQuantityWithUnit(locale, material.stockOnHand, material.unit)}</dd>
                    </div>
                    <div>
                      <dt className="text-muted-foreground">{t('reserved')}</dt>
                      <dd className="font-semibold">{formatQuantityWithUnit(locale, material.stockReserved, material.unit)}</dd>
                    </div>
                    <div>
                      <dt className="text-muted-foreground">{t('available')}</dt>
                      <dd className={cn('font-semibold', material.lowStock && 'text-red-700 dark:text-red-300')}>{hasPack(material.packaging) ? stockText(material, material.available) : formatQuantityWithUnit(locale, material.available, material.unit)}</dd>
                    </div>
                  </dl>
                  <dl className="space-y-1 text-xs">
                    <div className="flex justify-between gap-2">
                      <dt className="text-muted-foreground">{t('supplier')}</dt>
                      <dd className="truncate">{material.supplier?.name ?? t('noSupplier')}</dd>
                    </div>
                    {material.location ? (
                      <div className="flex justify-between gap-2">
                        <dt className="text-muted-foreground">{p('location')}</dt>
                        <dd className="truncate">{material.location}</dd>
                      </div>
                    ) : null}
                    {material.lowStock && suggestion(material) ? (
                      <div className="flex justify-between gap-2">
                        <dt className="text-muted-foreground">{p('suggested')}</dt>
                        <dd className="font-semibold">{orderText(material, suggestion(material) as number)}</dd>
                      </div>
                    ) : null}
                    {typeof material.purchasePriceExclTax === 'number' ? (
                      <div className="flex justify-between gap-2">
                        <dt className="text-muted-foreground">{t('purchasePrice')}</dt>
                        <dd>
                          <MoneyOrHidden euros={material.purchasePriceExclTax} /> / {unitText(material.unit)}
                        </dd>
                      </div>
                    ) : null}
                  </dl>
                  {actions(material, true)}
                </li>
              ))}
            </ul>
          ) : (
            <div className="overflow-x-auto rounded-xl border bg-card">
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>{t('colName')}</TableHead>
                    <TableHead>{t('colSku')}</TableHead>
                    <TableHead>{t('colUnit')}</TableHead>
                    <TableHead className="text-right">{t('onHand')}</TableHead>
                    <TableHead className="text-right">{t('reserved')}</TableHead>
                    <TableHead>{t('available')}</TableHead>
                    <TableHead>{t('supplier')}</TableHead>
                    {showPrice ? <TableHead className="text-right">{t('purchasePrice')}</TableHead> : null}
                    <TableHead className="text-right">{t('colActions')}</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {materials.map((material) => (
                    <TableRow key={material._id} data-testid={`materials-row-${material._id}`}>
                      <TableCell className="max-w-64">
                        <span className="block truncate font-semibold">{material.name}</span>
                        {material.category || material.location || !material.isActive ? (
                          <span className="block truncate text-xs text-muted-foreground">
                            {[material.category, material.location ? p('locationShort', { location: material.location }) : null, material.isActive ? null : t('inactive')].filter(Boolean).join(' · ')}
                          </span>
                        ) : null}
                        {material.lowStock && suggestion(material) ? (
                          <span className="block text-xs font-medium text-red-700 dark:text-red-300" data-testid={`materials-suggested-${material._id}`}>
                            {p('suggestedOrder', { quantity: orderText(material, suggestion(material) as number) })}
                          </span>
                        ) : null}
                      </TableCell>
                      <TableCell className="text-xs">{material.sku ?? '–'}</TableCell>
                      <TableCell className="text-xs">
                        {unitText(material.unit)}
                        {looksLikeQuantity(material.unit) ? (
                          <span className="mt-0.5 block text-[11px] font-medium text-amber-800 dark:text-amber-200" data-testid={`materials-unit-warning-${material._id}`}>
                            {t('unitIsQuantityWarning', { unit: material.unit })}
                          </span>
                        ) : null}
                      </TableCell>
                      <TableCell className="text-right tabular-nums">{formatQuantity(locale, material.stockOnHand)}</TableCell>
                      <TableCell className="text-right tabular-nums">{formatQuantity(locale, material.stockReserved)}</TableCell>
                      <TableCell>{availableCell(material)}</TableCell>
                      <TableCell className="max-w-48 truncate text-xs">{material.supplier?.name ?? '–'}</TableCell>
                      {showPrice ? (
                        <TableCell className="text-right whitespace-nowrap">
                          {typeof material.purchasePriceExclTax === 'number' ? <MoneyOrHidden euros={material.purchasePriceExclTax} /> : '–'}
                        </TableCell>
                      ) : null}
                      <TableCell className="text-right whitespace-nowrap">{actions(material, false)}</TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </div>
          )}
          {pagination ? (
            <div className="flex flex-col gap-3 pt-1 sm:flex-row sm:items-center sm:justify-between">
              <p className="text-xs text-muted-foreground">
                {t('page', { page: pagination.page, pages: Math.max(pagination.totalPages, 1) })} · {t('total', { count: pagination.total })}
              </p>
              <div className="flex w-full gap-2 sm:w-auto">
                <Button variant="outline" size="sm" className="min-h-11 flex-1 sm:min-h-8 sm:flex-none" disabled={pagination.page <= 1} onClick={() => setPage((value) => value - 1)}>
                  {t('previous')}
                </Button>
                <Button
                  variant="outline"
                  size="sm"
                  className="min-h-11 flex-1 sm:min-h-8 sm:flex-none"
                  disabled={pagination.totalPages === 0 || pagination.page >= pagination.totalPages}
                  onClick={() => setPage((value) => value + 1)}
                >
                  {t('next')}
                </Button>
              </div>
            </div>
          ) : null}
        </>
      )}

      {dialog?.kind === 'create' || dialog?.kind === 'edit' ? (
        <MaterialFormPanel
          key={dialog.kind === 'edit' ? dialog.material._id : 'create'}
          open
          onOpenChange={(open) => {
            if (!open) setDialog(null);
          }}
          material={dialog.kind === 'edit' ? dialog.material : null}
          initialName={dialog.kind === 'create' ? dialog.name : undefined}
          canViewCost={access.canViewCost}
          canPickSupplier={canPickSupplier}
          onSaved={() => void refresh()}
        />
      ) : null}
      {dialog?.kind === 'adjust' ? <AdjustStockDialog material={dialog.material} onOpenChange={(open) => (open ? null : setDialog(null))} onDone={() => void refresh()} /> : null}
      {dialog?.kind === 'receive' ? <AdjustStockDialog mode="receive" material={dialog.material} onOpenChange={(open) => (open ? null : setDialog(null))} onDone={() => void refresh()} /> : null}
      {dialog?.kind === 'order' ? <QuickOrderDialog material={dialog.material} onOpenChange={(open) => (open ? null : setDialog(null))} /> : null}
      {dialog?.kind === 'history' ? <PriceHistoryDialog material={dialog.material} onOpenChange={(open) => (open ? null : setDialog(null))} /> : null}
      {dialog?.kind === 'priceRequest' ? (
        <NewPriceRequestDialog
          open
          onOpenChange={(open) => (open ? null : setDialog(null))}
          prefill={{
            materialId: dialog.material._id,
            description: dialog.material.name,
            quantity: suggestion(dialog.material) ?? null,
            unit: dialog.material.unit,
            supplier: dialog.material.supplier ? { id: dialog.material.supplier._id, label: dialog.material.supplier.name, email: null } : null,
          }}
        />
      ) : null}
      {dialog?.kind === 'movements' ? <MovementsPanel material={dialog.material} canViewPurchaseOrders={access.canViewPurchaseOrders} onOpenChange={(open) => (open ? null : setDialog(null))} /> : null}
    </div>
  );
}
