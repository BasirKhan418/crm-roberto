"use client";

import { useEffect, useRef } from "react";

import {
  FileCheck2Icon,
  PaperclipIcon,
  PlusIcon,
  Trash2Icon,
} from "lucide-react";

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
import { formatEuros, type TenderPricing } from "@/lib/tenders/pricing";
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
  datasheetCounts,
  onSelectRow,
  onChangeRow,
  onAddSpecial,
  onRemoveRow,
  onAttachDatasheet,
  deletion,
  locale,
  t,
}: {
  rows: EditorRow[];
  pricing: TenderPricing;
  editable: boolean;
  negotiable: boolean;
  selectedRowId: string | null;
  datasheetCounts: ReadonlyMap<string, number>;
  onSelectRow: (rowId: string | null) => void;
  onChangeRow: (rowId: string, patch: Partial<EditorRow>) => void;
  onAddSpecial: (kind: SpecialKind) => void;
  onRemoveRow: (rowId: string) => void;
  onAttachDatasheet: (rowId: string, file: File) => void;
  /** Client report 24 Dec 2026 §3: lines and lots taken out of the offer. */
  deletion: LineDeletion;
  locale: Locale;
  t: T;
}) {
  const bodyRef = useRef<HTMLTableSectionElement>(null);
  const addedSpecialRef = useRef(false);
  const visible = rows.filter(
    (row) =>
      (!row.hidden || isDeletedRow(row)) &&
      !(row.kind === "subtotal" && row.subtotalKind),
  );

  useEffect(() => {
    if (!selectedRowId) return;
    // Scroll only the table's own box: scrollIntoView would also scroll the page and move the PDF away (browser re-test 22 Dec).
    const row = bodyRef.current?.querySelector<HTMLElement>(`[data-row-id="${CSS.escape(selectedRowId)}"]`);
    const box = row?.closest<HTMLElement>("[data-positions-scroll]");
    if (!row || !box) return;
    const rowTop = row.getBoundingClientRect().top - box.getBoundingClientRect().top + box.scrollTop;
    const head = box.querySelector("thead")?.getBoundingClientRect().height ?? 0;
    if (rowTop - head < box.scrollTop) box.scrollTop = rowTop - head;
    else if (rowTop + row.offsetHeight > box.scrollTop + box.clientHeight) box.scrollTop = rowTop + row.offsetHeight - box.clientHeight;
  }, [selectedRowId]);

  return (
    <div className="flex h-full min-h-0 flex-col">
      <div className="flex items-center gap-2 border-b bg-muted/40 px-3 py-1.5">
        <span className="text-xs font-medium text-muted-foreground">
          {t("positions")}
        </span>
        <span
          className={cn(
            "text-xs font-medium",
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
          className="w-full min-w-[560px] border-collapse text-sm"
          data-testid="respond-positions"
        >
          <thead className="sticky top-0 z-[1] bg-background text-xs text-muted-foreground shadow-[0_1px_0_var(--border)]">
            <tr>
              {editable ? (
                <th scope="col" className="w-8 px-2 py-2 text-left">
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
              <th scope="col" className="w-12 px-2 py-2 text-left font-medium">
                {t("columns.number")}
              </th>
              <th scope="col" className="px-2 py-2 text-left font-medium">
                {t("columns.description")}
              </th>
              <th scope="col" className="w-12 px-2 py-2 text-left font-medium">
                {t("columns.unit")}
              </th>
              <th scope="col" className="w-20 px-2 py-2 text-right font-medium">
                {t("columns.quantity")}
              </th>
              <th scope="col" className="w-28 px-2 py-2 text-right font-medium">
                {t("columns.unitPrice")}
              </th>
              <th scope="col" className="w-24 px-2 py-2 text-right font-medium">
                {t("columns.total")}
              </th>
            </tr>
          </thead>
          <tbody ref={bodyRef}>
            {visible.map((row) => {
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
                    <td className="px-2 py-1.5 align-top text-xs font-semibold tabular-nums">
                      {row.number}
                    </td>
                    <td
                      colSpan={5}
                      className={cn(
                        "px-2 py-1.5 text-xs",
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
                    <td className="px-2 py-1.5 text-xs font-medium tabular-nums">
                      {row.number}
                    </td>
                    <td className="px-2 py-1.5">
                      <p className="line-clamp-2 text-sm" title={row.description}>
                        {row.description}
                      </p>
                    </td>
                    <td className="px-2 py-1.5 text-xs">{unitText(row.unit)}</td>
                    <td className="px-2 py-1.5 text-right text-xs tabular-nums">
                      {quantityFormat(row.quantity, locale)}
                    </td>
                    <td className="px-2 py-1.5 text-right text-xs tabular-nums">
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
              const sheets = datasheetCounts.get(row.rowId) ?? 0;
              const showProduct = Boolean(
                row.requiresDatasheet || row.proposedProduct,
              );
              return (
                <tr
                  key={row.rowId}
                  data-row-id={row.rowId}
                  className={cn(
                    "border-b align-top",
                    selectedRowId === row.rowId &&
                      "bg-amber-50 dark:bg-amber-950/30",
                    outOfTotal && "text-muted-foreground",
                  )}
                  onClick={() => onSelectRow(row.rowId)}
                >
                  {selectCell}
                  <td className="px-2 py-1.5 text-xs font-medium tabular-nums">
                    {row.number}
                  </td>
                  <td className="px-2 py-1.5">
                    {row.addedByUser && editable ? (
                      <div className="flex items-center gap-1">
                        <TextCommitInput
                          value={row.description}
                          onCommit={(text) =>
                            onChangeRow(row.rowId, {
                              description: text ?? row.description,
                            })
                          }
                          label={t("specialDescription")}
                          className="h-8 text-sm"
                          maxLength={4000}
                          autoFocusSelect={row.rowId === selectedRowId}
                        />
                        <Button
                          type="button"
                          variant="ghost"
                          size="icon"
                          className="size-8 shrink-0 text-rose-700"
                          aria-label={t("removeSpecial")}
                          onClick={() => onRemoveRow(row.rowId)}
                        >
                          <Trash2Icon className="size-4" aria-hidden />
                        </Button>
                      </div>
                    ) : (
                      <p
                        className="line-clamp-2 text-sm"
                        title={row.description}
                      >
                        {row.description}
                      </p>
                    )}
                    <div className="mt-1 flex flex-wrap items-center gap-1">
                      {row.variant ? (
                        <Badge tone="violet">{t("variant")}</Badge>
                      ) : row.option ? (
                        <Badge tone="violet">{t("option")}</Badge>
                      ) : null}
                      {outOfTotal ? (
                        <span className="text-[11px]">{t("outOfTotal")}</span>
                      ) : null}
                      {row.addedByUser ? (
                        <Badge tone="slate">{t("special")}</Badge>
                      ) : null}
                    </div>
                    {showProduct ? (
                      <div
                        className="mt-1.5 flex flex-wrap items-center gap-1.5"
                        onClick={(event) => event.stopPropagation()}
                      >
                        <div className="min-w-40 flex-1">
                          <TextCommitInput
                            value={row.proposedProduct ?? null}
                            onCommit={(text) =>
                              onChangeRow(row.rowId, { proposedProduct: text })
                            }
                            label={t("productLabel", { number: label })}
                            placeholder={t("productPlaceholder")}
                            className="h-8 text-xs"
                            disabled={!editable}
                            testId={`respond-product-${row.rowId}`}
                          />
                        </div>
                        {row.requiresDatasheet ? (
                          <label
                            className={cn(
                              "inline-flex h-8 shrink-0 cursor-pointer items-center gap-1 rounded-md border px-2 text-xs",
                              sheets
                                ? "border-emerald-300 bg-emerald-50 text-emerald-800 dark:bg-emerald-950/40 dark:text-emerald-200"
                                : "border-amber-300 bg-amber-50 text-amber-800 dark:bg-amber-950/40 dark:text-amber-200",
                              !editable && "pointer-events-none opacity-60",
                            )}
                            title={
                              sheets
                                ? t("datasheetAttached", { count: sheets })
                                : t("datasheet")
                            }
                          >
                            {sheets ? (
                              <FileCheck2Icon
                                className="size-3.5"
                                aria-hidden
                              />
                            ) : (
                              <PaperclipIcon className="size-3.5" aria-hidden />
                            )}
                            <span>
                              {sheets
                                ? t("datasheetAttached", { count: sheets })
                                : t("attachDatasheet")}
                            </span>
                            <input
                              type="file"
                              className="sr-only"
                              disabled={!editable}
                              onChange={(event) => {
                                const file = event.target.files?.[0];
                                event.target.value = "";
                                if (file) onAttachDatasheet(row.rowId, file);
                              }}
                            />
                          </label>
                        ) : null}
                      </div>
                    ) : null}
                  </td>
                  <td className="px-2 py-1.5 text-xs">{unitText(row.unit)}</td>
                  <td
                    className="px-2 py-1.5 text-right text-xs tabular-nums"
                    onClick={(event) => event.stopPropagation()}
                  >
                    {negotiable && editable ? (
                      <QuantityInput
                        value={row.quantity}
                        onCommit={(quantity) =>
                          onChangeRow(row.rowId, { quantity })
                        }
                        locale={locale}
                        label={t("quantityLabel", { number: label })}
                        className="h-8"
                        testId={`respond-qty-${row.rowId}`}
                      />
                    ) : (
                      quantityFormat(row.quantity, locale)
                    )}
                  </td>
                  <td
                    className="px-2 py-1.5 text-right"
                    onClick={(event) => event.stopPropagation()}
                  >
                    {row.mention ? (
                      <Badge tone="slate">
                        {row.mention === "pm" ? t("pm") : t("included")}
                      </Badge>
                    ) : (
                      <MoneyInput
                        value={row.unitPriceExcludingTax}
                        onCommit={(cents) =>
                          onChangeRow(row.rowId, {
                            unitPriceExcludingTax: cents,
                          })
                        }
                        locale={locale}
                        label={t("priceLabel", { number: label })}
                        disabled={!editable}
                        className={cn("h-8", missing && "border-amber-400")}
                        testId={`respond-price-${row.rowId}`}
                        onFocus={() => onSelectRow(row.rowId)}
                      />
                    )}
                  </td>
                  <td
                    className="px-2 py-1.5 text-right text-sm tabular-nums"
                    data-testid={`respond-total-${row.rowId}`}
                  >
                    {typeof total === "number" ? formatEuros(total) : "—"}
                  </td>
                </tr>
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
        "inline-flex items-center rounded px-1.5 py-0.5 text-[11px] font-medium",
        tone === "violet"
          ? "bg-violet-100 text-violet-800 dark:bg-violet-950 dark:text-violet-200"
          : "bg-slate-100 text-slate-700 dark:bg-slate-800 dark:text-slate-200",
      )}
    >
      {children}
    </span>
  );
}
