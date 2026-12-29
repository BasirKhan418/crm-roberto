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

import { formatPdfPercent } from '@/lib/pdf/pdf-format';
import { buildStructuredRenderRows, formatLineQuantity, lineMentionOf, lineMentionText, normalizeQuoteLineKind, sectionNumberLabel } from '@/lib/quote-calculations';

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
  /** Client report 18 Dec 2026 B3: « PM » / « Inclus » printed instead of a price (absent on every other line). */
  mention?: string | null;
};

/**
 * A discount with fixed decimals (« 3,00 % » / "3.00%"), as the quote page prints it. Client report 27 Dec 2026
 * (BUG-03): a no-break space, so the « % » never goes to the next line.
 */
export function formatPdfDiscountPercent(value: number, locale: 'en' | 'fr', decimals?: number): string {
  if (decimals === undefined) return formatPdfPercent(value, locale);
  const text = (Number.isFinite(value) ? value : 0).toFixed(decimals);
  return locale === 'fr' ? `${text.replace('.', ',')}\u00a0%` : `${text}%`;
}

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
  /** v3 I27: when given, the unit gets its own column (otherwise "<quantity> <unit>"). */
  colUnitName?: Style;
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
    flexGrow: 1,
    flexShrink: 1,
  },
  subtotalValue: {
    paddingHorizontal: 6,
    paddingVertical: 3,
    fontSize: 9,
    fontWeight: 'bold',
    textAlign: 'right',
  },
});

const SUBTOTAL_ROOM = 20;
const SECTION_ROOM = 22;

const LABELS = {
  en: { subtotal: 'Subtotal', subtotalOf: 'Subtotal section' },
  fr: { subtotal: 'Sous-total', subtotalOf: 'Sous-total section' },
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
  lastRowPresenceAhead,
  discountDecimals,
}: {
  lines: StructuredPdfLine[];
  styles: TableStyles;
  locale: 'en' | 'fr';
  formatPrice: (cents: number) => string;
  /** v3 I27: keeps the last row on the page of what follows it in the same parent (the totals). */
  lastRowPresenceAhead?: number;
  /** Fixed decimals of the discount column (undefined = as few as needed). */
  discountDecimals?: number;
}) {
  const labels = LABELS[locale] ?? LABELS.en;
  const rows = buildStructuredRenderRows(lines);
  const isSubtotal = (position: number) => rows[position]?.type === 'autoSubtotal' || rows[position]?.type === 'storedSubtotal';
  const isSection = (position: number) => {
    const row = rows[position];
    return Boolean(row) && row.type !== 'autoSubtotal' && row.type !== 'storedSubtotal' && normalizeQuoteLineKind(lines[row.index].kind) === 'section';
  };
  /**
   * Client list 23 Dec 2026 §2: room a row needs below it, so that a section title stays with its first article and a
   * subtotal (then the totals) with the last article above it.
   */
  const presenceAfter = (position: number): number => {
    let room = 0;
    let next = position + 1;
    if (isSection(position)) {
      while (isSection(next)) {
        room += SECTION_ROOM;
        next += 1;
      }
      const following = rows[next];
      if (!following) return 0;
      const name = following.type === 'autoSubtotal' ? '' : lines[following.index].name;
      // An article is never split, so the title needs room for all its lines (about 28 characters each).
      const textLines = name.split('\n').reduce((sum, part) => sum + Math.max(1, Math.ceil(part.length / 28)), 0);
      // …and for what that article itself keeps with it (its subtotal, the totals).
      return room + Math.min(300, 14 + textLines * 13) + presenceAfter(next);
    }
    while (next < rows.length && isSubtotal(next)) {
      room += SUBTOTAL_ROOM;
      next += 1;
    }
    return next === rows.length ? room + (lastRowPresenceAhead ?? 0) : room;
  };

  return (
    <>
      {rows.map((row, position) => {
        const isLast = position === rows.length - 1;
        const last = isLast ? [styles.rowLast] : [];
        const room = presenceAfter(position);
        const presence = room > 0 ? { minPresenceAhead: room } : {};

        if (row.type === 'autoSubtotal' || row.type === 'storedSubtotal') {
          const label =
            row.type === 'storedSubtotal'
              ? lines[row.index].name
              : row.number
                ? `${labels.subtotalOf} ${sectionNumberLabel(row.number)}`
                : labels.subtotal;
          // A stored subtotal row outside any priced section has no amount to show (v3 I16).
          const amount = row.type === 'storedSubtotal' && row.sectionIndex === null ? '' : formatPrice(row.amount);
          return (
            <View key={`subtotal-${position}`} wrap={false} style={[local.subtotalRow, ...last]} {...presence}>
              <Text style={local.subtotalLabel}>{label}</Text>
              <Text style={[local.subtotalValue, styles.colTotal]}>{amount}</Text>
            </View>
          );
        }

        const item = lines[row.index];
        const kind = normalizeQuoteLineKind(item.kind);

        if (kind === 'section') {
          return (
            <View key={`section-${row.index}`} wrap={false} style={[local.sectionRow, ...last]} {...presence}>
              <Text style={[local.sectionText, indent(item.level)]}>{withNumber(item.number, item.name)}</Text>
            </View>
          );
        }

        if (kind === 'note' || item.lineType === 'free_text') {
          return (
            <View key={`note-${row.index}`} wrap={false} style={[styles.freeTextRow, ...last]} {...presence}>
              <Text style={[styles.freeTextCell, indent(item.level)]}>{withNumber(item.number, item.name)}</Text>
            </View>
          );
        }

        const quantity = formatLineQuantity(item.quantity, locale);
        // Client report 18 Dec 2026 B3: a « PM » / « Inclus » article prints that word, never « 0,00 € ».
        const mention = lineMentionOf({ kind: item.kind, mention: item.mention, baseUnitPriceExcludingTax: item.baseUnitPriceExcludingTax });
        if (mention) {
          return (
            <View key={`item-${row.index}`} wrap={false} style={[styles.tableRow, ...(row.index % 2 === 1 ? [styles.rowAlt] : []), ...last]} {...presence}>
              <Text style={[styles.cell, styles.colDesc]}>{withNumber(item.number, item.name)}</Text>
              {styles.colUnitName ? (
                <>
                  <Text style={[styles.cell, styles.colQty, styles.right]}>{item.unit ? quantity : '\u2014'}</Text>
                  <Text style={[styles.cell, styles.colUnitName]}>{item.unit ?? '\u2014'}</Text>
                </>
              ) : (
                <Text style={[styles.cell, styles.colQty, styles.right]}>{item.unit ? `${quantity} ${item.unit}` : '\u2014'}</Text>
              )}
              <Text style={[styles.cell, styles.colUnit, styles.right]}>{'\u2014'}</Text>
              <Text style={[styles.cell, styles.colDiscount, styles.right]}>{'\u2014'}</Text>
              <Text style={[styles.cell, styles.colVat, styles.right]}>{'\u2014'}</Text>
              <Text style={[styles.cell, styles.colTotal, styles.right]}>{lineMentionText(mention, locale)}</Text>
            </View>
          );
        }
        return (
          <View
            key={`item-${row.index}`}
            wrap={false}
            style={[styles.tableRow, ...(row.index % 2 === 1 ? [styles.rowAlt] : []), ...last]}
            {...presence}
          >
            <Text style={[styles.cell, styles.colDesc]}>{withNumber(item.number, item.name)}</Text>
            {styles.colUnitName ? (
              <>
                <Text style={[styles.cell, styles.colQty, styles.right]}>{quantity}</Text>
                <Text style={[styles.cell, styles.colUnitName]}>{item.unit ?? ''}</Text>
              </>
            ) : (
              <Text style={[styles.cell, styles.colQty, styles.right]}>{item.unit ? `${quantity} ${item.unit}` : quantity}</Text>
            )}
            <Text style={[styles.cell, styles.colUnit, styles.right]}>{formatPrice(item.baseUnitPriceExcludingTax)}</Text>
            <Text style={[styles.cell, styles.colDiscount, styles.right]}>
              {item.discountAmountExcludingTax > 0
                ? styles.colUnitName
                  ? formatPdfDiscountPercent(item.discountPercentage, locale, discountDecimals)
                  : `${formatPdfDiscountPercent(item.discountPercentage, locale, discountDecimals)} (- ${formatPrice(item.discountAmountExcludingTax)})`
                : '\u2014'}
            </Text>
            <Text style={[styles.cell, styles.colVat, styles.right]}>{formatPdfPercent(item.vatRate, locale)}</Text>
            <Text style={[styles.cell, styles.colTotal, styles.right]}>{formatPrice(item.totalExcludingTax)}</Text>
          </View>
        );
      })}
    </>
  );
}
