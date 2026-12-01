/**
 * M04/B1: line table rows of a STRUCTURED quote or invoice (sections, notes, numbering, units, subtotals),
 * shared by QuotePdfTemplate and InvoicePdfTemplate. Rows print in the stored order; a section is bold with
 * its number and no amounts; an item shows "<number> <description>", "<quantity> <unit>" and its amounts;
 * a "Subtotal <number>" row follows the last row of each section (computeSectionSubtotals). Documents
 * without any structure never reach this component, so legacy PDFs are unchanged.
 */
import { StyleSheet, Text, View } from '@react-pdf/renderer';
import type { Style } from '@react-pdf/types';
import React from 'react';

import { buildStructuredRenderRows, formatLineQuantity, normalizeQuoteLineKind } from '@/lib/quote-calculations';

export type StructuredPdfLine = {
  name: string;
  quantity: number;
  baseUnitPriceExcludingTax: number;
  discountPercentage: number;
  discountAmountExcludingTax: number;
  vatRate: number;
  totalExcludingTax: number;
  lineType?: string | null;
  kind?: string | null;
  number?: string | null;
  level?: number | null;
  unit?: string | null;
};

type TableStyles = {
  tableRow: Style;
  rowAlt: Style;
  rowLast: Style;
  freeTextRow: Style;
  freeTextCell: Style;
  cell: Style;
  colDesc: Style;
  colQty: Style;
  colUnit: Style;
  colDiscount: Style;
  colVat: Style;
  colTotal: Style;
  right: Style;
};

const local = StyleSheet.create({
  sectionRow: {
    flexDirection: 'row',
    minHeight: 20,
    alignItems: 'center',
    borderBottomWidth: 1,
    borderBottomColor: '#cbd5e1',
    backgroundColor: '#f8fafc',
  },
  sectionText: {
    paddingHorizontal: 6,
    paddingVertical: 4,
    fontSize: 9,
    fontWeight: 'bold',
    color: '#0f172a',
    width: '100%',
  },
  subtotalRow: {
    flexDirection: 'row',
    minHeight: 18,
    alignItems: 'center',
    borderBottomWidth: 1,
    borderBottomColor: '#e2e8f0',
  },
  subtotalLabel: {
    paddingHorizontal: 6,
    paddingVertical: 3,
    fontSize: 9,
    fontWeight: 'bold',
    textAlign: 'right',
    width: '79%',
  },
  subtotalValue: {
    paddingHorizontal: 6,
    paddingVertical: 3,
    fontSize: 9,
    fontWeight: 'bold',
    textAlign: 'right',
    width: '21%',
  },
});

const LABELS = {
  en: { subtotal: 'Subtotal' },
  fr: { subtotal: 'Sous-total' },
} as const;

function withNumber(number: string | null | undefined, text: string): string {
  const prefix = typeof number === 'string' ? number.trim() : '';
  return prefix ? `${prefix}  ${text}` : text;
}

function indent(level: number | null | undefined): Style {
  const depth = typeof level === 'number' && Number.isFinite(level) ? Math.min(6, Math.max(0, level)) : 0;
  return { paddingLeft: 6 + depth * 8 };
}

export function StructuredLineRows({
  lines,
  styles,
  locale,
  formatPrice,
}: {
  lines: StructuredPdfLine[];
  styles: TableStyles;
  locale: 'en' | 'fr';
  formatPrice: (cents: number) => string;
}) {
  const labels = LABELS[locale] ?? LABELS.en;
  const rows = buildStructuredRenderRows(lines);

  return (
    <>
      {rows.map((row, position) => {
        const isLast = position === rows.length - 1;
        const last = isLast ? [styles.rowLast] : [];

        if (row.type === 'autoSubtotal' || row.type === 'storedSubtotal') {
          const label =
            row.type === 'storedSubtotal'
              ? lines[row.index].name
              : row.number
                ? `${labels.subtotal} ${row.number}`
                : labels.subtotal;
          return (
            <View key={`subtotal-${position}`} wrap={false} style={[local.subtotalRow, ...last]}>
              <Text style={local.subtotalLabel}>{label}</Text>
              <Text style={local.subtotalValue}>{formatPrice(row.amount)}</Text>
            </View>
          );
        }

        const item = lines[row.index];
        const kind = normalizeQuoteLineKind(item.kind);

        if (kind === 'section') {
          return (
            <View key={`section-${row.index}`} wrap={false} style={[local.sectionRow, ...last]}>
              <Text style={[local.sectionText, indent(item.level)]}>{withNumber(item.number, item.name)}</Text>
            </View>
          );
        }

        if (kind === 'note' || item.lineType === 'free_text') {
          return (
            <View key={`note-${row.index}`} wrap={false} style={[styles.freeTextRow, ...last]}>
              <Text style={[styles.freeTextCell, indent(item.level)]}>{withNumber(item.number, item.name)}</Text>
            </View>
          );
        }

        const quantity = formatLineQuantity(item.quantity, locale);
        return (
          <View
            key={`item-${row.index}`}
            wrap={false}
            style={[styles.tableRow, ...(row.index % 2 === 1 ? [styles.rowAlt] : []), ...last]}
          >
            <Text style={[styles.cell, styles.colDesc]}>{withNumber(item.number, item.name)}</Text>
            <Text style={[styles.cell, styles.colQty, styles.right]}>{item.unit ? `${quantity} ${item.unit}` : quantity}</Text>
            <Text style={[styles.cell, styles.colUnit, styles.right]}>{formatPrice(item.baseUnitPriceExcludingTax)}</Text>
            <Text style={[styles.cell, styles.colDiscount, styles.right]}>
              {item.discountAmountExcludingTax > 0
                ? `${item.discountPercentage.toFixed(2)}% (- ${formatPrice(item.discountAmountExcludingTax)})`
                : '-'}
            </Text>
            <Text style={[styles.cell, styles.colVat, styles.right]}>{item.vatRate}%</Text>
            <Text style={[styles.cell, styles.colTotal, styles.right]}>{formatPrice(item.totalExcludingTax)}</Text>
          </View>
        );
      })}
    </>
  );
}
