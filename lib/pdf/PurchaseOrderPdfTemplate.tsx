/**
 * M06/B4: purchase-order PDF (BC-YYYY-NNN). The header (logo / placeholder, identity card) and the company block reuse
 * the layout and styles of the quote PDF (lib/pdf/QuotePdfTemplate.tsx, copied so the quote PDF stays byte-identical).
 * All texts come in already translated (lib/pdf/render-purchase-order.ts); money is euros, formatted here.
 */
import { Document, Page, StyleSheet, Text, View } from "@react-pdf/renderer";
import { PdfLogo } from "@/lib/pdf/PdfLogo";
import { breakLongWords } from "@/lib/pdf/break-long-words";

export type PurchaseOrderPdfLabels = Record<
  | "title"
  | "date"
  | "expectedDelivery"
  | "orderedBy"
  | "supplier"
  | "deliveryAddress"
  | "deliverTo"
  | "deliverToDepot"
  | "deliverToSite"
  | "siteLead"
  | "project"
  | "lines"
  | "description"
  | "quantity"
  | "unit"
  | "unitPrice"
  | "vat"
  | "total"
  | "totalExclTax"
  | "totalVat"
  | "totalInclTax"
  | "notes"
  | "none",
  string
>;

export type PurchaseOrderPdfData = {
  number: string;
  date: string;
  expectedDelivery: string | null;
  company: { name: string; rows: string[]; logoUrl: string | null };
  supplier: { name: string; rows: string[] };
  deliveryAddress: string | null;
  /** « Dépôt » / « Chantier » (§5.4), null for an order written before « Livrer à ». */
  deliveryTarget?: string | null;
  /** « Jean Dupont – +352 621 000 000 »: the site lead to call on delivery. */
  deliveryContact?: string | null;
  project: string | null;
  lines: Array<{ description: string; quantity: string; unit: string; unitPrice: string; vat: string; total: string }>;
  totals: { totalExclTax: string; totalVat: string; totalInclTax: string };
  notes: string | null;
  labels: PurchaseOrderPdfLabels;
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
  partyBox: { flex: 1, minWidth: 0, borderWidth: 1, borderColor: "#e2e8f0", borderRadius: 8, paddingHorizontal: 10, paddingVertical: 8 },
  sectionTitle: { fontSize: 9, fontWeight: 700, letterSpacing: 0.6, textTransform: "uppercase", color: "#334155", marginBottom: 6 },
  infoRow: { borderBottomWidth: 1, borderBottomColor: "#e2e8f0", paddingVertical: 3 },
  infoRowLast: { borderBottomWidth: 0 },
  infoValue: { fontSize: 10, color: "#0f172a" },
  section: { marginBottom: 10 },
  table: { borderWidth: 1, borderColor: "#cbd5e1", borderRadius: 8, overflow: "hidden" },
  tableHeader: { flexDirection: "row", backgroundColor: "#e2e8f0", borderBottomWidth: 1, borderBottomColor: "#cbd5e1", minHeight: 22, alignItems: "center" },
  tableRow: { flexDirection: "row", minHeight: 22, alignItems: "center", borderBottomWidth: 1, borderBottomColor: "#e2e8f0" },
  th: { fontSize: 8, fontWeight: 700, color: "#334155", paddingHorizontal: 6 },
  td: { fontSize: 9, color: "#0f172a", paddingHorizontal: 6, paddingVertical: 4 },
  colDescription: { width: "36%" },
  colQuantity: { width: "12%", textAlign: "right" },
  colUnit: { width: "10%" },
  colUnitPrice: { width: "16%", textAlign: "right" },
  colVat: { width: "8%", textAlign: "right" },
  colTotal: { width: "18%", textAlign: "right" },
  totals: { marginTop: 10, marginLeft: "auto", width: "45%", borderWidth: 1, borderColor: "#e2e8f0", borderRadius: 8, paddingHorizontal: 10, paddingVertical: 6 },
  totalRow: { flexDirection: "row", justifyContent: "space-between", paddingVertical: 2 },
  totalStrong: { fontSize: 11, fontWeight: 700, color: "#0b1f5d" },
  notes: { marginTop: 12, fontSize: 9, color: "#334155", lineHeight: 1.4 },
});

/**
 * Client report 27 Dec 2026 BUG-04: inner widths (points) of the places a long word can overflow. A4 less the page
 * margins is 515 pt: three party boxes with two gaps, their borders and padding; the table columns less their padding.
 */
const PARTY_WIDTH = 140;
const DESCRIPTION_WIDTH = 170;
const UNIT_WIDTH = 38;
const PAGE_WIDTH = 510;

function PartyBox({ title, rows }: { title: string; rows: string[] }) {
  return (
    <View style={styles.partyBox}>
      <Text style={styles.sectionTitle}>{title}</Text>
      {rows.map((row, index) => (
        <View key={`${title}-${index}`} style={index === rows.length - 1 ? [styles.infoRow, styles.infoRowLast] : styles.infoRow}>
          <Text style={styles.infoValue}>{breakLongWords(row, PARTY_WIDTH, 10)}</Text>
        </View>
      ))}
    </View>
  );
}

export function PurchaseOrderPdfTemplate({ data }: { data: PurchaseOrderPdfData }) {
  const t = data.labels;
  const deliveryRows = [
    ...(data.deliveryTarget ? [data.deliveryTarget] : []),
    data.deliveryAddress ?? t.none,
    ...(data.project ? [`${t.project}: ${data.project}`] : []),
    ...(data.deliveryContact ? [`${t.siteLead}: ${data.deliveryContact}`] : []),
  ];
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
                <Text style={styles.label}>{t.expectedDelivery}</Text>
                <Text style={styles.value}>{data.expectedDelivery ?? t.none}</Text>
              </View>
            </View>
          </View>
        </View>

        <View style={styles.partySection} wrap={false}>
          <View style={styles.partyRow}>
            <PartyBox title={t.orderedBy} rows={[data.company.name, ...data.company.rows]} />
            <PartyBox title={t.supplier} rows={[data.supplier.name, ...data.supplier.rows]} />
            <PartyBox title={data.deliveryTarget ? t.deliverTo : t.deliveryAddress} rows={deliveryRows} />
          </View>
        </View>

        <View style={styles.section}>
          <Text style={styles.sectionTitle}>{t.lines}</Text>
          <View style={styles.table}>
            <View style={styles.tableHeader} fixed>
              <Text style={[styles.th, styles.colDescription]}>{t.description}</Text>
              <Text style={[styles.th, styles.colQuantity]}>{t.quantity}</Text>
              <Text style={[styles.th, styles.colUnit]}>{t.unit}</Text>
              <Text style={[styles.th, styles.colUnitPrice]}>{t.unitPrice}</Text>
              <Text style={[styles.th, styles.colVat]}>{t.vat}</Text>
              <Text style={[styles.th, styles.colTotal]}>{t.total}</Text>
            </View>
            {data.lines.map((line, index) => (
              <View key={`line-${index}`} style={styles.tableRow} wrap={false}>
                <Text style={[styles.td, styles.colDescription]}>{breakLongWords(line.description, DESCRIPTION_WIDTH, 9)}</Text>
                <Text style={[styles.td, styles.colQuantity]}>{line.quantity}</Text>
                <Text style={[styles.td, styles.colUnit]}>{breakLongWords(line.unit, UNIT_WIDTH, 9)}</Text>
                <Text style={[styles.td, styles.colUnitPrice]}>{line.unitPrice}</Text>
                <Text style={[styles.td, styles.colVat]}>{line.vat}</Text>
                <Text style={[styles.td, styles.colTotal]}>{line.total}</Text>
              </View>
            ))}
          </View>
          <View style={styles.totals} wrap={false}>
            <View style={styles.totalRow}>
              <Text>{t.totalExclTax}</Text>
              <Text>{data.totals.totalExclTax}</Text>
            </View>
            <View style={styles.totalRow}>
              <Text>{t.totalVat}</Text>
              <Text>{data.totals.totalVat}</Text>
            </View>
            <View style={styles.totalRow}>
              <Text style={styles.totalStrong}>{t.totalInclTax}</Text>
              <Text style={styles.totalStrong}>{data.totals.totalInclTax}</Text>
            </View>
          </View>
        </View>

        {data.notes ? (
          <View wrap={false}>
            <Text style={styles.sectionTitle}>{t.notes}</Text>
            <Text style={styles.notes}>{breakLongWords(data.notes, PAGE_WIDTH, 9)}</Text>
          </View>
        ) : null}
      </Page>
    </Document>
  );
}
