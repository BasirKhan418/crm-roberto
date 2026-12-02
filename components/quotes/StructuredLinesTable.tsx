'use client';

/**
 * M04/F3: the quote detail line table for a structured quote (sections, notes, subtotals, numbering, units), in the
 * stored order, with the same rows the PDF prints (buildStructuredRenderRows). Legacy quotes keep the M00 table.
 */
import { PriceDisplay } from '@/components/ui/PriceDisplay';
import { translate } from '@/lib/i18n/messages';
import { buildStructuredRenderRows, formatLineQuantity, normalizeQuoteLineKind, type QuoteLineComputed } from '@/lib/quote-calculations';

export interface StructuredDetailLine {
  _id?: string;
  name: string;
  quantity: number;
  vatRate: number;
  kind?: string | null;
  number?: string | null;
  level?: number | null;
  unit?: string | null;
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
  computed: QuoteLineComputed[];
  locale: 'en' | 'fr';
  labels: StructuredLinesLabels;
}

const COLUMN_COUNT = 9;

export default function StructuredLinesTable({ lines, computed, locale, labels }: StructuredLinesTableProps) {
  const priceLocale = locale === 'fr' ? 'fr-FR' : 'en-GB';
  const rows = buildStructuredRenderRows(
    lines.map((line, index) => ({ kind: line.kind, level: line.level, number: line.number, totalExcludingTax: computed[index]?.totalExcludingTax ?? 0 }))
  );
  const subtotalLabel = (number: string | null) =>
    number ? translate(locale, 'quoteStructure.subtotalOf', { number }) : translate(locale, 'quoteStructure.subtotal');

  return (
    <table className="min-w-full text-sm" data-testid="quote-structured-lines">
      <thead className="bg-secondary/30 text-muted-foreground">
        <tr>
          <th className="px-3 py-2 text-left font-medium">{labels.no}</th>
          <th className="px-3 py-2 text-left font-medium">{labels.description}</th>
          <th className="px-3 py-2 text-left font-medium">{translate(locale, 'quoteStructure.editor.unit')}</th>
          <th className="px-3 py-2 text-right font-medium">{labels.qty}</th>
          <th className="px-3 py-2 text-right font-medium">{labels.unitExcl}</th>
          <th className="px-3 py-2 text-right font-medium">{labels.discount}</th>
          <th className="px-3 py-2 text-right font-medium">{labels.discountHt}</th>
          <th className="px-3 py-2 text-right font-medium">{labels.vatRate}</th>
          <th className="px-3 py-2 text-right font-medium">{labels.lineTotal}</th>
        </tr>
      </thead>
      <tbody>
        {rows.map((row, position) => {
          if (row.type === 'autoSubtotal' || row.type === 'storedSubtotal') {
            const number = row.type === 'autoSubtotal' ? row.number : lines[row.sectionIndex ?? -1]?.number?.trim() || null;
            const stored = row.type === 'storedSubtotal' ? lines[row.index]?.name?.trim() : '';
            return (
              <tr key={`subtotal-${position}`} className="border-t border-border/60 bg-secondary/20" data-row-type="subtotal">
                <td className="px-3 py-2" />
                <td className="px-3 py-2 font-medium italic" colSpan={COLUMN_COUNT - 2}>{stored || subtotalLabel(number)}</td>
                <td className="px-3 py-2 text-right font-semibold"><PriceDisplay cents={row.amount} locale={priceLocale} /></td>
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
                <td className={`px-3 py-2 ${kind === 'section' ? 'font-semibold' : 'italic text-muted-foreground'}`} colSpan={COLUMN_COUNT - 1} style={{ paddingLeft: `${12 + level * 12}px` }}>
                  {line.name}
                </td>
              </tr>
            );
          }
          const lineComputed = computed[row.index];
          return (
              <tr key={line._id || `line-${row.index}`} className="border-t border-border/60" data-row-type="item">
                <td className="px-3 py-2">{line.number ?? ''}</td>
                <td className="px-3 py-2 font-medium" style={{ paddingLeft: `${12 + level * 12}px` }}>{line.name}</td>
                <td className="px-3 py-2">{line.unit ?? ''}</td>
                <td className="px-3 py-2 text-right">{formatLineQuantity(line.quantity, locale)}</td>
                <td className="px-3 py-2 text-right"><PriceDisplay cents={lineComputed?.baseUnitPriceExcludingTax ?? 0} locale={priceLocale} /></td>
                <td className="px-3 py-2 text-right">{Number(lineComputed?.discountPercentage ?? 0).toFixed(2)}%</td>
                <td className="px-3 py-2 text-right text-destructive">- <PriceDisplay cents={lineComputed?.discountAmountExcludingTax ?? 0} locale={priceLocale} /></td>
                <td className="px-3 py-2 text-right">{line.vatRate}%</td>
                <td className="px-3 py-2 text-right font-semibold"><PriceDisplay cents={lineComputed?.totalExcludingTax ?? 0} locale={priceLocale} /></td>
              </tr>
          );
        })}
      </tbody>
    </table>
  );
}
