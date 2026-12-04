/**
 * M10/B5 (M10-D7): the demo tender tests/fixtures/tenders/demo-dpgf-etancheite.pdf + its .expected.json.
 * Run: npx tsx tests/fixtures/tenders/build-demo-dpgf.ts
 *
 * The rows are a TRANSCRIPTION of a real public DPGF (source, buyer, date and licence in SOURCES.md): "Renforcement
 * de l'isolation des deux toitures terrasses", Préfecture de l'Ardèche, Bâtiment C, 3 bd de Vernon, Privas
 * (État, published on ardeche.gouv.fr under Licence Ouverte / Etalab 2.0). Wording, order, units and quantities are
 * the original ones; the only change is the reference format: the original prints the section reference ("3") and
 * the item index ("2") in two places, rendered here as "3.2"; the bullets of a multi-line designation are joined; the
 * two part headings "I- Toiture basse" / "II- Toiture haute" are printed without their roman numeral (the M04
 * numbering reads a single letter "I" as a section number; the numerals stay in the "Sous total I-…" labels).
 * The PDF is re-typeset in the native-text layout of dqe-etancheite.pdf (one table, repeated header) so the
 * deterministic M04 extraction reads it without the AI step (the original's free layout needs the AI step).
 * The .expected.json is generated from the SAME data, never from the extraction under test.
 */
import { promises as fs } from "fs";
import path from "path";

import { Document, Page, renderToBuffer, StyleSheet, Text, View, type DocumentProps } from "@react-pdf/renderer";
import React from "react";

import type { ExpectedRow } from "@/tests/fixtures/tenders/build-fixtures";

const DIR = path.join(process.cwd(), "tests", "fixtures", "tenders");
export const DEMO_DPGF_FILE = "demo-dpgf-etancheite.pdf";
export const DEMO_DPGF_TITLE = "DPGF - Renforcement de l’isolation des deux toitures terrasses - Préfecture de l’Ardèche, Bâtiment C, Privas";

type Row =
  | { kind: "part"; text: string }
  | { kind: "section"; number: string; description: string }
  | { kind: "item"; number: string; description: string; unit: string; quantity: string }
  | { kind: "subtotal"; description: string };

const INSTALLATION =
  "Mise en place de tous les ouvrages de sécurité nécessaires à la réalisation des travaux selon les normes en vigueur (filets, ceintures, échafaudages et garde-corps, etc.) -Mise en place des moyens de levage nécessaires à l’approvisionnement des matériaux, nettoyage et repliement du matériel en fin de chantier. -Approvisionnement des matériaux.";
const ETANCHEITE =
  "Fourniture et pose d’un complexe d’étanchéité bicouche bitume élastomère SBS posé sur écran d’indépendance et sous protection gravillons : -Ecran d’indépendance posé libre, -1ère couche chape bitume élastomère et armature voile de verre 50g/m² posée libre et joints soudés. -2ème couche chape de bitume èlastomère à armature polyester verre 180g/m² soudée en plein sur la première couche.";
const RELEVES =
  "Habillage des relevés par une chape de bitume élastomère à armature tissu de verre auto-protégée par une feuille d’aluminium gaufré de 8/100. Double renfort de gorge par une bande de bitume èlastomère à armature polyester 180g/m² avec solins en tête.";

/** One roof (I = toiture basse, II = toiture haute): 4 sections, 11 items, the original quantities. */
function roof(first: number, surface: string, upstands: string, annexQty: string, rainwaterDiam: string): Row[] {
  const [s1, s2, s3, s4] = [first, first + 1, first + 2, first + 3].map(String);
  return [
    { kind: "section", number: s1, description: "INSTALLATION DE CHANTIER" },
    { kind: "item", number: `${s1}.1`, description: INSTALLATION, unit: "ens", quantity: "1" },
    { kind: "subtotal", description: `Total ${s1}` },
    { kind: "section", number: s2, description: "TRAVAUX PREPARATOIRES" },
    { kind: "item", number: `${s2}.1`, description: "Déplacement des graviers et remplacement si nécessaire.", unit: "m²", quantity: surface },
    { kind: "item", number: `${s2}.2`, description: "Dépose et repose des éléments destinés à être remplacés ou rehaussés.", unit: "ens", quantity: "1" },
    {
      kind: "item",
      number: `${s2}.3`,
      description: "Nettoyage étanchéité existante et reprise partielle des parties défectueuses pour remise en état de l’étanchéité de la surface courante.",
      unit: "m²",
      quantity: surface,
    },
    { kind: "item", number: `${s2}.4`, description: "Décapage des relevés en protection aluminium.", unit: "ml", quantity: upstands },
    { kind: "subtotal", description: `Total ${s2}` },
    { kind: "section", number: s3, description: "TRAVAUX D’ISOLATION" },
    { kind: "item", number: `${s3}.1`, description: "Fourniture et pose d’un pare-vapeur.", unit: "m²", quantity: surface },
    { kind: "item", number: `${s3}.2`, description: "Fourniture et pose d’une isolation thermique par panneaux de mousse polyuréthane d’épaisseur 100mm (R= 4,30w/m²/°C)", unit: "m²", quantity: surface },
    { kind: "item", number: `${s3}.3`, description: ETANCHEITE, unit: "m²", quantity: surface },
    { kind: "item", number: `${s3}.4`, description: RELEVES, unit: "ml", quantity: upstands },
    { kind: "subtotal", description: `Total ${s3}` },
    { kind: "section", number: s4, description: "TRAVAUX ANNEXES" },
    { kind: "item", number: `${s4}.1`, description: "Adaptation ou remplacement trop plein diam 63", unit: "U", quantity: annexQty },
    { kind: "item", number: `${s4}.2`, description: `Adaptation ou remplacement naissance eaux pluviales en plomb avec platine et pare gravier diam ${rainwaterDiam}`, unit: "U", quantity: annexQty },
    { kind: "subtotal", description: `Total ${s4}` },
  ];
}

export const DEMO_DPGF_ROWS: Row[] = [
  { kind: "part", text: "Toiture basse" },
  ...roof(1, "49", "29", "1", "100"),
  { kind: "subtotal", description: "Sous total I-Toiture basse" },
  { kind: "part", text: "Toiture haute" },
  ...roof(5, "365", "88", "2", "125"),
  { kind: "subtotal", description: "Sous total II-Toiture haute" },
];

const styles = StyleSheet.create({
  page: { paddingTop: 28, paddingHorizontal: 36, paddingBottom: 24, fontSize: 7.5, fontFamily: "Helvetica" },
  pageHeader: { fontSize: 8, marginBottom: 6, textAlign: "center" },
  row: { flexDirection: "row", height: 10.5, alignItems: "center" },
  number: { width: 50 },
  description: { width: 330 },
  unit: { width: 50 },
  quantity: { width: 70, textAlign: "right" },
  part: { width: 500 },
});

/** Greedy word wrap at `width` characters (one physical PDF line per chunk). */
function wrap(text: string, width = 74): string[] {
  const lines: string[] = [];
  let current = "";
  for (const word of text.split(/\s+/)) {
    if (current && `${current} ${word}`.length > width) {
      lines.push(current);
      current = word;
    } else {
      current = current ? `${current} ${word}` : word;
    }
  }
  if (current) lines.push(current);
  return lines;
}

function cells(values: [string, string, string, string], key: string, bold = false) {
  const font = bold ? { fontFamily: "Helvetica-Bold" } : {};
  return React.createElement(
    View,
    { key, style: styles.row },
    React.createElement(Text, { style: [styles.number, font] }, values[0]),
    React.createElement(Text, { style: [styles.description, font] }, values[1]),
    React.createElement(Text, { style: styles.unit }, values[2]),
    React.createElement(Text, { style: styles.quantity }, values[3])
  );
}

/** Physical lines of one row: a wrapped item prints its unit and quantity on its LAST line (M04 B3 rule). */
function physical(row: Row, index: number) {
  if (row.kind === "part") {
    return [React.createElement(View, { key: `p${index}`, style: styles.row }, React.createElement(Text, { style: [styles.part, { fontFamily: "Helvetica-Bold" }] }, row.text))];
  }
  if (row.kind === "section") return [cells([row.number, row.description, "", ""], `r${index}`, true)];
  if (row.kind === "subtotal") return [cells(["", row.description, "", ""], `r${index}`)];
  const lines = wrap(row.description);
  return lines.map((line, lineIndex) => {
    const last = lineIndex === lines.length - 1;
    return cells([lineIndex === 0 ? row.number : "", line, last ? row.unit : "", last ? row.quantity : ""], `r${index}-${lineIndex}`);
  });
}

export function demoDpgfExpected(): ExpectedRow[] {
  const title: ExpectedRow = { kind: "note", number: null, description: DEMO_DPGF_TITLE, unit: null, quantity: null };
  return [title, ...DEMO_DPGF_ROWS.map((row): ExpectedRow => {
    if (row.kind === "part") return { kind: "note", number: null, description: row.text, unit: null, quantity: null };
    if (row.kind === "section") return { kind: "section", number: row.number, description: row.description, unit: null, quantity: null };
    if (row.kind === "subtotal") return { kind: "subtotal", number: null, description: row.description, unit: null, quantity: null };
    return { kind: "item", number: row.number, description: row.description, unit: row.unit, quantity: Number(row.quantity.replace(",", ".")) };
  })];
}

export async function buildDemoDpgfPdf(): Promise<Buffer> {
  // ONE page: the two roofs repeat the same designations, and lines repeated on every page are removed by the M04
  // extraction as page headers/footers.
  const pages = [DEMO_DPGF_ROWS.flatMap((row, index) => physical(row, index))];
  const document = React.createElement(
    Document,
    { title: DEMO_DPGF_TITLE, creationDate: new Date("2026-12-05T00:00:00Z") },
    ...pages.map((rows, pageIndex) =>
      React.createElement(
        Page,
        { key: `page${pageIndex}`, size: "A4", style: styles.page },
        React.createElement(Text, { style: styles.pageHeader }, DEMO_DPGF_TITLE),
        cells(["RÉF.", "DESIGNATION", "Unité", "Quantité"], "header", true),
        ...rows
      )
    )
  );
  return renderToBuffer(document as unknown as React.ReactElement<DocumentProps>);
}

export async function buildDemoDpgf() {
  await fs.writeFile(path.join(DIR, DEMO_DPGF_FILE), await buildDemoDpgfPdf());
  const expected = demoDpgfExpected();
  await fs.writeFile(path.join(DIR, `${DEMO_DPGF_FILE}.expected.json`), `${JSON.stringify({ rows: expected }, null, 2)}\n`);
  console.log(`[fixtures] ${DEMO_DPGF_FILE} (${expected.length} rows)`);
}

if (process.argv[1] && /build-demo-dpgf\.ts$/.test(process.argv[1])) {
  buildDemoDpgf().catch((error) => {
    console.error(error);
    process.exit(1);
  });
}
