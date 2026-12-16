/**
 * Site journal: daily site report PDF (one page flow per report; a date range = several reports, each starting on a
 * new page). Same header / company block as the completion report and the vehicle reception report. Every text
 * arrives translated and formatted (lib/pdf/render-daily-report.ts): this file only lays it out. Images are data URLs
 * (the company logo stays a URL).
 */
import {
  Document,
  Image,
  Page,
  StyleSheet,
  Text,
  View,
} from "@react-pdf/renderer";
import { PdfLogo } from "@/lib/pdf/PdfLogo";

export type DailyReportPdfReport = {
  dateLabel: string;
  statusLabel: string;
  validated: boolean;
  facts: Array<{ label: string; value: string }>;
  staff: { title: string; rows: string[]; empty: string };
  sections: Array<{ title: string; text: string; highlight?: boolean }>;
  photos: {
    title: string;
    items: Array<{ dataUrl: string; caption: string }>;
    more: string | null;
  };
  signature: string;
};

export type DailyReportPdfData = {
  title: string;
  company: { name: string; rows: string[]; logoUrl: string | null };
  project: { label: string; value: string };
  site: { label: string; value: string } | null;
  period: { label: string; value: string } | null;
  reports: DailyReportPdfReport[];
  footer: string;
  pageLabel: (page: number, total: number) => string;
};

const styles = StyleSheet.create({
  page: {
    fontFamily: "Helvetica",
    fontSize: 10,
    color: "#0f172a",
    paddingTop: 32,
    paddingBottom: 56,
    paddingHorizontal: 40,
    backgroundColor: "#ffffff",
  },
  topHeader: {
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "flex-start",
    gap: 16,
    marginBottom: 12,
  },
  companyName: {
    fontSize: 12,
    fontWeight: 700,
    color: "#0b1f5d",
    marginTop: 4,
  },
  small: { fontSize: 8, color: "#475569" },
  identityCard: {
    width: "48%",
    borderWidth: 1,
    borderColor: "#e2e8f0",
    borderRadius: 8,
    paddingHorizontal: 14,
    paddingVertical: 11,
    backgroundColor: "#f8fafc",
  },
  identityTitle: {
    fontSize: 14,
    fontWeight: 700,
    color: "#0b1f5d",
    marginBottom: 4,
  },
  label: {
    fontSize: 8,
    color: "#64748b",
    textTransform: "uppercase",
    letterSpacing: 0.8,
  },
  value: { fontSize: 10, color: "#0f172a", marginBottom: 3 },
  dayHeader: {
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "center",
    borderBottomWidth: 1,
    borderBottomColor: "#cbd5e1",
    paddingBottom: 4,
    marginBottom: 8,
    marginTop: 4,
  },
  dayTitle: { fontSize: 13, fontWeight: 700, color: "#0b1f5d" },
  status: {
    fontSize: 8,
    paddingHorizontal: 6,
    paddingVertical: 2,
    borderRadius: 4,
  },
  facts: {
    flexDirection: "row",
    flexWrap: "wrap",
    borderWidth: 1,
    borderColor: "#e2e8f0",
    borderRadius: 8,
    paddingVertical: 6,
  },
  fact: { width: "33.3%", paddingHorizontal: 10, paddingVertical: 4 },
  sectionTitle: {
    fontSize: 9,
    fontWeight: 700,
    letterSpacing: 0.6,
    textTransform: "uppercase",
    color: "#334155",
    marginBottom: 4,
    marginTop: 10,
  },
  paragraph: { fontSize: 9, color: "#334155", lineHeight: 1.4 },
  highlight: { borderLeftWidth: 3, borderLeftColor: "#d97706", paddingLeft: 6 },
  photoGrid: { flexDirection: "row", flexWrap: "wrap", gap: 6 },
  photoCell: { width: "23.5%", marginBottom: 4 },
  photo: { width: "100%", height: 90, objectFit: "cover", borderRadius: 4 },
  caption: { fontSize: 7, color: "#64748b", marginTop: 2 },
  signature: { marginTop: 12, fontSize: 8, color: "#475569" },
  footer: {
    position: "absolute",
    bottom: 20,
    left: 40,
    right: 40,
    flexDirection: "row",
    justifyContent: "space-between",
    fontSize: 7,
    color: "#64748b",
  },
});

function Header({ data }: { data: DailyReportPdfData }) {
  return (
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
        <Text style={styles.label}>{data.project.label}</Text>
        <Text style={styles.value}>{data.project.value}</Text>
        {data.site ? (
          <>
            <Text style={styles.label}>{data.site.label}</Text>
            <Text style={styles.value}>{data.site.value}</Text>
          </>
        ) : null}
        {data.period ? (
          <>
            <Text style={styles.label}>{data.period.label}</Text>
            <Text style={styles.value}>{data.period.value}</Text>
          </>
        ) : null}
      </View>
    </View>
  );
}

function ReportBlock({ report }: { report: DailyReportPdfReport }) {
  return (
    <View>
      <View style={styles.dayHeader} wrap={false}>
        <Text style={styles.dayTitle}>{report.dateLabel}</Text>
        <Text
          style={[
            styles.status,
            report.validated
              ? { backgroundColor: "#dcfce7", color: "#166534" }
              : { backgroundColor: "#f1f5f9", color: "#475569" },
          ]}
        >
          {report.statusLabel}
        </Text>
      </View>

      <View style={styles.facts} wrap={false}>
        {report.facts.map((fact, index) => (
          <View key={index} style={styles.fact}>
            <Text style={styles.label}>{fact.label}</Text>
            <Text style={styles.value}>{fact.value}</Text>
          </View>
        ))}
      </View>

      <View wrap={false}>
        <Text style={styles.sectionTitle}>{report.staff.title}</Text>
        {report.staff.rows.length === 0 ? (
          <Text style={styles.paragraph}>{report.staff.empty}</Text>
        ) : (
          report.staff.rows.map((row, index) => (
            <Text key={index} style={styles.paragraph}>
              {row}
            </Text>
          ))
        )}
      </View>

      {report.sections.map((section, index) => (
        <View
          key={index}
          style={section.highlight ? styles.highlight : undefined}
        >
          <Text style={styles.sectionTitle}>{section.title}</Text>
          <Text style={styles.paragraph}>{section.text}</Text>
        </View>
      ))}

      {report.photos.items.length > 0 || report.photos.more ? (
        <View>
          <Text style={styles.sectionTitle}>{report.photos.title}</Text>
          <View style={styles.photoGrid}>
            {report.photos.items.map((photo, index) => (
              <View key={index} style={styles.photoCell} wrap={false}>
                {/* eslint-disable-next-line jsx-a11y/alt-text -- react-pdf Image has no alt attribute */}
                <Image style={styles.photo} src={photo.dataUrl} />
                <Text style={styles.caption}>{photo.caption}</Text>
              </View>
            ))}
          </View>
          {report.photos.more ? (
            <Text style={styles.paragraph}>{report.photos.more}</Text>
          ) : null}
        </View>
      ) : null}

      <Text style={styles.signature}>{report.signature}</Text>
    </View>
  );
}

export function DailyReportPdfTemplate({ data }: { data: DailyReportPdfData }) {
  return (
    <Document title={`${data.title} ${data.project.value}`}>
      {data.reports.map((report, index) => (
        <Page key={index} size="A4" style={styles.page}>
          <Header data={data} />
          <ReportBlock report={report} />
          <View style={styles.footer} fixed>
            <Text style={{ maxWidth: "80%" }}>{data.footer}</Text>
            <Text
              render={({ pageNumber, totalPages }) =>
                data.pageLabel(pageNumber, totalPages)
              }
            />
          </View>
        </Page>
      ))}
    </Document>
  );
}
