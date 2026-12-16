/**
 * M07/B6: completion report PDF (procès-verbal de réception). Header and company block follow the purchase-order /
 * quote PDF layout. Every text arrives already translated and formatted (lib/pdf/render-completion-report.ts):
 * this file only lays it out. Images are data URLs (company logo stays a URL). Money columns are rendered only when
 * `showAmounts` (CompanySettings.billing.hideAmountsOnCompletion = false). The footer (signature timestamp, IP,
 * user agent) and the page numbers repeat on every page.
 */
import { Document, Image, Page, StyleSheet, Text, View } from "@react-pdf/renderer";
import { PdfLogo } from "@/lib/pdf/PdfLogo";

export type CompletionPdfLabels = Record<
  | "title"
  | "preview"
  | "version"
  | "project"
  | "client"
  | "site"
  | "completionDate"
  | "summary"
  | "work"
  | "number"
  | "description"
  | "unit"
  | "contractQty"
  | "completedQty"
  | "percent"
  | "amount"
  | "amendments"
  | "photos"
  | "reservations"
  | "noReservations"
  | "comments"
  | "signature"
  | "companySignature"
  | "clientSignature"
  | "companySignatureSpace"
  | "none",
  string
>;

export type CompletionPdfData = {
  labels: CompletionPdfLabels;
  preview: boolean;
  company: { name: string; rows: string[]; logoUrl: string | null };
  version: string;
  supersedes: string | null;
  project: string;
  client: { name: string; rows: string[] };
  site: string | null;
  completionDate: string;
  summary: string | null;
  showAmounts: boolean;
  work: Array<{ number: string; description: string; unit: string; contractQty: string; completedQty: string; percent: string; amount: string | null }>;
  amendments: Array<{ number: string; title: string; amount: string | null }>;
  photos: Array<{ dataUrl: string; caption: string }>;
  morePhotos: string | null;
  reservations: Array<{ description: string; meta: string | null }>;
  comments: string | null;
  /** Garage sector (§14): restitution block (final mileage, test drive, recommendations), or null. */
  garage?: { title: string; rows: Array<{ label: string; value: string }>; recommendationsTitle: string; recommendations: string | null } | null;
  /** Garage repair orders have no work items: the empty work table is left out. */
  hideWork?: boolean;
  signature: { imageDataUrl: string; signedBy: string; signedAt: string; method: string } | null;
  /** Client report 16 Dec 2026: « Réception prononcée avec / sans réserves » (null in garage mode). */
  receptionStatement?: string | null;
  /** Client report 16 Dec 2026: the contractor's signature block (company name and representative). */
  companySignature?: { name: string; representative: string | null } | null;
  /** Repeated at the bottom of every page (signed timestamp + IP / user agent), or null on a preview. */
  footer: string | null;
  pageLabel: (page: number, total: number) => string;
};

const styles = StyleSheet.create({
  page: { fontFamily: "Helvetica", fontSize: 10, color: "#0f172a", paddingTop: 32, paddingBottom: 56, paddingHorizontal: 40, backgroundColor: "#ffffff" },
  topHeader: { flexDirection: "row", justifyContent: "space-between", alignItems: "flex-start", gap: 16, marginBottom: 12 },
  companyName: { fontSize: 12, fontWeight: 700, color: "#0b1f5d", marginTop: 4 },
  companyRow: { fontSize: 8, color: "#475569" },
  identityCard: { width: "48%", borderWidth: 1, borderColor: "#e2e8f0", borderRadius: 8, paddingHorizontal: 14, paddingVertical: 11, backgroundColor: "#f8fafc" },
  identityTitle: { fontSize: 14, fontWeight: 700, color: "#0b1f5d", marginBottom: 4 },
  previewBadge: { fontSize: 9, color: "#b91c1c", fontWeight: 700, marginBottom: 4 },
  label: { fontSize: 8, color: "#64748b", textTransform: "uppercase", letterSpacing: 0.8 },
  value: { fontSize: 10, color: "#0f172a", marginBottom: 3 },
  partyRow: { flexDirection: "row", gap: 12, marginBottom: 12 },
  partyBox: { flex: 1, borderWidth: 1, borderColor: "#e2e8f0", borderRadius: 8, paddingHorizontal: 10, paddingVertical: 8 },
  sectionTitle: { fontSize: 9, fontWeight: 700, letterSpacing: 0.6, textTransform: "uppercase", color: "#334155", marginBottom: 6, marginTop: 10 },
  paragraph: { fontSize: 9, color: "#334155", lineHeight: 1.4 },
  table: { borderWidth: 1, borderColor: "#cbd5e1", borderRadius: 6 },
  tableHeader: { flexDirection: "row", backgroundColor: "#e2e8f0", minHeight: 20, alignItems: "center" },
  tableRow: { flexDirection: "row", minHeight: 18, alignItems: "center", borderTopWidth: 1, borderTopColor: "#e2e8f0" },
  th: { fontSize: 7.5, fontWeight: 700, color: "#334155", paddingHorizontal: 4 },
  td: { fontSize: 8.5, color: "#0f172a", paddingHorizontal: 4, paddingVertical: 3 },
  colNumber: { width: "8%" },
  colDescription: { flexGrow: 1, flexBasis: 0 },
  colUnit: { width: "8%" },
  colQty: { width: "11%", textAlign: "right" },
  colPercent: { width: "8%", textAlign: "right" },
  colAmount: { width: "15%", textAlign: "right" },
  photoGrid: { flexDirection: "row", flexWrap: "wrap", gap: 6 },
  photoCell: { width: "23.5%", marginBottom: 4 },
  photo: { width: "100%", height: 90, objectFit: "cover", borderRadius: 4 },
  photoCaption: { fontSize: 7, color: "#64748b", marginTop: 2 },
  reservation: { flexDirection: "row", gap: 6, marginBottom: 3 },
  statement: { marginTop: 12, borderWidth: 1, borderColor: "#0b1f5d", borderRadius: 6, paddingHorizontal: 10, paddingVertical: 7, fontSize: 10, fontWeight: 700, color: "#0b1f5d", lineHeight: 1.4 },
  signatureRow: { marginTop: 12, flexDirection: "row", gap: 12 },
  signatureBox: { flex: 1, borderWidth: 1, borderColor: "#cbd5e1", borderRadius: 8, padding: 10, minHeight: 150 },
  signatureImage: { width: "100%", height: 120, objectFit: "contain", marginVertical: 4 },
  footer: { position: "absolute", bottom: 20, left: 40, right: 40, flexDirection: "row", justifyContent: "space-between", fontSize: 7, color: "#64748b" },
});

export function CompletionReportPdfTemplate({ data }: { data: CompletionPdfData }) {
  const { labels } = data;
  return (
    <Document title={`${labels.title} ${data.project}`}>
      <Page size="A4" style={styles.page}>
        <View style={styles.topHeader}>
          <View style={{ width: "48%" }}>
            {data.company.logoUrl ? (
              <View style={{ marginBottom: 6 }}>
                <PdfLogo logoUrl={data.company.logoUrl} />
              </View>
            ) : null}
            <Text style={styles.companyName}>{data.company.name}</Text>
            {data.company.rows.map((row, index) => (
              <Text key={index} style={styles.companyRow}>
                {row}
              </Text>
            ))}
          </View>
          <View style={styles.identityCard}>
            {data.preview ? <Text style={styles.previewBadge}>{labels.preview}</Text> : null}
            <Text style={styles.identityTitle}>{labels.title}</Text>
            <Text style={styles.label}>{labels.version}</Text>
            <Text style={styles.value}>{data.version}</Text>
            {data.supersedes ? <Text style={styles.companyRow}>{data.supersedes}</Text> : null}
            <Text style={styles.label}>{labels.completionDate}</Text>
            <Text style={styles.value}>{data.completionDate}</Text>
          </View>
        </View>

        <View style={styles.partyRow}>
          <View style={styles.partyBox}>
            <Text style={styles.label}>{labels.project}</Text>
            <Text style={styles.value}>{data.project}</Text>
            {data.site ? (
              <>
                <Text style={styles.label}>{labels.site}</Text>
                <Text style={styles.value}>{data.site}</Text>
              </>
            ) : null}
          </View>
          <View style={styles.partyBox}>
            <Text style={styles.label}>{labels.client}</Text>
            <Text style={styles.value}>{data.client.name}</Text>
            {data.client.rows.map((row, index) => (
              <Text key={index} style={styles.companyRow}>
                {row}
              </Text>
            ))}
          </View>
        </View>

        {data.summary ? (
          <View>
            <Text style={styles.sectionTitle}>{labels.summary}</Text>
            <Text style={styles.paragraph}>{data.summary}</Text>
          </View>
        ) : null}

        {data.garage ? (
          <View wrap={false}>
            <Text style={styles.sectionTitle}>{data.garage.title}</Text>
            <View style={styles.partyRow}>
              {data.garage.rows.map((row, index) => (
                <View key={index} style={styles.partyBox}>
                  <Text style={styles.label}>{row.label}</Text>
                  <Text style={styles.value}>{row.value}</Text>
                </View>
              ))}
            </View>
            {data.garage.recommendations ? (
              <View>
                <Text style={styles.sectionTitle}>{data.garage.recommendationsTitle}</Text>
                <Text style={styles.paragraph}>{data.garage.recommendations}</Text>
              </View>
            ) : null}
          </View>
        ) : null}

        {data.hideWork ? null : <Text style={styles.sectionTitle}>{labels.work}</Text>}
        {data.hideWork ? null : (
        <View style={styles.table}>
          <View style={styles.tableHeader} fixed>
            <Text style={[styles.th, styles.colNumber]}>{labels.number}</Text>
            <Text style={[styles.th, styles.colDescription]}>{labels.description}</Text>
            <Text style={[styles.th, styles.colUnit]}>{labels.unit}</Text>
            <Text style={[styles.th, styles.colQty]}>{labels.contractQty}</Text>
            <Text style={[styles.th, styles.colQty]}>{labels.completedQty}</Text>
            <Text style={[styles.th, styles.colPercent]}>{labels.percent}</Text>
            {data.showAmounts ? <Text style={[styles.th, styles.colAmount]}>{labels.amount}</Text> : null}
          </View>
          {data.work.length === 0 ? (
            <View style={styles.tableRow}>
              <Text style={[styles.td, styles.colDescription]}>{labels.none}</Text>
            </View>
          ) : (
            data.work.map((row, index) => (
              <View key={index} style={styles.tableRow} wrap={false}>
                <Text style={[styles.td, styles.colNumber]}>{row.number}</Text>
                <Text style={[styles.td, styles.colDescription]}>{row.description}</Text>
                <Text style={[styles.td, styles.colUnit]}>{row.unit}</Text>
                <Text style={[styles.td, styles.colQty]}>{row.contractQty}</Text>
                <Text style={[styles.td, styles.colQty]}>{row.completedQty}</Text>
                <Text style={[styles.td, styles.colPercent]}>{row.percent}</Text>
                {data.showAmounts ? <Text style={[styles.td, styles.colAmount]}>{row.amount ?? ""}</Text> : null}
              </View>
            ))
          )}
        </View>
        )}

        {data.amendments.length > 0 ? (
          <View>
            <Text style={styles.sectionTitle}>{labels.amendments}</Text>
            <View style={styles.table}>
              {data.amendments.map((row, index) => (
                <View key={index} style={styles.tableRow} wrap={false}>
                  <Text style={[styles.td, { width: "20%" }]}>{row.number}</Text>
                  <Text style={[styles.td, styles.colDescription]}>{row.title}</Text>
                  {data.showAmounts ? <Text style={[styles.td, styles.colAmount]}>{row.amount ?? ""}</Text> : null}
                </View>
              ))}
            </View>
          </View>
        ) : null}

        {data.photos.length > 0 || data.morePhotos ? (
          <View>
            <Text style={styles.sectionTitle}>{labels.photos}</Text>
            <View style={styles.photoGrid}>
              {data.photos.map((photo, index) => (
                <View key={index} style={styles.photoCell} wrap={false}>
                  {/* eslint-disable-next-line jsx-a11y/alt-text -- react-pdf Image has no alt attribute */}
                  <Image style={styles.photo} src={photo.dataUrl} />
                  <Text style={styles.photoCaption}>{photo.caption}</Text>
                </View>
              ))}
            </View>
            {data.morePhotos ? <Text style={styles.paragraph}>{data.morePhotos}</Text> : null}
          </View>
        ) : null}

        <Text style={styles.sectionTitle}>{labels.reservations}</Text>
        {data.reservations.length === 0 ? (
          <Text style={styles.paragraph}>{labels.noReservations}</Text>
        ) : (
          data.reservations.map((reservation, index) => (
            <View key={index} style={styles.reservation} wrap={false}>
              <Text style={styles.paragraph}>{`${index + 1}.`}</Text>
              <View style={{ flex: 1 }}>
                <Text style={styles.paragraph}>{reservation.description}</Text>
                {reservation.meta ? <Text style={styles.photoCaption}>{reservation.meta}</Text> : null}
              </View>
            </View>
          ))
        )}

        {data.comments ? (
          <View>
            <Text style={styles.sectionTitle}>{labels.comments}</Text>
            <Text style={styles.paragraph}>{data.comments}</Text>
          </View>
        ) : null}

        {/* Client report 16 Dec 2026: the reception statement, then both signatures side by side (the customer's large). */}
        {data.receptionStatement ? (
          <Text style={styles.statement} wrap={false}>
            {data.receptionStatement}
          </Text>
        ) : null}

        {data.signature || data.companySignature ? (
          <View style={styles.signatureRow} wrap={false}>
            {data.companySignature ? (
              <View style={styles.signatureBox}>
                <Text style={styles.label}>{labels.companySignature}</Text>
                <Text style={styles.value}>{data.companySignature.name}</Text>
                {data.companySignature.representative ? <Text style={styles.paragraph}>{data.companySignature.representative}</Text> : null}
                <Text style={[styles.photoCaption, { marginTop: 8 }]}>{labels.companySignatureSpace}</Text>
              </View>
            ) : null}
            <View style={styles.signatureBox}>
              <Text style={styles.label}>{data.companySignature ? labels.clientSignature : labels.signature}</Text>
              {data.signature ? (
                <>
                  {/* eslint-disable-next-line jsx-a11y/alt-text -- react-pdf Image has no alt attribute */}
                  <Image style={styles.signatureImage} src={data.signature.imageDataUrl} />
                  <Text style={styles.value}>{data.signature.signedBy}</Text>
                  <Text style={styles.paragraph}>{data.signature.signedAt}</Text>
                  <Text style={styles.paragraph}>{data.signature.method}</Text>
                </>
              ) : null}
            </View>
          </View>
        ) : null}

        <View style={styles.footer} fixed>
          <Text style={{ maxWidth: "80%" }}>{data.footer ?? (data.preview ? labels.preview : "")}</Text>
          <Text render={({ pageNumber, totalPages }) => data.pageLabel(pageNumber, totalPages)} />
        </View>
      </Page>
    </Document>
  );
}
