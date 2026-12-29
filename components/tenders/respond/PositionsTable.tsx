"use client";

import { Fragment, useEffect, useRef, useState } from "react";

import {
  ChevronDownIcon,
  ChevronRightIcon,
  PlusIcon,
  Trash2Icon,
} from "lucide-react";

import {
  DatasheetList,
  type DatasheetActions,
} from "@/components/tenders/respond/DatasheetList";
import {
  MoneyInput,
  QuantityInput,
  TextCommitInput,
} from "@/components/tenders/respond/fields";
import {
  DELETED_ROW_CLASS,
  DeletedLinesNotice,
  LineDeletionToolbar,
  lineDeletionText,
  LotDeletionButton,
  type LineDeletion,
} from "@/components/tenders/LineDeletion";
import { unitText } from "@/lib/units/display";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { useIsMobile } from "@/hooks/use-mobile";
import { groupNotes, paragraphCount, type NoteGroup } from "@/lib/tenders/note-groups";
import { formatEuros, type TenderPricing } from "@/lib/tenders/pricing";
import type { TenderAttachmentView } from "@/lib/tenders/response";
import { isDeletedRow, type EditorRow } from "@/lib/tenders/review-editor";
import { cn } from "@/lib/utils";

type Locale = "en" | "fr";
type T = (key: string, vars?: Record<string, string | number>) => string;
export type SpecialKind = "option" | "variant" | "pm";

const quantityFormat = (value: number | null, locale: Locale) =>
  value === null
    ? ""
    : new Intl.NumberFormat(locale === "fr" ? "fr-FR" : "en-GB", {
        maximumFractionDigits: 3,
      })
        .format(value)
        .replace(/[\u00a0\u202f]/g, " ");

/**
 * Client spec 21 Dec 2026 §2.4: the positions of the bordereau next to the original. The unit price typed here is the
 * one written in the zones (same state). Quantities stay those of the general contractor, except once the tender is
 * accepted (negotiation, §2.5). Special lines (Option / Variante / PM) can be added; options and variants are out of
 * the total.
 */
export function PositionsTable({
  rows,
  pricing,
  editable,
  negotiable,
  selectedRowId,
  datasheets,
  datasheetActions,
  productRowIds,
  onSelectRow,
  onChangeRow,
  onAddSpecial,
  onRemoveRow,
  deletion,
  locale,
  t,
}: {
  rows: EditorRow[];
  pricing: TenderPricing;
  editable: boolean;
  negotiable: boolean;
  selectedRowId: string | null;
  /** The datasheets attached to each position. */
  datasheets: ReadonlyMap<string, TenderAttachmentView[]>;
  datasheetActions: DatasheetActions;
  /** Positions whose document has a place for the brand and product proposed. */
  productRowIds: ReadonlySet<string>;
  onSelectRow: (rowId: string | null) => void;
  onChangeRow: (rowId: string, patch: Partial<EditorRow>) => void;
  onAddSpecial: (kind: SpecialKind) => void;
  onRemoveRow: (rowId: string) => void;
  /** Client report 24 Dec 2026 §3: lines and lots taken out of the offer. */
  deletion: LineDeletion;
  locale: Locale;
  t: T;
}) {
  const bodyRef = useRef<HTMLTableSectionElement>(null);
  // On a phone the description goes under the figures: the price and the total never leave the screen.
  const compact = useIsMobile();
  const addedSpecialRef = useRef(false);
  const visible = rows.filter(
    (row) =>
      (!row.hidden || isDeletedRow(row)) &&
      !(row.kind === "subtotal" && row.subtotalKind),
  );

  // Client report 28 Dec 2026: the introductory paragraphs are one line, unfolded on demand.
  const entries = groupNotes(visible);
  const [openGroups, setOpenGroups] = useState<ReadonlySet<string>>(() => new Set());
  const toggleGroup = (id: string) =>
    setOpenGroups((current) => {
      const next = new Set(current);
      if (!next.delete(id)) next.add(id);
      return next;
    });

  useEffect(() => {
    if (!selectedRowId) return;
    // Scroll only the table's own box: scrollIntoView would also scroll the page and move the PDF away (browser re-test 22 Dec).
    const row = bodyRef.current?.querySelector<HTMLElement>(`[data-row-id="${CSS.escape(selectedRowId)}"]`);
    const box = row?.closest<HTMLElement>("[data-positions-scroll]");
    if (!row || !box) return;
    // On a phone the table has no frame of its own: the page scrolls.
    if (box.scrollHeight <= box.clientHeight + 1 && compact) {
      row.scrollIntoView({ block: "nearest" });
      return;
    }
    const rowTop = row.getBoundingClientRect().top - box.getBoundingClientRect().top + box.scrollTop;
    const head = box.querySelector("thead")?.getBoundingClientRect().height ?? 0;
    if (rowTop - head < box.scrollTop) box.scrollTop = rowTop - head;
    else {
      // Its product and datasheets are on the line below.
      const detail = row.nextElementSibling as HTMLElement | null;
      const height = row.offsetHeight + (detail?.dataset.detailOf === selectedRowId ? detail.offsetHeight : 0);
      if (rowTop + height > box.scrollTop + box.clientHeight) box.scrollTop = rowTop + height - box.clientHeight;
    }
  }, [selectedRowId, compact]);

  return (
    <div className="flex h-full min-h-0 flex-col">
      <div className="flex items-center gap-2 border-b bg-muted/40 px-3 py-1.5">
        <span className="text-sm font-semibold">
          {t("positions")}
        </span>
        <span
          className={cn(
            "text-sm font-medium",
            pricing.missingPriceRowIds.length
              ? "text-amber-700 dark:text-amber-300"
              : "text-emerald-700 dark:text-emerald-300",
          )}
          data-testid="respond-missing-prices"
        >
          {pricing.missingPriceRowIds.length
            ? t("missingPrices", { count: pricing.missingPriceRowIds.length })
            : t("allPriced")}
        </span>
        <span className="flex-1" />
        {editable ? (
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button
                type="button"
                variant="outline"
                size="sm"
                data-testid="respond-add-special"
              >
                <PlusIcon className="size-4" aria-hidden />
                {t("addSpecial")}
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent
              align="end"
              // The new line focuses its description: the menu must not give the focus back to its button.
              onCloseAutoFocus={(event) => {
                if (!addedSpecialRef.current) return;
                addedSpecialRef.current = false;
                event.preventDefault();
                // Its mount-time focus was lost inside the open menu: focus the new line's description now.
                const field = bodyRef.current?.querySelector<HTMLInputElement>('input[data-autofocus-select="true"]');
                field?.focus();
                field?.select();
              }}
            >
              <DropdownMenuItem
                onSelect={() => { addedSpecialRef.current = true; onAddSpecial("option"); }}
                data-testid="respond-add-option"
              >
                {t("specialOption")}
              </DropdownMenuItem>
              <DropdownMenuItem
                onSelect={() => { addedSpecialRef.current = true; onAddSpecial("variant"); }}
                data-testid="respond-add-variant"
              >
                {t("specialVariant")}
              </DropdownMenuItem>
              <DropdownMenuItem
                onSelect={() => { addedSpecialRef.current = true; onAddSpecial("pm"); }}
                data-testid="respond-add-pm"
              >
                {t("specialPm")}
              </DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
        ) : null}
      </div>
      {editable ? (
        <LineDeletionToolbar deletion={deletion} className="border-b px-3 py-1.5" />
      ) : null}
      <div className="min-h-0 flex-1 overflow-auto" data-positions-scroll>
        <table
          className="w-full table-fixed border-collapse text-sm"
          data-testid="respond-positions"
        >
          <thead className="sticky top-0 z-[1] bg-background text-[13px] text-foreground shadow-[0_1px_0_var(--border)]">
            <tr>
              {editable ? (
                <th scope="col" className="w-9 px-2 py-2 text-left">
                  <input
                    type="checkbox"
                    className="size-4 accent-primary"
                    aria-label={lineDeletionText(locale, "selectAll")}
                    checked={
                      visible.length > 0 &&
                      visible.every((row) => deletion.selected.has(row.rowId))
                    }
                    onChange={(event) => deletion.toggleAll(event.target.checked)}
                    data-testid="respond-select-all"
                  />
                </th>
              ) : null}
              <th scope="col" className="w-14 px-2 py-2 text-left font-semibold">
                {t("columns.number")}
              </th>
              {compact ? (
                <th scope="col" className="px-2 py-2 text-left font-semibold">
                  {t("columns.quantity")}
                </th>
              ) : (
                <>
                  <th scope="col" className="px-2 py-2 text-left font-semibold">
                    {t("columns.description")}
                  </th>
                  <th scope="col" className="w-13 px-2 py-2 text-left font-semibold">
                    {t("columns.unit")}
                  </th>
                  <th scope="col" className={cn("px-2 py-2 text-right font-semibold", negotiable && editable ? "w-22" : "w-16")}>
                    {t("columns.quantity")}
                  </th>
                </>
              )}
              <th scope="col" className="w-26 px-2 py-2 text-right font-semibold">
                {t("columns.unitPrice")}
              </th>
              <th scope="col" className="w-27 px-2 py-2 text-right font-semibold">
                {t("columns.total")}
              </th>
            </tr>
          </thead>
          <tbody ref={bodyRef}>
            {entries.map((entry) => {
              if (entry.type === "group") {
                return (
                  <NoteGroupRow
                    key={`group-${entry.group.id}`}
                    group={entry.group}
                    open={openGroups.has(entry.group.id)}
                    onToggle={() => toggleGroup(entry.group.id)}
                    editable={editable}
                    deletion={deletion}
                    span={compact ? 4 : 6}
                    locale={locale}
                    t={t}
                  />
                );
              }
              const row = entry.row;
              const deleted = isDeletedRow(row);
              const selectCell = editable ? (
                <td
                  className="px-2 py-1.5 align-top"
                  onClick={(event) => event.stopPropagation()}
                >
                  <input
                    type="checkbox"
                    className="size-4 accent-primary"
                    aria-label={lineDeletionText(locale, "select", {
                      n: row.number ?? row.description.slice(0, 30),
                    })}
                    checked={deletion.selected.has(row.rowId)}
                    onChange={(event) =>
                      deletion.toggle(row.rowId, event.target.checked)
                    }
                    data-testid={`respond-select-${row.rowId}`}
                  />
                </td>
              ) : null;
              if (row.kind !== "item") {
                return (
                  <tr
                    key={row.rowId}
                    className={cn(
                      "border-b bg-muted/30",
                      deleted && DELETED_ROW_CLASS,
                    )}
                    data-row-id={row.rowId}
                    data-deleted={deleted || undefined}
                  >
                    {selectCell}
                    <td className="px-2 py-1.5 align-top text-sm font-semibold tabular-nums">
                      {row.number}
                    </td>
                    <td
                      colSpan={compact ? 3 : 5}
                      className={cn(
                        "px-2 py-1.5 text-sm",
                        row.kind === "section"
                          ? "font-semibold"
                          : "text-muted-foreground",
                      )}
                    >
                      {row.kind === "section" && editable ? (
                        <span className="flex items-center justify-between gap-2">
                          <span className="min-w-0">{row.description}</span>
                          <LotDeletionButton deletion={deletion} row={row} />
                        </span>
                      ) : (
                        row.description
                      )}
                    </td>
                  </tr>
                );
              }
              const label = row.number ?? row.description.slice(0, 30);
              if (deleted) {
                return (
                  <tr
                    key={row.rowId}
                    data-row-id={row.rowId}
                    data-deleted="true"
                    className={cn("border-b align-top", DELETED_ROW_CLASS)}
                  >
                    {selectCell}
                    <td className="px-2 py-1.5 text-sm font-medium tabular-nums">
                      {row.number}
                    </td>
                    <td className="px-2 py-1.5">
                      <p className="line-clamp-2 text-sm" title={row.description}>
                        {row.description}
                      </p>
                    </td>
                    {compact ? null : (
                      <>
                        <td className="px-2 py-1.5 text-sm">{unitText(row.unit)}</td>
                        <td className="px-2 py-1.5 text-right text-sm whitespace-nowrap tabular-nums">
                          {quantityFormat(row.quantity, locale)}
                        </td>
                      </>
                    )}
                    <td className="px-2 py-1.5 text-right text-sm whitespace-nowrap tabular-nums">
                      {typeof row.unitPriceExcludingTax === "number"
                        ? formatEuros(row.unitPriceExcludingTax)
                        : ""}
                    </td>
                    <td className="px-2 py-1 text-right">
                      {editable ? (
                        <Button
                          type="button"
                          variant="outline"
                          size="sm"
                          className="h-7 px-2 text-xs text-foreground no-underline"
                          onClick={() => deletion.restore([row.rowId])}
                          data-testid={`respond-restore-${row.rowId}`}
                        >
                          {lineDeletionText(locale, "restore")}
                        </Button>
                      ) : null}
                    </td>
                  </tr>
                );
              }
              const total = pricing.lineTotals[row.rowId];
              const outOfTotal = Boolean(row.option || row.variant);
              const missing = pricing.missingPriceRowIds.includes(row.rowId);
              const sheets = datasheets.get(row.rowId) ?? [];
              const showProduct = Boolean(
                row.requiresDatasheet ||
                  row.proposedProduct ||
                  sheets.length ||
                  productRowIds.has(row.rowId),
              );
              const selected = selectedRowId === row.rowId;
              const quantity =
                negotiable && editable ? (
                  <QuantityInput
                    value={row.quantity}
                    onCommit={(next) => onChangeRow(row.rowId, { quantity: next })}
                    locale={locale}
                    label={t("quantityLabel", { number: label })}
                    className="h-9"
                    testId={`respond-qty-${row.rowId}`}
                  />
                ) : (
                  quantityFormat(row.quantity, locale)
                );
              const badges =
                outOfTotal || row.addedByUser ? (
                  <div className="mt-1 flex flex-wrap items-center gap-1">
                    {row.variant ? (
                      <Badge tone="violet">{t("variant")}</Badge>
                    ) : row.option ? (
                      <Badge tone="violet">{t("option")}</Badge>
                    ) : null}
                    {outOfTotal ? <span className="text-xs">{t("outOfTotal")}</span> : null}
                    {row.addedByUser ? <Badge tone="slate">{t("special")}</Badge> : null}
                  </div>
                ) : null;
              const description = (
                <>
                  {row.addedByUser && editable ? (
                    <div className="flex items-center gap-1" onClick={(event) => event.stopPropagation()}>
                      <TextCommitInput
                        value={row.description}
                        onCommit={(text) => onChangeRow(row.rowId, { description: text ?? row.description })}
                        label={t("specialDescription")}
                        className="h-9 text-sm"
                        maxLength={4000}
                        autoFocusSelect={selected}
                      />
                      <Button
                        type="button"
                        variant="ghost"
                        size="icon"
                        className="size-9 shrink-0 text-rose-700"
                        aria-label={t("removeSpecial")}
                        onClick={() => onRemoveRow(row.rowId)}
                      >
                        <Trash2Icon className="size-4" aria-hidden />
                      </Button>
                    </div>
                  ) : (
                    <p className="line-clamp-3 text-sm [overflow-wrap:anywhere]" title={row.description}>
                      {row.description}
                    </p>
                  )}
                  {badges}
                </>
              );
              const rowTone = cn(selected && "bg-amber-50 dark:bg-amber-950/30", outOfTotal && "text-muted-foreground");
              const hasDetail = showProduct || compact;
              return (
                <Fragment key={row.rowId}>
                  <tr data-row-id={row.rowId} className={cn("align-top", !hasDetail && "border-b", rowTone)} onClick={() => onSelectRow(row.rowId)}>
                    {selectCell}
                    <td className="px-2 py-2 text-sm font-semibold tabular-nums [overflow-wrap:anywhere]">{row.number}</td>
                    {compact ? (
                      <td className="px-2 py-2 text-sm tabular-nums" onClick={(event) => (negotiable && editable ? event.stopPropagation() : undefined)}>
                        {quantity} {unitText(row.unit)}
                      </td>
                    ) : (
                      <>
                        <td className="px-2 py-2">{description}</td>
                        <td className="px-2 py-2 text-sm [overflow-wrap:anywhere]">{unitText(row.unit)}</td>
                        <td className="px-2 py-2 text-right text-sm whitespace-nowrap tabular-nums" onClick={(event) => event.stopPropagation()}>
                          {quantity}
                        </td>
                      </>
                    )}
                    <td className="px-2 py-1.5 text-right" onClick={(event) => event.stopPropagation()}>
                      {row.mention ? (
                        <Badge tone="slate">{row.mention === "pm" ? t("pm") : t("included")}</Badge>
                      ) : (
                        <MoneyInput
                          value={row.unitPriceExcludingTax}
                          onCommit={(cents) => onChangeRow(row.rowId, { unitPriceExcludingTax: cents })}
                          locale={locale}
                          label={t("priceLabel", { number: label })}
                          disabled={!editable}
                          className={cn("h-9", missing && "border-amber-500")}
                          testId={`respond-price-${row.rowId}`}
                          onFocus={() => onSelectRow(row.rowId)}
                        />
                      )}
                    </td>
                    <td className="px-2 py-2 text-right text-sm font-medium whitespace-nowrap tabular-nums" data-testid={`respond-total-${row.rowId}`}>
                      {typeof total === "number" ? formatEuros(total) : "—"}
                    </td>
                  </tr>
                  {hasDetail ? (
                    // The product and its datasheets take the width of the table, under the figures of the line.
                    <tr className={cn("border-b align-top", rowTone)} onClick={() => onSelectRow(row.rowId)} data-detail-of={row.rowId}>
                      {editable ? <td aria-hidden /> : null}
                      <td colSpan={compact ? 4 : 6} className="px-2 pb-3">
                        {compact ? <div className="pb-1.5">{description}</div> : null}
                        {showProduct ? (
                          <div className="flex flex-wrap items-end gap-x-3 gap-y-2" onClick={(event) => event.stopPropagation()}>
                            <div className="min-w-0 flex-[1_1_14rem] space-y-1">
                              <p className="text-xs font-semibold" aria-hidden>
                                {t("productField")}
                              </p>
                              <TextCommitInput
                                value={row.proposedProduct ?? null}
                                onCommit={(text) => onChangeRow(row.rowId, { proposedProduct: text })}
                                label={t("productLabel", { number: label })}
                                placeholder={t("productPlaceholder")}
                                className="h-9 text-sm"
                                disabled={!editable}
                                testId={`respond-product-${row.rowId}`}
                              />
                            </div>
                            <div className="min-w-0 flex-[1_1_12rem]">
                              <DatasheetList rowId={row.rowId} label={label} sheets={sheets} required={Boolean(row.requiresDatasheet)} actions={datasheetActions} t={t} />
                            </div>
                          </div>
                        ) : null}
                      </td>
                    </tr>
                  ) : null}
                </Fragment>
              );
            })}
          </tbody>
        </table>
      </div>
      <DeletedLinesNotice
        rows={rows}
        locale={locale}
        className="border-t px-3 py-1.5"
      />
    </div>
  );
}

/** The paragraphs of the document, together in one line: their first words, then all of them once unfolded. */
function NoteGroupRow({
  group,
  open,
  onToggle,
  editable,
  deletion,
  span,
  locale,
  t,
}: {
  group: NoteGroup<EditorRow>;
  open: boolean;
  onToggle: () => void;
  editable: boolean;
  deletion: LineDeletion;
  /** Columns after the selection box. */
  span: number;
  locale: Locale;
  t: T;
}) {
  const shown = group.rows.filter((row) => !row.hidden);
  const title = t(group.introductory ? "introGroup" : "textGroup", { count: paragraphCount(group) });
  return (
    <tr className="border-b bg-muted/30" data-row-id={group.id} data-testid={`respond-note-group-${group.id}`}>
      {editable ? (
        <td className="px-2 py-1.5 align-top">
          <input
            type="checkbox"
            className="size-4 accent-primary"
            aria-label={lineDeletionText(locale, "select", { n: title })}
            checked={shown.every((row) => deletion.selected.has(row.rowId))}
            onChange={(event) => shown.forEach((row) => deletion.toggle(row.rowId, event.target.checked))}
          />
        </td>
      ) : null}
      <td colSpan={span} className="px-2 py-1.5 text-sm text-muted-foreground">
        <button
          type="button"
          className="flex w-full items-center gap-1.5 rounded text-left focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
          aria-expanded={open}
          onClick={onToggle}
        >
          {open ? <ChevronDownIcon className="size-4 shrink-0" aria-hidden /> : <ChevronRightIcon className="size-4 shrink-0" aria-hidden />}
          <span className="shrink-0 font-medium text-foreground">{title}</span>
          {open ? null : <span className="min-w-0 flex-1 truncate">{shown[0]?.description}</span>}
          <span className={cn("shrink-0 underline underline-offset-2", open && "ml-auto")}>{t(open ? "hideGroup" : "showGroup")}</span>
        </button>
        {open ? (
          <div className="mt-1.5 space-y-1.5 pl-5">
            {shown.map((row) => (
              <p key={row.rowId} className="whitespace-pre-line">{row.description}</p>
            ))}
          </div>
        ) : null}
      </td>
    </tr>
  );
}

function Badge({
  tone,
  children,
}: {
  tone: "violet" | "slate";
  children: React.ReactNode;
}) {
  return (
    <span
      className={cn(
        "inline-flex items-center rounded px-1.5 py-0.5 text-xs font-medium",
        tone === "violet"
          ? "bg-violet-100 text-violet-800 dark:bg-violet-950 dark:text-violet-200"
          : "bg-slate-100 text-slate-700 dark:bg-slate-800 dark:text-slate-200",
      )}
    >
      {children}
    </span>
  );
}
