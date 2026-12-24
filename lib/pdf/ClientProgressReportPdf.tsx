/**
 * Client spec 21 Dec 2026 §3.3: « Compte rendu d'avancement » for the client — overall progress, progress per main
 * section (bars), photos of the period, extra works / amendments in progress, days stopped by the weather,
 * reservations, the end date estimate. No prices. Texts arrive translated (lib/client-reports/pdf.ts).
 */
import { Document, Image, Page, StyleSheet, Text, View } from "@react-pdf/renderer";

import { PdfLogo } from "@/lib/pdf/PdfLogo";

export type ClientReportPdfData = {
  title: string;
  company: { name: string; rows: string[]; logoUrl: string | null };
  project: { label: string; name: string; rows: string[] };
  facts: Array<{ label: string; value: string }>;
  message: string | null;
  progress: { title: string; overallLabel: string; overall: number; overallText: string; sections: Array<{ label: string; percent: number; text: string }> };
  blocks: Array<{ title: string; lines: string[] }>;
  forecast: { title: string; lines: string[]; note: string };
  photos: { title: string; items: Array<{ dataUrl: string; caption: string }>; more: string | null } | null;
  footer: string;
};

const styles = StyleSheet.create({
  page: { fontFamily: "Helvetica", fontSize: 10, color: "#0f172a", paddingTop: 36, paddingBottom: 52, paddingHorizontal: 42, backgroundColor: "#ffffff" },
  header: { flexDirection: "row", justifyContent: "space-between", alignItems: "flex-start", marginBottom: 14 },
  companyName: { fontSize: 12, fontWeight: 700, color: "#0b1f5d", marginTop: 4 },
  small: { fontSize: 8.5, color: "#475569" },
  label: { fontSize: 8, color: "#64748b", textTransform: "uppercase", letterSpacing: 0.8, marginBottom: 2 },
  projectName: { fontSize: 10.5, fontWeight: 700, marginBottom: 2 },
  title: { fontSize: 16, fontWeight: 700, color: "#0b1f5d", marginBottom: 8 },
  facts: { flexDirection: "row", flexWrap: "wrap", borderWidth: 1, borderColor: "#e2e8f0", borderRadius: 6, paddingVertical: 4, marginBottom: 12 },
  fact: { width: "33.33%", paddingHorizontal: 10, paddingVertical: 3 },
  factValue: { fontSize: 9.5 },
  paragraph: { fontSize: 10, lineHeight: 1.45, marginBottom: 10 },
  sectionTitle: { fontSize: 9.5, fontWeight: 700, letterSpacing: 0.6, textTransform: "uppercase", color: "#334155", marginBottom: 6, marginTop: 8 },
  overall: { flexDirection: "row", alignItems: "center", marginBottom: 8 },
  overallValue: { fontSize: 20, fontWeight: 700, color: "#0b1f5d", width: 80 },
  barTrack: { flex: 1, height: 8, backgroundColor: "#e2e8f0", borderRadius: 4 },
  bar: { height: 8, backgroundColor: "#2563eb", borderRadius: 4 },
  sectionRow: { flexDirection: "row", alignItems: "center", marginBottom: 4 },
  sectionLabel: { width: "46%", fontSize: 9.5, paddingRight: 8 },
  sectionText: { width: 44, fontSize: 9.5, textAlign: "right", marginLeft: 8 },
  line: { fontSize: 9.5, lineHeight: 1.4, marginBottom: 2 },
  note: { fontSize: 8, color: "#64748b", marginTop: 2 },
  photos: { flexDirection: "row", flexWrap: "wrap", marginHorizontal: -4 },
  photo: { width: "33.33%", padding: 4 },
  photoImage: { width: "100%", height: 120, objectFit: "cover", borderRadius: 3 },
  caption: { fontSize: 7.5, color: "#475569", marginTop: 2 },
  footer: { position: "absolute", bottom: 20, left: 42, right: 42, fontSize: 7, color: "#64748b", textAlign: "center" },
});

const width = (percent: number) => `${Math.max(0, Math.min(100, percent))}%`;

export function ClientProgressReportPdf({ data }: { data: ClientReportPdfData }) {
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
          <View style={{ width: "45%", marginTop: 24 }}>
            <Text style={styles.label}>{data.project.label}</Text>
            <Text style={styles.projectName}>{data.project.name}</Text>
            {data.project.rows.map((row, index) => (
              <Text key={index} style={styles.small}>
                {row}
              </Text>
            ))}
          </View>
        </View>

        <Text style={styles.title}>{data.title}</Text>
        <View style={styles.facts}>
          {data.facts.map((fact, index) => (
            <View key={index} style={styles.fact}>
              <Text style={styles.label}>{fact.label}</Text>
              <Text style={styles.factValue}>{fact.value}</Text>
            </View>
          ))}
        </View>
        {data.message ? <Text style={styles.paragraph}>{data.message}</Text> : null}

        <View>
          <Text style={styles.sectionTitle} minPresenceAhead={60}>
            {data.progress.title}
          </Text>
          <View style={styles.overall} wrap={false}>
            <Text style={styles.overallValue}>{data.progress.overallText}</Text>
            <View style={styles.barTrack}>
              <View style={[styles.bar, { width: width(data.progress.overall) }]} />
            </View>
          </View>
          {data.progress.sections.map((section, index) => (
            <View key={index} style={styles.sectionRow} wrap={false}>
              <Text style={styles.sectionLabel}>{section.label}</Text>
              <View style={styles.barTrack}>
                <View style={[styles.bar, { width: width(section.percent) }]} />
              </View>
              <Text style={styles.sectionText}>{section.text}</Text>
            </View>
          ))}
        </View>

        {data.blocks.map((block, index) => (
          <View key={index} wrap={false}>
            <Text style={styles.sectionTitle}>{block.title}</Text>
            {block.lines.map((line, lineIndex) => (
              <Text key={lineIndex} style={styles.line}>
                {line}
              </Text>
            ))}
          </View>
        ))}

        <View wrap={false}>
          <Text style={styles.sectionTitle}>{data.forecast.title}</Text>
          {data.forecast.lines.map((line, index) => (
            <Text key={index} style={styles.line}>
              {line}
            </Text>
          ))}
          <Text style={styles.note}>{data.forecast.note}</Text>
        </View>

        {data.photos && data.photos.items.length ? (
          <View>
            <Text style={styles.sectionTitle}>{data.photos.title}</Text>
            <View style={styles.photos}>
              {data.photos.items.map((photo, index) => (
                <View key={index} style={styles.photo} wrap={false}>
                  {/* eslint-disable-next-line jsx-a11y/alt-text -- react-pdf Image */}
                  <Image src={photo.dataUrl} style={styles.photoImage} />
                  {photo.caption ? <Text style={styles.caption}>{photo.caption}</Text> : null}
                </View>
              ))}
            </View>
            {data.photos.more ? <Text style={styles.note}>{data.photos.more}</Text> : null}
          </View>
        ) : null}

        <Text style={styles.footer} fixed render={({ pageNumber, totalPages }) => `${data.footer} · ${pageNumber}/${totalPages}`} />
      </Page>
    </Document>
  );
}
