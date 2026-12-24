/**
 * Client spec 21 Dec 2026 §3.5: « Fiche chantier » for the site lead — address and access notes, people on site with
 * their phones, dates, the quote lines with their quantities (NO prices) and the equipment / materials to take.
 * Texts arrive translated (lib/site-sheets/data.ts).
 */
import { Document, Image, Page, StyleSheet, Text, View } from "@react-pdf/renderer";

import { PdfLogo } from "@/lib/pdf/PdfLogo";

export type SiteSheetPdfData = {
  title: string;
  company: { name: string; rows: string[]; logoUrl: string | null };
  project: { name: string; rows: string[] };
  facts: Array<{ label: string; value: string }>;
  contacts: { title: string; rows: Array<{ role: string; name: string; phone: string }> };
  lines: { title: string; headers: { number: string; description: string; unit: string; quantity: string }; rows: Array<{ number: string; description: string; instructions: string | null; unit: string; quantity: string; section: boolean }>; empty: string };
  equipment: { title: string; rows: string[]; empty: string };
  extraWorks: { title: string; rows: Array<{ title: string; description: string | null; photos: string[] }> } | null;
  footer: string;
};

const styles = StyleSheet.create({
  page: { fontFamily: "Helvetica", fontSize: 9.5, color: "#0f172a", paddingTop: 32, paddingBottom: 48, paddingHorizontal: 36 },
  header: { flexDirection: "row", justifyContent: "space-between", marginBottom: 12 },
  companyName: { fontSize: 11, fontWeight: 700, color: "#0b1f5d", marginTop: 4 },
  small: { fontSize: 8.5, color: "#475569" },
  title: { fontSize: 16, fontWeight: 700, color: "#0b1f5d", marginBottom: 2 },
  projectName: { fontSize: 11, fontWeight: 700, marginBottom: 6 },
  facts: { flexDirection: "row", flexWrap: "wrap", borderWidth: 1, borderColor: "#e2e8f0", borderRadius: 6, paddingVertical: 4, marginBottom: 10 },
  fact: { width: "50%", paddingHorizontal: 8, paddingVertical: 3 },
  label: { fontSize: 7.5, color: "#64748b", textTransform: "uppercase", letterSpacing: 0.8, marginBottom: 1 },
  sectionTitle: { fontSize: 9.5, fontWeight: 700, letterSpacing: 0.6, textTransform: "uppercase", color: "#334155", marginTop: 8, marginBottom: 4 },
  row: { flexDirection: "row", borderBottomWidth: 1, borderBottomColor: "#e2e8f0", paddingVertical: 3 },
  head: { flexDirection: "row", borderBottomWidth: 1, borderBottomColor: "#94a3b8", paddingVertical: 3 },
  th: { fontSize: 8, fontWeight: 700, color: "#334155" },
  colNumber: { width: 52 },
  colDescription: { flex: 1, paddingRight: 6 },
  colUnit: { width: 44, textAlign: "center" },
  colQuantity: { width: 64, textAlign: "right" },
  section: { fontWeight: 700, backgroundColor: "#f1f5f9" },
  contact: { flexDirection: "row", paddingVertical: 2 },
  contactRole: { width: 110, color: "#475569" },
  contactName: { flex: 1 },
  contactPhone: { width: 120, textAlign: "right" },
  bullet: { marginBottom: 2 },
  instructions: { fontSize: 8.5, color: "#475569", marginTop: 1 },
  extraWork: { marginBottom: 6 },
  extraTitle: { fontWeight: 700, marginBottom: 1 },
  photos: { flexDirection: "row", flexWrap: "wrap", marginTop: 4 },
  photo: { width: 250, height: 187, objectFit: "contain", marginRight: 8, marginBottom: 6 },
  footer: { position: "absolute", bottom: 20, left: 36, right: 36, fontSize: 7, color: "#64748b", textAlign: "center" },
});

export function SiteSheetPdf({ data }: { data: SiteSheetPdfData }) {
  return (
    <Document title={data.title}>
      <Page size="A4" style={styles.page}>
        <View style={styles.header}>
          <View style={{ width: "55%" }}>
            {data.company.logoUrl ? (
              <View style={{ marginBottom: 4 }}>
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
        </View>
        <Text style={styles.title}>{data.title}</Text>
        <Text style={styles.projectName}>{data.project.name}</Text>
        <View style={styles.facts}>
          {data.facts.map((fact, index) => (
            <View key={index} style={styles.fact}>
              <Text style={styles.label}>{fact.label}</Text>
              <Text>{fact.value}</Text>
            </View>
          ))}
        </View>

        <View wrap={false}>
          <Text style={styles.sectionTitle}>{data.contacts.title}</Text>
          {data.contacts.rows.map((contact, index) => (
            <View key={index} style={styles.contact}>
              <Text style={styles.contactRole}>{contact.role}</Text>
              <Text style={styles.contactName}>{contact.name}</Text>
              <Text style={styles.contactPhone}>{contact.phone}</Text>
            </View>
          ))}
        </View>

        <Text style={styles.sectionTitle}>{data.equipment.title}</Text>
        {data.equipment.rows.length ? (
          data.equipment.rows.map((row, index) => (
            <Text key={index} style={styles.bullet}>
              • {row}
            </Text>
          ))
        ) : (
          <Text style={styles.small}>{data.equipment.empty}</Text>
        )}

        <Text style={styles.sectionTitle}>{data.lines.title}</Text>
        {data.lines.rows.length ? (
          <View>
            <View style={styles.head} fixed>
              <Text style={[styles.th, styles.colNumber]}>{data.lines.headers.number}</Text>
              <Text style={[styles.th, styles.colDescription]}>{data.lines.headers.description}</Text>
              <Text style={[styles.th, styles.colUnit]}>{data.lines.headers.unit}</Text>
              <Text style={[styles.th, styles.colQuantity]}>{data.lines.headers.quantity}</Text>
            </View>
            {data.lines.rows.map((row, index) => (
              <View key={index} style={[styles.row, row.section ? styles.section : {}]} wrap={false}>
                <Text style={styles.colNumber}>{row.number}</Text>
                <View style={styles.colDescription}>
                  <Text>{row.description}</Text>
                  {row.instructions ? <Text style={styles.instructions}>{row.instructions}</Text> : null}
                </View>
                <Text style={styles.colUnit}>{row.unit}</Text>
                <Text style={styles.colQuantity}>{row.quantity}</Text>
              </View>
            ))}
          </View>
        ) : (
          <Text style={styles.small}>{data.lines.empty}</Text>
        )}

        {data.extraWorks ? (
          <View>
            <Text style={styles.sectionTitle} minPresenceAhead={40}>
              {data.extraWorks.title}
            </Text>
            {data.extraWorks.rows.map((work, index) => (
              <View key={index} style={styles.extraWork}>
                <Text style={styles.extraTitle}>{work.title}</Text>
                {work.description ? <Text>{work.description}</Text> : null}
                {work.photos.length ? (
                  <View style={styles.photos}>
                    {work.photos.map((photo, position) => (
                      // eslint-disable-next-line jsx-a11y/alt-text -- react-pdf Image
                      <Image key={position} src={photo} style={styles.photo} />
                    ))}
                  </View>
                ) : null}
              </View>
            ))}
          </View>
        ) : null}
        <Text style={styles.footer} fixed render={({ pageNumber, totalPages }) => `${data.footer} · ${pageNumber}/${totalPages}`} />
      </Page>
    </Document>
  );
}
