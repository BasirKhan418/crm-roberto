/**
 * M07/B4: amendment PDF (AVN-YYYY-NNN). The header (logo / placeholder, identity card) and the party blocks reuse the
 * layout of the quote PDF (copied like the purchase-order PDF, so the quote PDF stays byte-identical). Sections:
 * parties, title + description, the contract changes (signed amounts: removals are negative), the amendment totals,
 * the contract impact (original contract → this amendment → new contract, excl. and incl. VAT), up to 6 photo
 * thumbnails and, on the signed version only, the customer's signature block. All texts arrive translated and all
 * amounts formatted (lib/pdf/render-amendment.ts).
 */
import { Document, Image, Page, StyleSheet, Text, View } from "@react-pdf/renderer";
import { PdfLogo } from "@/lib/pdf/PdfLogo";

export type AmendmentPdfLabels = Record<
  | "title"
  | "date"
  | "validUntil"
  | "company"
  | "client"
  | "project"
  | "lines"
  | "action"
  | "description"
  | "quantity"
  | "unit"
  | "unitPrice"
  | "vat"
  | "total"
  | "totalExclTax"
  | "totalVat"
  | "totalInclTax"
  | "contractImpact"
  | "originalContract"
  | "thisAmendment"
  | "newContract"
  | "exclTax"
  | "inclTax"
  | "photos"
  | "about"
  | "signature"
  | "signedBy"
  | "signedAt"
  | "none",
  string
>;

export type AmendmentPdfData = {
  number: string;
  date: string;
  validUntil: string | null;
  company: { name: string; rows: string[]; logoUrl: string | null };
  client: { name: string; rows: string[] };
  project: string;
  title: string;
  description: string | null;
  lines: Array<{ action: string; number: string; description: string; quantity: string; unit: string; unitPrice: string; vat: string; total: string; quantities?: string | null }>;
  totals: { exclTax: string; vat: string; inclTax: string };
  contract: { before: { exclTax: string; inclTax: string }; amendment: { exclTax: string; inclTax: string }; after: { exclTax: string; inclTax: string } };
  photos: Buffer[];
  signature: { png: Buffer; signerName: string; signedAt: string } | null;
  labels: AmendmentPdfLabels;
};

const styles = StyleSheet.create({
  page: { fontFamily: "Helvetica", fontSize: 10, color: "#0f172a", paddingTop: 32, paddingBottom: 36, paddingHorizontal: 40, backgroundColor: "#ffffff" },
  topHeader: { flexDirection: "row", justifyContent: "space-between", alignItems: "flex-start", gap: 16, marginBottom: 12 },
  identityCard: { width: "48%", borderWidth: 1, borderColor: "#e2e8f0", borderRadius: 8, paddingHorizontal: 14, paddingVertical: 11, backgroundColor: "#f8fafc" },
  identityTitle: { fontSize: 9, letterSpacing: 1.5, color: "#475569", marginBottom: 2 },
  identityNumber: { fontSize: 20, fontWeight: 700, color: "#0b1f5d", marginBottom: 6 },
  metaRow: { flexDirection: "row", gap: 16 },
  metaCol: { flex: 1, gap: 2 },
  label: { fontSize: 8, color: "#64748b", textTransform: "uppercase", letterSpacing: 0.8 },
  value: { fontSize: 10, color: "#0f172a" },
  partySection: { marginBottom: 12, borderBottomWidth: 1, borderBottomColor: "#e2e8f0", paddingBottom: 10 },
  partyRow: { flexDirection: "row", gap: 12 },
  partyBox: { flex: 1, borderWidth: 1, borderColor: "#e2e8f0", borderRadius: 8, paddingHorizontal: 10, paddingVertical: 8 },
  sectionTitle: { fontSize: 9, fontWeight: 700, letterSpacing: 0.6, textTransform: "uppercase", color: "#334155", marginBottom: 6 },
  infoRow: { borderBottomWidth: 1, borderBottomColor: "#e2e8f0", paddingVertical: 3 },
  infoRowLast: { borderBottomWidth: 0 },
  infoValue: { fontSize: 10, color: "#0f172a" },
  section: { marginBottom: 10 },
  heading: { fontSize: 13, fontWeight: 700, color: "#0b1f5d", marginBottom: 4 },
  paragraph: { fontSize: 9.5, color: "#334155", lineHeight: 1.4 },
  table: { borderWidth: 1, borderColor: "#cbd5e1", borderRadius: 8, overflow: "hidden" },
  tableHeader: { flexDirection: "row", backgroundColor: "#e2e8f0", borderBottomWidth: 1, borderBottomColor: "#cbd5e1", minHeight: 22, alignItems: "center" },
  tableRow: { flexDirection: "row", minHeight: 22, alignItems: "center", borderBottomWidth: 1, borderBottomColor: "#e2e8f0" },
  tableRowOpen: { borderBottomWidth: 0 },
  quantities: { fontSize: 8.5, color: "#334155", paddingHorizontal: 5, paddingBottom: 5, borderBottomWidth: 1, borderBottomColor: "#e2e8f0" },
  th: { fontSize: 8, fontWeight: 700, color: "#334155", paddingHorizontal: 5 },
  td: { fontSize: 8.5, color: "#0f172a", paddingHorizontal: 5, paddingVertical: 4 },
  colAction: { width: "13%" },
  colNumber: { width: "8%" },
  colDescription: { width: "31%" },
  colQuantity: { width: "9%", textAlign: "right" },
  colUnit: { width: "7%" },
  colUnitPrice: { width: "12%", textAlign: "right" },
  colVat: { width: "6%", textAlign: "right" },
  colTotal: { width: "14%", textAlign: "right" },
  totalsRow: { flexDirection: "row", gap: 12, marginTop: 10 },
  totals: { flex: 1, borderWidth: 1, borderColor: "#e2e8f0", borderRadius: 8, paddingHorizontal: 10, paddingVertical: 6 },
  totalRow: { flexDirection: "row", justifyContent: "space-between", paddingVertical: 2 },
  totalStrong: { fontSize: 10.5, fontWeight: 700, color: "#0b1f5d" },
  impactHeader: { flexDirection: "row", justifyContent: "space-between", paddingBottom: 2, borderBottomWidth: 1, borderBottomColor: "#e2e8f0", marginBottom: 2 },
  impactLabel: { width: "40%", paddingRight: 6 },
  impactValue: { width: "30%", textAlign: "right" },
  photos: { flexDirection: "row", flexWrap: "wrap", gap: 8 },
  // Client report 24 Dec 2026 P3-08: two large photos per row.
  photo: { width: 250, height: 187, objectFit: "cover", borderRadius: 4, borderWidth: 1, borderColor: "#e2e8f0" },
  signatureBox: { marginTop: 12, borderWidth: 1, borderColor: "#cbd5e1", borderRadius: 8, paddingHorizontal: 12, paddingVertical: 10 },
  signatureImage: { width: 220, height: 90, objectFit: "contain", marginTop: 6 },
});

function PartyBox({ title, rows }: { title: string; rows: string[] }) {
  return (
    <View style={styles.partyBox}>
      <Text style={styles.sectionTitle}>{title}</Text>
      {rows.map((row, index) => (
        <View key={`${title}-${index}`} style={index === rows.length - 1 ? [styles.infoRow, styles.infoRowLast] : styles.infoRow}>
          <Text style={styles.infoValue}>{row}</Text>
        </View>
      ))}
    </View>
  );
}

function ImpactRow({ label, exclTax, inclTax, strong = false }: { label: string; exclTax: string; inclTax: string; strong?: boolean }) {
  return (
    <View style={styles.totalRow}>
      <Text style={strong ? [styles.impactLabel, styles.totalStrong] : styles.impactLabel}>{label}</Text>
      <Text style={strong ? [styles.impactValue, styles.totalStrong] : styles.impactValue}>{exclTax}</Text>
      <Text style={strong ? [styles.impactValue, styles.totalStrong] : styles.impactValue}>{inclTax}</Text>
    </View>
  );
}

export function AmendmentPdfTemplate({ data }: { data: AmendmentPdfData }) {
  const t = data.labels;
  return (
    <Document title={data.number}>
      <Page size="A4" style={styles.page}>
        <View style={styles.topHeader}>
          <PdfLogo logoUrl={data.company.logoUrl} companyName={data.company.name} />
          <View style={styles.identityCard}>
            <Text style={styles.identityTitle}>{t.title}</Text>
            <Text style={styles.identityNumber}>{data.number}</Text>
            <View style={styles.metaRow}>
              <View style={styles.metaCol}>
                <Text style={styles.label}>{t.date}</Text>
                <Text style={styles.value}>{data.date}</Text>
              </View>
              <View style={styles.metaCol}>
                <Text style={styles.label}>{t.validUntil}</Text>
                <Text style={styles.value}>{data.validUntil ?? t.none}</Text>
              </View>
            </View>
          </View>
        </View>

        <View style={styles.partySection} wrap={false}>
          <View style={styles.partyRow}>
            <PartyBox title={t.company} rows={[data.company.name, ...data.company.rows]} />
            <PartyBox title={t.client} rows={[data.client.name, ...data.client.rows]} />
            <PartyBox title={t.project} rows={[data.project || t.none]} />
          </View>
        </View>

        <View style={styles.section}>
          <Text style={styles.heading}>{data.title}</Text>
          {data.description ? <Text style={styles.paragraph}>{data.description}</Text> : null}
        </View>

        <View style={styles.section}>
          <Text style={styles.sectionTitle}>{t.lines}</Text>
          <View style={styles.table}>
            <View style={styles.tableHeader} fixed>
              <Text style={[styles.th, styles.colAction]}>{t.action}</Text>
              <Text style={[styles.th, styles.colNumber]}>#</Text>
              <Text style={[styles.th, styles.colDescription]}>{t.description}</Text>
              <Text style={[styles.th, styles.colQuantity]}>{t.quantity}</Text>
              <Text style={[styles.th, styles.colUnit]}>{t.unit}</Text>
              <Text style={[styles.th, styles.colUnitPrice]}>{t.unitPrice}</Text>
              <Text style={[styles.th, styles.colVat]}>{t.vat}</Text>
              <Text style={[styles.th, styles.colTotal]}>{t.total}</Text>
            </View>
            {data.lines.map((line, index) => (
              <View key={`line-${index}`} wrap={false}>
                <View style={line.quantities ? [styles.tableRow, styles.tableRowOpen] : styles.tableRow}>
                  <Text style={[styles.td, styles.colAction]}>{line.action}</Text>
                  <Text style={[styles.td, styles.colNumber]}>{line.number}</Text>
                  <Text style={[styles.td, styles.colDescription]}>{line.description}</Text>
                  <Text style={[styles.td, styles.colQuantity]}>{line.quantity}</Text>
                  <Text style={[styles.td, styles.colUnit]}>{line.unit}</Text>
                  <Text style={[styles.td, styles.colUnitPrice]}>{line.unitPrice}</Text>
                  <Text style={[styles.td, styles.colVat]}>{line.vat}</Text>
                  <Text style={[styles.td, styles.colTotal]}>{line.total}</Text>
                </View>
                {line.quantities ? <Text style={styles.quantities}>{line.quantities}</Text> : null}
              </View>
            ))}
          </View>
          <View style={styles.totalsRow} wrap={false}>
            <View style={styles.totals}>
              <View style={styles.totalRow}>
                <Text>{t.totalExclTax}</Text>
                <Text>{data.totals.exclTax}</Text>
              </View>
              <View style={styles.totalRow}>
                <Text>{t.totalVat}</Text>
                <Text>{data.totals.vat}</Text>
              </View>
              <View style={styles.totalRow}>
                <Text style={styles.totalStrong}>{t.totalInclTax}</Text>
                <Text style={styles.totalStrong}>{data.totals.inclTax}</Text>
              </View>
            </View>
            <View style={[styles.totals, { flex: 1.6 }]}>
              <Text style={styles.sectionTitle}>{t.contractImpact}</Text>
              <View style={styles.impactHeader}>
                <Text style={styles.impactLabel}> </Text>
                <Text style={[styles.impactValue, styles.label]}>{t.exclTax}</Text>
                <Text style={[styles.impactValue, styles.label]}>{t.inclTax}</Text>
              </View>
              <ImpactRow label={t.originalContract} exclTax={data.contract.before.exclTax} inclTax={data.contract.before.inclTax} />
              <ImpactRow label={t.thisAmendment} exclTax={data.contract.amendment.exclTax} inclTax={data.contract.amendment.inclTax} />
              <ImpactRow label={t.newContract} exclTax={data.contract.after.exclTax} inclTax={data.contract.after.inclTax} strong />
            </View>
          </View>
        </View>

        {data.photos.length > 0 ? (
          <View style={styles.section}>
            {Array.from({ length: Math.ceil(data.photos.length / 2) }, (_, row) => (
              <View key={`photos-${row}`} wrap={false} style={{ marginBottom: 8 }}>
                {row === 0 ? <Text style={styles.sectionTitle}>{t.photos}</Text> : null}
                <View style={styles.photos}>
                  {data.photos.slice(row * 2, row * 2 + 2).map((photo, index) => (
                    // eslint-disable-next-line jsx-a11y/alt-text
                    <Image key={`photo-${row}-${index}`} style={styles.photo} src={{ data: photo, format: "jpg" }} />
                  ))}
                </View>
              </View>
            ))}
          </View>
        ) : null}

        {data.signature ? (
          <View style={styles.signatureBox} wrap={false}>
            <Text style={styles.sectionTitle}>{t.signature}</Text>
            <Text style={styles.paragraph}>{`${t.signedBy}: ${data.signature.signerName}`}</Text>
            <Text style={styles.paragraph}>{`${t.signedAt}: ${data.signature.signedAt}`}</Text>
            {/* eslint-disable-next-line jsx-a11y/alt-text */}
            <Image style={styles.signatureImage} src={{ data: data.signature.png, format: "png" }} />
          </View>
        ) : null}
      </Page>
    </Document>
  );
}
