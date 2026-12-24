'use client';

/**
 * M04/F3: the quote detail line table for a structured quote (sections, notes, subtotals, numbering, units), in the
 * stored order, with the same rows the PDF prints (buildStructuredRenderRows). Legacy quotes keep the M00 table.
 */
import { unitText } from '@/lib/units/display';
import { PriceDisplay } from '@/components/ui/PriceDisplay';
import { translate } from '@/lib/i18n/messages';
import { formatPercentNumber } from '@/lib/i18n/number-format';
import { buildStructuredRenderRows, formatLineQuantity, lineMentionOf, lineMentionText, normalizeQuoteLineKind, sectionNumberLabel, type QuoteLineComputed } from '@/lib/quote-calculations';

/** v3 I16: "—" for no discount, otherwise "5,00 %" / "5.00%". */
export function discountPercentText(value: number | null | undefined, locale: 'en' | 'fr'): string {
  const percent = Number(value ?? 0);
  return percent > 0 ? formatPercentNumber(locale, percent, 2, 2) : '—';
}

export interface StructuredDetailLine {
  _id?: string;
  name: string;
  quantity: number;
  vatRate: number;
  kind?: string | null;
  number?: string | null;
  level?: number | null;
  unit?: string | null;
  /** Client report 18 Dec 2026 B3: « PM » / « Inclus » printed instead of a price. */
  mention?: string | null;
}

export interface StructuredLinesLabels {
  no: string;
  description: string;
  qty: string;
  unitExcl: string;
  discount: string;
  discountHt: string;
  vatRate: string;
  lineTotal: string;
}

interface StructuredLinesTableProps {
  lines: StructuredDetailLine[];
  /**
   * The lines as printed: with an overall discount, lib/quote-calculations applyGlobalDiscountToLines spreads it over
   * the lines (client report 18 Dec 2026 B3: « 3,00 % » on each line, the line discounts add up to the discount).
   */
  computed: QuoteLineComputed[];
  locale: 'en' | 'fr';
  labels: StructuredLinesLabels;
}


export default function StructuredLinesTable({ lines, computed, locale, labels }: StructuredLinesTableProps) {
  const priceLocale = locale === 'fr' ? 'fr-FR' : 'en-GB';
  const rows = buildStructuredRenderRows(
    lines.map((line, index) => ({ kind: line.kind, level: line.level, number: line.number, totalExcludingTax: computed[index]?.totalExcludingTax ?? 0 }))
  );
  // The two discount columns only take room when a line has a discount (they pushed the total out of view).
  const showDiscount = computed.some((line) => (line?.discountPercentage ?? 0) > 0 || (line?.discountAmountExcludingTax ?? 0) > 0);
  const columnCount = showDiscount ? 9 : 7;
  const subtotalLabel = (number: string | null) =>
    number ? translate(locale, 'quoteStructure.subtotalOf', { number }) : translate(locale, 'quoteStructure.subtotal');

  return (
    <table className="w-full min-w-full text-sm" data-testid="quote-structured-lines">
      <thead className="bg-secondary/30 text-muted-foreground">
        <tr>
          <th className="whitespace-nowrap px-3 py-2 text-left font-medium">{labels.no}</th>
          <th className="px-3 py-2 text-left font-medium">{labels.description}</th>
          <th className="whitespace-nowrap px-3 py-2 text-left font-medium">{translate(locale, 'quoteStructure.editor.unit')}</th>
          <th className="whitespace-nowrap px-3 py-2 text-right font-medium">{labels.qty}</th>
          <th className="whitespace-nowrap px-3 py-2 text-right font-medium">{labels.unitExcl}</th>
          {showDiscount ? (
            <>
              <th className="whitespace-nowrap px-3 py-2 text-right font-medium">{labels.discount}</th>
              <th className="whitespace-nowrap px-3 py-2 text-right font-medium">{labels.discountHt}</th>
            </>
          ) : null}
          <th className="whitespace-nowrap px-3 py-2 text-right font-medium">{labels.vatRate}</th>
          <th className="whitespace-nowrap px-3 py-2 text-right font-medium">{labels.lineTotal}</th>
        </tr>
      </thead>
      <tbody>
        {rows.map((row, position) => {
          if (row.type === 'autoSubtotal' || row.type === 'storedSubtotal') {
            const number = row.type === 'autoSubtotal' ? row.number : sectionNumberLabel(lines[row.sectionIndex ?? -1]?.number);
            const stored = row.type === 'storedSubtotal' ? lines[row.index]?.name?.trim() : '';
            // v3 I16: a stored subtotal outside any section has nothing to add up: it prints as text only.
            const orphan = row.type === 'storedSubtotal' && row.sectionIndex === null;
            return (
              <tr key={`subtotal-${position}`} className="border-t border-border/60 bg-secondary/20" data-row-type="subtotal">
                <td className="px-3 py-2" />
                <td className="px-3 py-2 font-medium italic" colSpan={columnCount - 2}>{stored || subtotalLabel(number)}</td>
                <td className="px-3 py-2 text-right font-semibold">{orphan ? null : <PriceDisplay cents={row.amount} locale={priceLocale} />}</td>
              </tr>
            );
          }
          const line = lines[row.index];
          const kind = normalizeQuoteLineKind(line.kind);
          const level = Math.min(6, Math.max(0, line.level ?? 0));
          if (kind === 'section' || kind === 'note') {
            return (
              <tr key={line._id || `line-${row.index}`} className={`border-t border-border/60 ${kind === 'section' ? 'bg-secondary/30' : ''}`} data-row-type={kind}>
                <td className={`px-3 py-2 ${kind === 'section' ? 'font-semibold' : ''}`}>{line.number ?? ''}</td>
                <td className={`px-3 py-2 ${kind === 'section' ? 'font-semibold' : 'italic text-muted-foreground'}`} colSpan={columnCount - 1} style={{ paddingLeft: `${12 + level * 12}px` }}>
                  {line.name}
                </td>
              </tr>
            );
          }
          const lineComputed = computed[row.index];
          // Client report 18 Dec 2026 B3: a « PM » / « Inclus » article prints that word, never « 0,00 € ».
          const mention = lineMentionOf({ kind: line.kind, mention: line.mention, unitPriceExcludingTax: lineComputed?.unitPriceExcludingTax, baseUnitPriceExcludingTax: lineComputed?.baseUnitPriceExcludingTax });
          if (mention) {
            const dash = <span className="text-muted-foreground">—</span>;
            return (
              <tr key={line._id || `line-${row.index}`} className="border-t border-border/60" data-row-type="item" data-line-mention={mention}>
                <td className="whitespace-nowrap px-3 py-2">{line.number ?? ''}</td>
                <td className="min-w-48 wrap-break-word px-3 py-2 font-medium" style={{ paddingLeft: `${12 + level * 12}px` }}>{line.name}</td>
                <td className="whitespace-nowrap px-3 py-2">{unitText(line.unit) || dash}</td>
                <td className="whitespace-nowrap px-3 py-2 text-right">{line.unit ? formatLineQuantity(line.quantity, locale) : dash}</td>
                <td className="whitespace-nowrap px-3 py-2 text-right">{dash}</td>
                {showDiscount ? (
                  <>
                    <td className="whitespace-nowrap px-3 py-2 text-right">{dash}</td>
                    <td className="whitespace-nowrap px-3 py-2 text-right">{dash}</td>
                  </>
                ) : null}
                <td className="whitespace-nowrap px-3 py-2 text-right">{dash}</td>
                <td className="whitespace-nowrap px-3 py-2 text-right font-semibold" data-testid="line-mention">{lineMentionText(mention, locale)}</td>
              </tr>
            );
          }
          return (
              <tr key={line._id || `line-${row.index}`} className="border-t border-border/60" data-row-type="item">
                <td className="whitespace-nowrap px-3 py-2">{line.number ?? ''}</td>
                <td className="min-w-48 wrap-break-word px-3 py-2 font-medium" style={{ paddingLeft: `${12 + level * 12}px` }}>{line.name}</td>
                <td className="whitespace-nowrap px-3 py-2">{unitText(line.unit)}</td>
                <td className="whitespace-nowrap px-3 py-2 text-right">{formatLineQuantity(line.quantity, locale)}</td>
                <td className="whitespace-nowrap px-3 py-2 text-right"><PriceDisplay cents={lineComputed?.baseUnitPriceExcludingTax ?? 0} locale={priceLocale} /></td>
                {showDiscount ? (
                  <>
                    <td className="whitespace-nowrap px-3 py-2 text-right">{discountPercentText(lineComputed?.discountPercentage, locale)}</td>
                    <td className="whitespace-nowrap px-3 py-2 text-right text-destructive">
                      {(lineComputed?.discountAmountExcludingTax ?? 0) > 0 ? <>- <PriceDisplay cents={lineComputed?.discountAmountExcludingTax ?? 0} locale={priceLocale} /></> : <span className="text-muted-foreground">—</span>}
                    </td>
                  </>
                ) : null}
                <td className="whitespace-nowrap px-3 py-2 text-right">{formatPercentNumber(locale, Number(line.vatRate) || 0)}</td>
                <td className="whitespace-nowrap px-3 py-2 text-right font-semibold"><PriceDisplay cents={lineComputed?.totalExcludingTax ?? 0} locale={priceLocale} /></td>
              </tr>
          );
        })}
      </tbody>
    </table>
  );
}
