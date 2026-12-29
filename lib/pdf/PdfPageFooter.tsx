/**
 * R-02: the footer printed at the bottom of every page of an invoice or a quote.
 *
 * Left: the company's legal identifiers (TVA · Matricule · RCS · Autorisation d'établissement) on one wrapped line,
 * a "-" for a missing value so the reader sees the field is not set, and below them an optional short note (the
 * company's footer text, the quote validity). Right: "<document number> · Page n/N".
 *
 * It is `fixed` and absolutely positioned: the page that uses it reserves `PDF_PAGE_FOOTER_RESERVE` of bottom padding.
 */
import { StyleSheet, Text, View } from '@react-pdf/renderer';

/** Bottom padding a page needs so its content never runs under the footer (two lines of identifiers + one note line). */
export const PDF_PAGE_FOOTER_RESERVE = 74;

/** Client report 27 Dec 2026 (pagination): without a note line the footer is lower, so the page holds more content. */
export function pdfPageFooterReserve(note: string | null | undefined): number {
  return note?.trim() ? PDF_PAGE_FOOTER_RESERVE : 56;
}

/** A company footer text up to this length fits the page footer (two lines); a longer one belongs in the page flow. */
export const PDF_FOOTER_NOTE_MAX = 200;

const styles = StyleSheet.create({
  footer: {
    position: 'absolute',
    bottom: 18,
    borderTopWidth: 1,
    borderTopColor: '#e2e8f0',
    paddingTop: 6,
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: 12,
  },
  main: {
    flex: 1,
    gap: 2,
  },
  identifiers: {
    fontSize: 7.5,
    lineHeight: 1.35,
    color: '#475569',
  },
  label: {
    fontWeight: 700,
    color: '#1e293b',
  },
  note: {
    fontSize: 7.5,
    lineHeight: 1.35,
    color: '#64748b',
  },
  page: {
    fontSize: 7.5,
    color: '#64748b',
    textAlign: 'right',
    minWidth: 90,
  },
});

function notEmpty(value?: string | null): string {
  return value && value.trim() ? value : '-';
}

export function PdfPageFooter({
  identifiers,
  notes,
  documentNumber,
  pageLabel,
  locale,
  inset,
}: {
  identifiers: Array<[label: string, value: string | null | undefined]>;
  notes?: Array<string | null | undefined>;
  documentNumber: string;
  pageLabel: string;
  locale: 'en' | 'fr';
  /** Horizontal padding of the page, so the footer lines up with the content. */
  inset: number;
}) {
  const colon = locale === 'fr' ? ' : ' : ': ';
  const visibleNotes = (notes ?? []).map((note) => note?.trim()).filter((note): note is string => Boolean(note));
  return (
    <View style={[styles.footer, { left: inset, right: inset }]} fixed>
      <View style={styles.main}>
        <Text style={styles.identifiers}>
          {identifiers.map(([label, value], index) => (
            <Text key={label}>
              {index > 0 ? '   ·   ' : ''}
              <Text style={styles.label}>{`${label}${colon}`}</Text>
              {notEmpty(value)}
            </Text>
          ))}
        </Text>
        {visibleNotes.map((note) => (
          <Text key={note} style={styles.note}>
            {note}
          </Text>
        ))}
      </View>
      <Text
        style={styles.page}
        render={({ pageNumber, totalPages }) => `${documentNumber} · ${pageLabel} ${pageNumber}/${totalPages}`}
      />
    </View>
  );
}
