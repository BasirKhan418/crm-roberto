/**
 * Garage sector (automotive requirements §6): vehicle reception report PDF. Same header / company block as the
 * completion report. Every text arrives translated and formatted (lib/pdf/render-vehicle-reception.ts): this file only
 * lays it out. Images are data URLs (the company logo stays a URL).
 */
import { Document, Image, Page, StyleSheet, Text, View } from "@react-pdf/renderer";
import { PdfLogo } from "@/lib/pdf/PdfLogo";

export type ReceptionPdfData = {
  title: string;
  company: { name: string; rows: string[]; logoUrl: string | null };
  order: { label: string; value: string };
  client: { label: string; name: string; rows: string[] };
  vehicle: { label: string; rows: Array<{ label: string; value: string }> };
  facts: Array<{ label: string; value: string }>;
  sections: Array<{ title: string; text: string }>;
  checklist: { title: string; items: Array<{ label: string; checked: boolean }> } | null;
  damages: { title: string; empty: string; rows: Array<{ zone: string; kind: string; description: string }> };
  photos: { title: string; items: Array<{ dataUrl: string; caption: string }>; more: string | null };
  signature: { title: string; imageDataUrl: string; signedBy: string; signedAt: string; statement: string };
  footer: string;
  pageLabel: (page: number, total: number) => string;
};

const styles = StyleSheet.create({
  page: { fontFamily: "Helvetica", fontSize: 10, color: "#0f172a", paddingTop: 32, paddingBottom: 56, paddingHorizontal: 40, backgroundColor: "#ffffff" },
  topHeader: { flexDirection: "row", justifyContent: "space-between", alignItems: "flex-start", gap: 16, marginBottom: 12 },
  companyName: { fontSize: 12, fontWeight: 700, color: "#0b1f5d", marginTop: 4 },
  small: { fontSize: 8, color: "#475569" },
  identityCard: { width: "48%", borderWidth: 1, borderColor: "#e2e8f0", borderRadius: 8, paddingHorizontal: 14, paddingVertical: 11, backgroundColor: "#f8fafc" },
  identityTitle: { fontSize: 14, fontWeight: 700, color: "#0b1f5d", marginBottom: 4 },
  label: { fontSize: 8, color: "#64748b", textTransform: "uppercase", letterSpacing: 0.8 },
  value: { fontSize: 10, color: "#0f172a", marginBottom: 3 },
  row: { flexDirection: "row", gap: 12, marginBottom: 10 },
  box: { flex: 1, borderWidth: 1, borderColor: "#e2e8f0", borderRadius: 8, paddingHorizontal: 10, paddingVertical: 8 },
  sectionTitle: { fontSize: 9, fontWeight: 700, letterSpacing: 0.6, textTransform: "uppercase", color: "#334155", marginBottom: 6, marginTop: 10 },
  paragraph: { fontSize: 9, color: "#334155", lineHeight: 1.4 },
  facts: { flexDirection: "row", flexWrap: "wrap", borderWidth: 1, borderColor: "#e2e8f0", borderRadius: 8, paddingVertical: 6 },
  fact: { width: "33.3%", paddingHorizontal: 10, paddingVertical: 4 },
  checklist: { flexDirection: "row", flexWrap: "wrap" },
  checkItem: { width: "33.3%", fontSize: 8.5, color: "#334155", marginBottom: 3 },
  table: { borderWidth: 1, borderColor: "#cbd5e1", borderRadius: 6 },
  tableHeader: { flexDirection: "row", backgroundColor: "#e2e8f0", minHeight: 20, alignItems: "center" },
  tableRow: { flexDirection: "row", minHeight: 18, alignItems: "center", borderTopWidth: 1, borderTopColor: "#e2e8f0" },
  td: { fontSize: 8.5, color: "#0f172a", paddingHorizontal: 4, paddingVertical: 3 },
  photoGrid: { flexDirection: "row", flexWrap: "wrap", gap: 6 },
  photoCell: { width: "23.5%", marginBottom: 4 },
  photo: { width: "100%", height: 90, objectFit: "cover", borderRadius: 4 },
  caption: { fontSize: 7, color: "#64748b", marginTop: 2 },
  signatureBox: { marginTop: 12, borderWidth: 1, borderColor: "#cbd5e1", borderRadius: 8, padding: 10, flexDirection: "row", gap: 12, alignItems: "center" },
  signatureImage: { width: 180, height: 80, objectFit: "contain" },
  footer: { position: "absolute", bottom: 20, left: 40, right: 40, flexDirection: "row", justifyContent: "space-between", fontSize: 7, color: "#64748b" },
});

export function VehicleReceptionPdfTemplate({ data }: { data: ReceptionPdfData }) {
  return (
    <Document title={`${data.title} ${data.order.value}`}>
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
              <Text key={index} style={styles.small}>
                {row}
              </Text>
            ))}
          </View>
          <View style={styles.identityCard}>
            <Text style={styles.identityTitle}>{data.title}</Text>
            <Text style={styles.label}>{data.order.label}</Text>
            <Text style={styles.value}>{data.order.value}</Text>
          </View>
        </View>

        <View style={styles.row}>
          <View style={styles.box}>
            <Text style={styles.label}>{data.client.label}</Text>
            <Text style={styles.value}>{data.client.name}</Text>
            {data.client.rows.map((row, index) => (
              <Text key={index} style={styles.small}>
                {row}
              </Text>
            ))}
          </View>
          <View style={styles.box}>
            <Text style={styles.label}>{data.vehicle.label}</Text>
            {data.vehicle.rows.map((row, index) => (
              <Text key={index} style={styles.value}>
                {`${row.label} : ${row.value}`}
              </Text>
            ))}
          </View>
        </View>

        <View style={styles.facts}>
          {data.facts.map((fact, index) => (
            <View key={index} style={styles.fact}>
              <Text style={styles.label}>{fact.label}</Text>
              <Text style={styles.value}>{fact.value}</Text>
            </View>
          ))}
        </View>

        {data.sections.map((section, index) => (
          <View key={index} wrap={false}>
            <Text style={styles.sectionTitle}>{section.title}</Text>
            <Text style={styles.paragraph}>{section.text}</Text>
          </View>
        ))}

        {data.checklist ? (
          <View wrap={false}>
            <Text style={styles.sectionTitle}>{data.checklist.title}</Text>
            <View style={styles.checklist}>
              {data.checklist.items.map((item, index) => (
                <Text key={index} style={styles.checkItem}>
                  {`${item.checked ? "[x]" : "[ ]"} ${item.label}`}
                </Text>
              ))}
            </View>
          </View>
        ) : null}

        <Text style={styles.sectionTitle}>{data.damages.title}</Text>
        {data.damages.rows.length === 0 ? (
          <Text style={styles.paragraph}>{data.damages.empty}</Text>
        ) : (
          <View style={styles.table}>
            {data.damages.rows.map((damage, index) => (
              <View key={index} style={index === 0 ? [styles.tableRow, { borderTopWidth: 0 }] : styles.tableRow} wrap={false}>
                <Text style={[styles.td, { width: "22%" }]}>{damage.zone}</Text>
                <Text style={[styles.td, { width: "18%" }]}>{damage.kind}</Text>
                <Text style={[styles.td, { flexGrow: 1, flexBasis: 0 }]}>{damage.description}</Text>
              </View>
            ))}
          </View>
        )}

        {data.photos.items.length > 0 || data.photos.more ? (
          <View>
            <Text style={styles.sectionTitle}>{data.photos.title}</Text>
            <View style={styles.photoGrid}>
              {data.photos.items.map((photo, index) => (
                <View key={index} style={styles.photoCell} wrap={false}>
                  {/* eslint-disable-next-line jsx-a11y/alt-text -- react-pdf Image has no alt attribute */}
                  <Image style={styles.photo} src={photo.dataUrl} />
                  <Text style={styles.caption}>{photo.caption}</Text>
                </View>
              ))}
            </View>
            {data.photos.more ? <Text style={styles.paragraph}>{data.photos.more}</Text> : null}
          </View>
        ) : null}

        <View style={styles.signatureBox} wrap={false}>
          {/* eslint-disable-next-line jsx-a11y/alt-text -- react-pdf Image has no alt attribute */}
          <Image style={styles.signatureImage} src={data.signature.imageDataUrl} />
          <View style={{ flex: 1 }}>
            <Text style={styles.label}>{data.signature.title}</Text>
            <Text style={styles.value}>{data.signature.signedBy}</Text>
            <Text style={styles.paragraph}>{data.signature.signedAt}</Text>
            <Text style={styles.caption}>{data.signature.statement}</Text>
          </View>
        </View>

        <View style={styles.footer} fixed>
          <Text style={{ maxWidth: "80%" }}>{data.footer}</Text>
          <Text render={({ pageNumber, totalPages }) => data.pageLabel(pageNumber, totalPages)} />
        </View>
      </Page>
    </Document>
  );
}
