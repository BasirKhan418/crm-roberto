'use client';

import { ArrowDown, ArrowUp, ArrowUpDown, CopyIcon, EllipsisVerticalIcon, PackageIcon, PencilIcon, SquarePenIcon, Trash2Icon, WrenchIcon } from 'lucide-react';

import { CustomFieldCardValues, CustomFieldCells, CustomFieldHeads, useCustomFieldColumns } from '@/components/custom-fields/customFieldColumns';
import { useLocale } from '@/components/providers/locale-provider';
import { PriceDisplay } from '@/components/ui/PriceDisplay';
import { Thumbnail } from '@/components/ui/thumbnail';
import { formatPercentNumber, intlNumberLocale } from '@/lib/i18n/number-format';
import { Button } from '@/components/ui/button';
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger } from '@/components/ui/dropdown-menu';
import { Skeleton } from '@/components/ui/skeleton';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';

export interface CatalogueItem {
  _id: string;
  name: string;
  type: 'product' | 'service';
  priceExcludingTax: number;
  priceIncludingTax?: number;
  vatRate: number;
  currency?: 'EUR';
  description?: string | null;
  /** Client report 16 Dec 2026: unit copied onto a quote line (m², heure…). */
  unit?: string | null;
  attachmentUrl?: string | null;
  attachmentKey?: string | null;
  attachmentMimeType?: string | null;
  attachmentName?: string | null;
  createdAt: string;
  customFields?: Record<string, unknown> | null;
  /** M03/F6: margin % on the sale price, sent only to users who may see the cost (M03-D42). */
  marginPct?: number | null;
  costPriceExcludingTax?: number | null;
}

export type CatalogueSortBy = 'name' | 'priceExcludingTax' | 'createdAt';
export type CatalogueSortOrder = 'asc' | 'desc';
export type CatalogueTableColumnKey = 'type' | 'priceExcludingTax' | 'priceIncludingTax' | 'vatRate' | 'addedDate' | 'description';

interface CatalogueTableProps {
  items: CatalogueItem[];
  loading: boolean;
  sortBy: CatalogueSortBy;
  sortOrder: CatalogueSortOrder;
  visibleColumns?: Partial<Record<CatalogueTableColumnKey, boolean>>;
  onSort: (column: CatalogueSortBy) => void;
  onEdit: (item: CatalogueItem) => void;
  onQuickEdit: (item: CatalogueItem) => void;
  onDuplicate: (item: CatalogueItem) => void;
  onDelete: (item: CatalogueItem) => void;
  labels: {
    name: string;
    type: string;
    product: string;
    service: string;
    priceExcludingTax: string;
    priceIncludingTax: string;
    vatRate: string;
    description: string;
    actions: string;
    edit: string;
    quickEdit: string;
    duplicate: string;
    moreActions: string;
    delete: string;
    noDescription: string;
    addedDate: string;
    /** M03/F6: header of the margin column (shown when the API sends margins). */
    marginPct?: string;
    /** G-02: tooltip of "–" in the margin column (no cost price yet). */
    marginUnknown?: string;
  };
}

const truncate = (str: string | null | undefined, n = 60) =>
  str && str.length > n ? `${str.slice(0, n)}...` : str ?? '—';

const typePill = (type: 'product' | 'service') => ({
  fontSize: '11px',
  fontWeight: 500,
  padding: '2px 8px',
  borderRadius: '10px',
  background: type === 'product' ? 'var(--color-background-info)' : '#EEEDFE',
  color: type === 'product' ? 'var(--color-text-info)' : '#3C3489',
});

function SortIcon({ active, order }: { active: boolean; order: CatalogueSortOrder }) {
  if (!active) {
    return <ArrowUpDown aria-hidden className="size-3.5 opacity-50" />;
  }

  return order === 'asc' ? <ArrowUp aria-hidden className="size-3.5" /> : <ArrowDown aria-hidden className="size-3.5" />;
}

/** G-05: every heading shares one style (size, weight, colour, sentence case); a sorted column is darker. */
const HEADING_ROW_CLASS = '[&_th]:text-xs [&_th]:font-semibold [&_th]:text-muted-foreground';

function ariaSort(column: CatalogueSortBy, sortBy: CatalogueSortBy, sortOrder: CatalogueSortOrder) {
  if (column !== sortBy) return 'none' as const;
  return sortOrder === 'asc' ? ('ascending' as const) : ('descending' as const);
}

function SortHeaderButton({
  label,
  column,
  sortBy,
  sortOrder,
  onSort,
}: {
  label: string;
  column: CatalogueSortBy;
  sortBy: CatalogueSortBy;
  sortOrder: CatalogueSortOrder;
  onSort: (column: CatalogueSortBy) => void;
}) {
  const active = sortBy === column;

  return (
    <Button
      type="button"
      variant="ghost"
      className={`-ml-1 h-7 gap-1 px-1 text-xs font-semibold hover:bg-muted hover:text-foreground ${
        active ? 'text-foreground' : 'text-muted-foreground'
      }`}
      onClick={() => onSort(column)}
    >
      <span>{label}</span>
      <SortIcon active={active} order={sortOrder} />
    </Button>
  );
}

export default function CatalogueTable({
  items,
  loading,
  sortBy,
  sortOrder,
  visibleColumns,
  onSort,
  onEdit,
  onQuickEdit,
  onDuplicate,
  onDelete,
  labels,
}: CatalogueTableProps) {
  const { locale } = useLocale();
  const isVisible = (column: CatalogueTableColumnKey) => visibleColumns?.[column] !== false;
  // M03/F6: margin column only when at least one item has both prices (marginPct is stripped otherwise).
  const showMargin = items.some((item) => typeof item.marginPct === 'number');
  // G-03: percentages and dates in the UI language ("17 %", "12,5 %" in French; "17%", "12.5%" in English).
  const marginText = (item: CatalogueItem) =>
    typeof item.marginPct === 'number' ? formatPercentNumber(locale, item.marginPct, 1, 1) : '–';
  const vatText = (item: CatalogueItem) => formatPercentNumber(locale, item.vatRate);
  const dateText = (item: CatalogueItem) => new Date(item.createdAt).toLocaleDateString(intlNumberLocale(locale));
  const cfColumns = useCustomFieldColumns<CatalogueItem>('catalogue');

  function renderActions(item: CatalogueItem, align: 'start' | 'end' = 'end') {
    return (
      <div className="flex items-center justify-end gap-1">
        <Button type="button" size="sm" variant="outline" className="whitespace-nowrap" onClick={() => onEdit(item)}>
          <PencilIcon className="size-3.5" />
          {labels.edit}
        </Button>
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button type="button" size="icon" variant="outline" className="size-8" aria-label={labels.moreActions}>
              <EllipsisVerticalIcon className="size-4" />
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align={align} className="w-48">
            <DropdownMenuItem onSelect={() => onQuickEdit(item)}>
              <SquarePenIcon className="size-4" />
              {labels.quickEdit}
            </DropdownMenuItem>
            <DropdownMenuItem onSelect={() => onDuplicate(item)}>
              <CopyIcon className="size-4" />
              {labels.duplicate}
            </DropdownMenuItem>
            <DropdownMenuSeparator />
            <DropdownMenuItem variant="destructive" onSelect={() => onDelete(item)}>
              <Trash2Icon className="size-4" />
              {labels.delete}
            </DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
      </div>
    );
  }

  return (
    <>
      <div className="space-y-3 md:hidden">
        {loading
          ? Array.from({ length: 5 }).map((_, index) => (
              <div key={`mobile-skeleton-${index}`} className="space-y-3 rounded-xl border border-border/70 p-3">
                <div className="flex items-start justify-between gap-2">
                  <Skeleton className="h-4 w-2/3" />
                  <Skeleton className="h-5 w-16 rounded-full" />
                </div>
                <div className="grid grid-cols-3 gap-2">
                  <Skeleton className="h-4 w-full" />
                  <Skeleton className="h-4 w-full" />
                  <Skeleton className="h-4 w-full" />
                </div>
                <Skeleton className="h-4 w-full" />
                <div className="flex gap-2">
                  <Skeleton className="h-9 flex-1" />
                  <Skeleton className="h-9 flex-1" />
                </div>
              </div>
            ))
          : items.map((item) => (
              <article key={item._id} className="rounded-xl border border-border/70 bg-card/80 p-3.5 shadow-sm">
                {/* Header row: name + type badge */}
                <div className="mb-3 flex items-start justify-between gap-2">
                  <div className="flex min-w-0 items-start gap-2">
                    <Thumbnail
                      src={item.attachmentUrl}
                      mimeType={item.attachmentMimeType}
                      alt={item.attachmentName || item.name}
                      icon={item.type === 'service' ? WrenchIcon : PackageIcon}
                      className="size-9"
                    />
                    <h3 className="line-clamp-2 text-sm font-semibold leading-5">{item.name}</h3>
                  </div>
                  <span className="shrink-0" style={typePill(item.type)}>
                    {item.type === 'product' ? labels.product : labels.service}
                  </span>
                </div>

                <CustomFieldCardValues columns={cfColumns} row={item} />

                {/* Stats grid: clearer on narrow screens */}
                <div className="mb-3 grid grid-cols-2 gap-2 rounded-lg border border-border/60 bg-background px-2.5 py-2 text-xs">
                  {isVisible('priceExcludingTax') ? (
                    <div>
                      <p className="mb-0.5 text-muted-foreground">{labels.priceExcludingTax}</p>
                      <p className="font-medium"><PriceDisplay cents={item.priceExcludingTax} /></p>
                    </div>
                  ) : null}
                  {isVisible('priceIncludingTax') ? (
                    <div>
                      <p className="mb-0.5 text-muted-foreground">{labels.priceIncludingTax}</p>
                      <p className="font-medium"><PriceDisplay cents={item.priceIncludingTax ?? Math.round(item.priceExcludingTax * (1 + item.vatRate / 100))} /></p>
                    </div>
                  ) : null}
                  {showMargin ? (
                    <div>
                      <p className="mb-0.5 text-muted-foreground">{labels.marginPct ?? '%'}</p>
                      <p className="font-medium">{marginText(item)}</p>
                    </div>
                  ) : null}
                  {isVisible('vatRate') ? (
                    <div>
                      <p className="mb-0.5 text-muted-foreground">{labels.vatRate}</p>
                      <p className="font-medium">{vatText(item)}</p>
                    </div>
                  ) : null}
                  {isVisible('addedDate') ? (
                    <div className="col-span-2">
                      <p className="mb-0.5 text-muted-foreground">{labels.addedDate}</p>
                      <p className="font-medium">{dateText(item)}</p>
                    </div>
                  ) : null}
                </div>

                {/* Description */}
                {isVisible('description') && item.description ? (
                  <p className="mb-3 line-clamp-2 text-xs text-muted-foreground">{item.description}</p>
                ) : null}

                {/* Actions */}
                <div className="grid grid-cols-2 gap-2">
                  <Button type="button" size="sm" variant="secondary" className="h-9" onClick={() => onQuickEdit(item)}>
                    <SquarePenIcon className="size-3.5" />
                    {labels.quickEdit}
                  </Button>
                  <div className="flex items-center justify-end gap-2">
                    {renderActions(item, 'end')}
                  </div>
                </div>
              </article>
            ))}
      </div>

      <div className="hidden overflow-x-auto rounded-xl border border-border/70 bg-card md:block">
        <Table className="min-w-160 table-fixed w-full">
          <TableHeader>
            <TableRow className={HEADING_ROW_CLASS}>
              <TableHead style={{ width: '26%' }} aria-sort={ariaSort('name', sortBy, sortOrder)}>
                <SortHeaderButton label={labels.name} column="name" sortBy={sortBy} sortOrder={sortOrder} onSort={onSort} />
              </TableHead>
              {isVisible('type') ? <TableHead style={{ width: '10%' }}>{labels.type}</TableHead> : null}
              {isVisible('priceExcludingTax') ? (
                <TableHead style={{ width: '14%' }} aria-sort={ariaSort('priceExcludingTax', sortBy, sortOrder)}>
                  <SortHeaderButton label={labels.priceExcludingTax} column="priceExcludingTax" sortBy={sortBy} sortOrder={sortOrder} onSort={onSort} />
                </TableHead>
              ) : null}
              {isVisible('priceIncludingTax') ? <TableHead style={{ width: '14%' }}>{labels.priceIncludingTax}</TableHead> : null}
              {isVisible('vatRate') ? <TableHead style={{ width: '8%' }}>{labels.vatRate}</TableHead> : null}
              {showMargin ? <TableHead style={{ width: '8%' }}>{labels.marginPct ?? '%'}</TableHead> : null}
              {isVisible('addedDate') ? (
                <TableHead style={{ width: '12%' }} aria-sort={ariaSort('createdAt', sortBy, sortOrder)}>
                  <SortHeaderButton label={labels.addedDate} column="createdAt" sortBy={sortBy} sortOrder={sortOrder} onSort={onSort} />
                </TableHead>
              ) : null}
              {isVisible('description') ? <TableHead style={{ width: '18%' }}>{labels.description}</TableHead> : null}
              <CustomFieldHeads columns={cfColumns} />
              <TableHead style={{ width: '20%' }} className="text-right">{labels.actions}</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {loading
              ? Array.from({ length: 5 }).map((_, index) => (
                  <TableRow key={`skeleton-row-${index}`}>
                    <TableCell><Skeleton className="h-4 w-4/5" /></TableCell>
                    {isVisible('type') ? <TableCell><Skeleton className="h-5 w-14 rounded-full" /></TableCell> : null}
                    {isVisible('priceExcludingTax') ? <TableCell><Skeleton className="h-4 w-20" /></TableCell> : null}
                    {isVisible('priceIncludingTax') ? <TableCell><Skeleton className="h-4 w-20" /></TableCell> : null}
                    {isVisible('vatRate') ? <TableCell><Skeleton className="h-4 w-10" /></TableCell> : null}
                    {isVisible('addedDate') ? <TableCell><Skeleton className="h-4 w-20" /></TableCell> : null}
                    {isVisible('description') ? <TableCell><Skeleton className="h-4 w-full" /></TableCell> : null}
                    {cfColumns.map((column) => <TableCell key={column.id}><Skeleton className="h-4 w-16" /></TableCell>)}
                    <TableCell><Skeleton className="h-7 w-full" /></TableCell>
                  </TableRow>
                ))
              : items.map((item) => (
                  <TableRow key={item._id}>
                    <TableCell className="font-medium" title={item.name}>
                      <div className="flex min-w-0 items-center gap-2">
                        <Thumbnail
                          src={item.attachmentUrl}
                          mimeType={item.attachmentMimeType}
                          alt={item.attachmentName || item.name}
                          icon={item.type === 'service' ? WrenchIcon : PackageIcon}
                        />
                        <span className="truncate">{item.name}</span>
                      </div>
                    </TableCell>
                    {isVisible('type') ? (
                      <TableCell>
                        <span style={typePill(item.type)}>{item.type === 'product' ? labels.product : labels.service}</span>
                      </TableCell>
                    ) : null}
                    {isVisible('priceExcludingTax') ? (
                      <TableCell className="whitespace-nowrap">
                        <PriceDisplay cents={item.priceExcludingTax} />
                      </TableCell>
                    ) : null}
                    {isVisible('priceIncludingTax') ? (
                      <TableCell className="whitespace-nowrap">
                        <PriceDisplay cents={item.priceIncludingTax ?? Math.round(item.priceExcludingTax * (1 + item.vatRate / 100))} />
                      </TableCell>
                    ) : null}
                    {isVisible('vatRate') ? <TableCell>{vatText(item)}</TableCell> : null}
                    {showMargin ? (
                      <TableCell
                        data-testid={`catalogue-margin-${item._id}`}
                        title={typeof item.marginPct === 'number' ? undefined : labels.marginUnknown}
                      >
                        {marginText(item)}
                      </TableCell>
                    ) : null}
                    {isVisible('addedDate') ? <TableCell>{dateText(item)}</TableCell> : null}
                    {isVisible('description') ? (
                      <TableCell className="truncate" title={item.description ?? labels.noDescription}>{truncate(item.description, 60) || labels.noDescription}</TableCell>
                    ) : null}
                    <CustomFieldCells columns={cfColumns} row={item} />
                    <TableCell>{renderActions(item)}</TableCell>
                  </TableRow>
                ))}
          </TableBody>
        </Table>
      </div>
    </>
  );
}
