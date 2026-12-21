/**
 * Client spec 21 Dec 2026 §4.3: « Récapitulatif TVA » for a month / quarter / year — totals (collected, deductible,
 * balance) and the breakdown by rate (17 / 14 / 8 / 3 / 0 %). Texts and amounts arrive formatted
 * (lib/accounting/vat-summary-pdf.ts).
 */
import { Document, Page, StyleSheet, Text, View } from "@react-pdf/renderer";

import { PdfLogo } from "@/lib/pdf/PdfLogo";

export type VatSummaryPdfData = {
  title: string;
  periodLabel: string;
  scopeLabel: string | null;
  company: { name: string; rows: string[]; logoUrl: string | null };
  summary: { title: string; headers: [string, string, string, string, string]; rows: Array<{ cells: [string, string, string, string, string]; strong?: boolean }> };
  rates: { title: string; headers: [string, string, string, string, string, string]; rows: Array<{ cells: [string, string, string, string, string, string]; muted?: boolean }>; total: [string, string, string, string, string, string] };
  balance: { label: string; value: string };
  note: string;
  footer: string;
};

const styles = StyleSheet.create({
  page: { fontFamily: "Helvetica", fontSize: 9.5, color: "#0f172a", paddingTop: 36, paddingBottom: 52, paddingHorizontal: 42, backgroundColor: "#ffffff" },
  header: { flexDirection: "row", justifyContent: "space-between", alignItems: "flex-start", marginBottom: 18 },
  companyName: { fontSize: 12, fontWeight: 700, color: "#0b1f5d", marginTop: 4 },
  small: { fontSize: 8.5, color: "#475569" },
  title: { fontSize: 17, fontWeight: 700, color: "#0b1f5d", textAlign: "right" },
  period: { fontSize: 11, textAlign: "right", marginTop: 4 },
  scope: { fontSize: 8.5, color: "#475569", textAlign: "right", marginTop: 2 },
  sectionTitle: { fontSize: 9.5, fontWeight: 700, letterSpacing: 0.6, textTransform: "uppercase", color: "#334155", marginBottom: 6, marginTop: 14 },
  table: { borderWidth: 1, borderColor: "#e2e8f0", borderRadius: 4 },
  head: { flexDirection: "row", backgroundColor: "#f1f5f9", borderBottomWidth: 1, borderBottomColor: "#e2e8f0" },
  row: { flexDirection: "row", borderBottomWidth: 1, borderBottomColor: "#f1f5f9" },
  totalRow: { flexDirection: "row", backgroundColor: "#f8fafc" },
  cell: { paddingVertical: 5, paddingHorizontal: 6, fontSize: 9 },
  headCell: { paddingVertical: 5, paddingHorizontal: 6, fontSize: 8, fontWeight: 700, color: "#334155" },
  right: { textAlign: "right" },
  strong: { fontWeight: 700 },
  muted: { color: "#94a3b8" },
  balance: { flexDirection: "row", justifyContent: "space-between", alignItems: "center", marginTop: 16, borderWidth: 1, borderColor: "#0b1f5d", borderRadius: 4, paddingVertical: 8, paddingHorizontal: 10 },
  balanceLabel: { fontSize: 11, fontWeight: 700, color: "#0b1f5d" },
  balanceValue: { fontSize: 14, fontWeight: 700, color: "#0b1f5d" },
  note: { fontSize: 7.5, color: "#64748b", marginTop: 10, lineHeight: 1.4 },
  footer: { position: "absolute", bottom: 20, left: 42, right: 42, fontSize: 7, color: "#64748b", textAlign: "center" },
});

const SUMMARY_WIDTHS = ["36%", "12%", "17%", "17%", "18%"];
const RATE_WIDTHS = ["10%", "18%", "18%", "18%", "18%", "18%"];

export function VatSummaryPdf({ data }: { data: VatSummaryPdfData }) {
  return (
    <Document title={`${data.title} – ${data.periodLabel}`}>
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
          <View style={{ width: "45%", marginTop: 6 }}>
            <Text style={styles.title}>{data.title}</Text>
            <Text style={styles.period}>{data.periodLabel}</Text>
            {data.scopeLabel ? <Text style={styles.scope}>{data.scopeLabel}</Text> : null}
          </View>
        </View>

        <Text style={styles.sectionTitle}>{data.summary.title}</Text>
        <View style={styles.table}>
          <View style={styles.head}>
            {data.summary.headers.map((header, index) => (
              <Text key={index} style={[styles.headCell, { width: SUMMARY_WIDTHS[index] }, index > 0 ? styles.right : {}]}>
                {header}
              </Text>
            ))}
          </View>
          {data.summary.rows.map((row, rowIndex) => (
            <View key={rowIndex} style={row.strong ? styles.totalRow : styles.row} wrap={false}>
              {row.cells.map((cell, index) => (
                <Text key={index} style={[styles.cell, { width: SUMMARY_WIDTHS[index] }, index > 0 ? styles.right : {}, row.strong ? styles.strong : {}]}>
                  {cell}
                </Text>
              ))}
            </View>
          ))}
        </View>

        <Text style={styles.sectionTitle}>{data.rates.title}</Text>
        <View style={styles.table}>
          <View style={styles.head}>
            {data.rates.headers.map((header, index) => (
              <Text key={index} style={[styles.headCell, { width: RATE_WIDTHS[index] }, index > 0 ? styles.right : {}]}>
                {header}
              </Text>
            ))}
          </View>
          {data.rates.rows.map((row, rowIndex) => (
            <View key={rowIndex} style={styles.row} wrap={false}>
              {row.cells.map((cell, index) => (
                <Text key={index} style={[styles.cell, { width: RATE_WIDTHS[index] }, index > 0 ? styles.right : {}, row.muted ? styles.muted : {}]}>
                  {cell}
                </Text>
              ))}
            </View>
          ))}
          <View style={styles.totalRow} wrap={false}>
            {data.rates.total.map((cell, index) => (
              <Text key={index} style={[styles.cell, styles.strong, { width: RATE_WIDTHS[index] }, index > 0 ? styles.right : {}]}>
                {cell}
              </Text>
            ))}
          </View>
        </View>

        <View style={styles.balance} wrap={false}>
          <Text style={styles.balanceLabel}>{data.balance.label}</Text>
          <Text style={styles.balanceValue}>{data.balance.value}</Text>
        </View>
        <Text style={styles.note}>{data.note}</Text>

        <Text style={styles.footer} render={({ pageNumber, totalPages }) => `${data.footer} · ${pageNumber}/${totalPages}`} fixed />
      </Page>
    </Document>
  );
}
