/**
 * Garage sector: parts and labour shown separately under "Total HT (net)" on quotes and invoices that carry a
 * vehicle (lib/vehicles/supply-split.ts). "Other" appears only when some lines are neither, so the rows always add up
 * to the net total. Nothing is printed for other trades.
 */
import { StyleSheet, Text, View } from '@react-pdf/renderer';

import type { SupplySplit } from '@/lib/vehicles/supply-split';

const LABELS = {
  en: { parts: 'of which parts excl. VAT', labour: 'of which labour excl. VAT', other: 'of which other excl. VAT' },
  fr: { parts: 'dont pièces HT', labour: "dont main-d'œuvre HT", other: 'dont autres HT' },
} as const;

const styles = StyleSheet.create({
  row: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    paddingHorizontal: 10,
    paddingLeft: 18,
    paddingVertical: 3,
    borderBottomWidth: 1,
    borderBottomColor: '#f1f5f9',
  },
  label: { fontSize: 8, color: '#64748b' },
  value: { fontSize: 8.5, color: '#334155' },
});

export function PdfSupplySplit({ split, locale, formatPrice }: { split?: SupplySplit | null; locale: 'en' | 'fr'; formatPrice: (cents: number) => string }) {
  if (!split || (split.parts === 0 && split.labour === 0)) return null;
  const t = LABELS[locale];
  const rows: Array<[string, number]> = [
    [t.parts, split.parts],
    [t.labour, split.labour],
    ...(split.other !== 0 ? ([[t.other, split.other]] as Array<[string, number]>) : []),
  ];
  return (
    <>
      {rows.map(([label, amount]) => (
        <View key={label} style={styles.row}>
          <Text style={styles.label}>{label}</Text>
          <Text style={styles.value}>{formatPrice(amount)}</Text>
        </View>
      ))}
    </>
  );
}
