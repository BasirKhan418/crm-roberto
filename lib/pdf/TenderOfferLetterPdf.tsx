/**
 * Client spec 21 Dec 2026 §2.4: the cover letter (« lettre d'offre ») sent with the priced bordereau — the totals of
 * the offer (HT, discount / mark-up, VAT, TTC), its validity, the lead time and the reservations. Every text arrives
 * translated and formatted (lib/tenders/offer-letter.ts): this file only lays it out.
 */
import { Document, Page, StyleSheet, Text, View } from "@react-pdf/renderer";

import { PdfLogo } from "@/lib/pdf/PdfLogo";

export type OfferLetterPdfData = {
  title: string;
  company: { name: string; rows: string[]; logoUrl: string | null };
  recipient: { label: string; name: string; rows: string[] };
  placeAndDate: string;
  facts: Array<{ label: string; value: string }>;
  subject: string;
  paragraphs: string[];
  /** Notes printed right under the amounts (options and variants not included in the total). */
  afterTotals?: string[];
  totals: Array<{ label: string; value: string; strong?: boolean }>;
  conditions: Array<{ label: string; value: string }>;
  reservations: { title: string; text: string } | null;
  closing: string;
  signature: string;
  /** Client report 24 Dec 2026 P3-02: the person who signs and the place of the signature. */
  signatory?: string | null;
  /** Client report 28 Dec 2026: the position of that person. */
  signatoryTitle?: string | null;
  signatureLabel?: string;
  footer: string;
};

const styles = StyleSheet.create({
  page: { fontFamily: "Helvetica", fontSize: 10, color: "#0f172a", paddingTop: 36, paddingBottom: 56, paddingHorizontal: 48, backgroundColor: "#ffffff" },
  header: { flexDirection: "row", justifyContent: "space-between", alignItems: "flex-start", marginBottom: 18 },
  companyName: { fontSize: 12, fontWeight: 700, color: "#0b1f5d", marginTop: 4 },
  small: { fontSize: 8.5, color: "#475569" },
  recipient: { width: "45%", marginTop: 30 },
  label: { fontSize: 8, color: "#64748b", textTransform: "uppercase", letterSpacing: 0.8, marginBottom: 2 },
  recipientName: { fontSize: 10.5, fontWeight: 700, marginBottom: 2 },
  placeAndDate: { textAlign: "right", marginBottom: 14, fontSize: 9.5 },
  title: { fontSize: 15, fontWeight: 700, color: "#0b1f5d", marginBottom: 8 },
  facts: { flexDirection: "row", flexWrap: "wrap", borderWidth: 1, borderColor: "#e2e8f0", borderRadius: 6, paddingVertical: 4, marginBottom: 12 },
  fact: { width: "50%", paddingHorizontal: 10, paddingVertical: 3 },
  factValue: { fontSize: 9.5 },
  subject: { fontSize: 10, fontWeight: 700, marginBottom: 8 },
  paragraph: { fontSize: 10, lineHeight: 1.45, marginBottom: 6 },
  totals: { marginTop: 6, marginBottom: 12, marginLeft: "40%", borderWidth: 1, borderColor: "#cbd5e1", borderRadius: 6 },
  totalRow: { flexDirection: "row", justifyContent: "space-between", paddingHorizontal: 10, paddingVertical: 5, borderTopWidth: 1, borderTopColor: "#e2e8f0" },
  totalRowFirst: { borderTopWidth: 0 },
  totalStrong: { backgroundColor: "#eef2ff" },
  totalLabel: { fontSize: 9.5 },
  totalValue: { fontSize: 9.5 },
  strong: { fontWeight: 700 },
  conditions: { marginBottom: 10 },
  conditionRow: { flexDirection: "row", marginBottom: 3 },
  conditionLabel: { width: 150, fontSize: 9.5, color: "#334155" },
  conditionValue: { flex: 1, fontSize: 9.5 },
  sectionTitle: { fontSize: 9, fontWeight: 700, letterSpacing: 0.6, textTransform: "uppercase", color: "#334155", marginBottom: 4, marginTop: 6 },
  signature: { marginTop: 24, marginLeft: "55%", fontSize: 10 },
  signatory: { marginTop: 3 },
  signatoryTitle: { marginTop: 1, fontSize: 9, color: "#475569" },
  signatureSpace: { height: 46, borderBottomWidth: 0.75, borderBottomColor: "#94a3b8" },
  signatureLabel: { marginTop: 3, fontSize: 8, color: "#475569" },
  footer: { position: "absolute", bottom: 22, left: 48, right: 48, fontSize: 7, color: "#64748b", textAlign: "center" },
});

export function TenderOfferLetterPdf({ data }: { data: OfferLetterPdfData }) {
  return (
    <Document title={data.title}>
      <Page size="A4" style={styles.page}>
        <View style={styles.header}>
          <View style={{ width: "50%" }}>
            {data.company.logoUrl ? (
              <View style={{ marginBottom: 6 }}>
                <PdfLogo logoUrl={data.company.logoUrl} />
              </View>
            ) : null}
            <Text style={styles.companyName}>{data.company.name}</Text>
            {data.company.rows.map((row, index) => (
              <Text key={index} style={styles.small}>
                {row}
              </Text>
            ))}
          </View>
          <View style={styles.recipient}>
            {data.recipient.name ? <Text style={styles.label}>{data.recipient.label}</Text> : null}
            <Text style={styles.recipientName}>{data.recipient.name}</Text>
            {data.recipient.rows.map((row, index) => (
              <Text key={index} style={styles.small}>
                {row}
              </Text>
            ))}
          </View>
        </View>

        <Text style={styles.placeAndDate}>{data.placeAndDate}</Text>
        <Text style={styles.title}>{data.title}</Text>

        {data.facts.length ? (
          <View style={styles.facts}>
            {data.facts.map((fact, index) => (
              <View key={index} style={styles.fact}>
                <Text style={styles.label}>{fact.label}</Text>
                <Text style={styles.factValue}>{fact.value}</Text>
              </View>
            ))}
          </View>
        ) : null}

        <Text style={styles.subject}>{data.subject}</Text>
        {data.paragraphs.map((paragraph, index) => (
          <Text key={index} style={styles.paragraph}>
            {paragraph}
          </Text>
        ))}

        <View style={styles.totals} wrap={false}>
          {data.totals.map((row, index) => (
            <View key={index} style={[styles.totalRow, index === 0 ? styles.totalRowFirst : {}, row.strong ? styles.totalStrong : {}]}>
              <Text style={[styles.totalLabel, row.strong ? styles.strong : {}]}>{row.label}</Text>
              <Text style={[styles.totalValue, row.strong ? styles.strong : {}]}>{row.value}</Text>
            </View>
          ))}
        </View>
        {(data.afterTotals ?? []).map((note, index) => (
          <Text key={index} style={styles.paragraph}>
            {note}
          </Text>
        ))}

        <View style={styles.conditions}>
          {data.conditions.map((row, index) => (
            <View key={index} style={styles.conditionRow}>
              <Text style={styles.conditionLabel}>{row.label}</Text>
              <Text style={styles.conditionValue}>{row.value}</Text>
            </View>
          ))}
        </View>

        {data.reservations ? (
          <View wrap={false}>
            <Text style={styles.sectionTitle}>{data.reservations.title}</Text>
            <Text style={styles.paragraph}>{data.reservations.text}</Text>
          </View>
        ) : null}

        <Text style={styles.paragraph}>{data.closing}</Text>
        <View style={styles.signature} wrap={false}>
          <Text>{data.signature}</Text>
          {data.signatory ? <Text style={styles.signatory}>{data.signatory}</Text> : null}
          {data.signatory && data.signatoryTitle ? <Text style={styles.signatoryTitle}>{data.signatoryTitle}</Text> : null}
          <View style={styles.signatureSpace} />
          <Text style={styles.signatureLabel}>{data.signatureLabel ?? ""}</Text>
        </View>
        <Text style={styles.footer} fixed>
          {data.footer}
        </Text>
      </Page>
    </Document>
  );
}
