/**
 * Client test report 16 Dec 2026 (B3, B4): a "complex" tender shaped like the tester's
 * "AO-test-complexe_toiture-facades" document, written twice from the same data: as Word (complex-tender.docx) and as
 * a native-text PDF (complex-tender.pdf). Invented data (no real company, person or address).
 *
 *   cover page   three title lines, a two-column "label | value" table (no colon), "Pièces constitutives" table,
 *                instructions paragraph;
 *   BOQ          one table N° · Désignation · Unité · Qté · Prix unitaire · Total HT; 4 lots; a sub-section 02.3 with
 *                its "Sous-total"; "TOTAL LOT xx HT" rows; footnotes "(1)…"; a PM line and an "Inclus" line;
 *                lot 04 = options and variants "non comprises dans le total", one of them a moins-value (negative);
 *   end          recap table (lots + total HT), a 3 % commercial discount, total after discount, VAT 17 %, TTC,
 *                payment conditions and the signature block.
 *
 * In the PDF a wrapped designation prints its unit / quantity / prices on its FIRST line (the tester's layout) and
 * the lot titles run across the columns.
 *
 * Client report 17 Dec 2026 B3/B4: mirrors the tester's document to the cent (total HT 229 004,08 €, remise 3 %
 * 6 870,12 €, net 222 133,96 €, TVA 17 % 37 762,77 €, TTC 259 896,73 €, options hors total 25 495,36 €), with a
 * « Règlement de consultation » in the list of documents, the owner represented by its syndic, an « Objet » row
 * followed by an « … et consignes » cell, a site address that wraps before « L-9999 », designations over several
 * lines (some starting with a capital) and a signature block whose date / signature lines sit under the Unité
 * column of the PDF.
 * Run: npx tsx tests/fixtures/tenders/build-complex-tender.ts
 */
import { promises as fs } from "fs";
import path from "path";

import { Document, Page, renderToBuffer, StyleSheet, Text, View, type DocumentProps } from "@react-pdf/renderer";
import JSZip from "jszip";
import React from "react";

export const COMPLEX_DOCX_FILE = "complex-tender.docx";
export const COMPLEX_PDF_FILE = "complex-tender.pdf";

export const COMPLEX_TITLE_LINES = ["RÉSIDENCE LES TILLEULS — COPROPRIÉTÉ", "APPEL D'OFFRES — MARCHÉ PRIVÉ DE TRAVAUX", "Réhabilitation de la toiture-terrasse et ravalement des façades"];

export const COMPLEX_SUBJECT = "Réhabilitation de la toiture-terrasse et ravalement des façades";
/** Client report 17 Dec 2026 B3: the cell printed next to the subject, never part of it. */
const SUBJECT_SIDE_CELL = "Instructions et consignes";

export const COMPLEX_COVER: Array<[string, string]> = [
  ["Référence", "AO-2026-ETN-014"],
  ["Objet", COMPLEX_SUBJECT],
  ["Maître d'ouvrage", "Copropriété Résidence Les Tilleuls, représentée par son syndic Gestion Immo Exemple S.à r.l."],
  ["Maître d'œuvre", "Atelier d'architecture Exemple — architecte mandataire"],
  ["Adresse du chantier", "12, rue des Exemples L-9999 Exempleville"],
  ["Lots", "01 Installation de chantier — 02 Étanchéité toiture-terrasse — 03 Façades — 04 Options et variantes"],
  ["Remise des offres", "au plus tard le 15/01/2027 à 12h00"],
  ["Début des travaux souhaité", "01/03/2027"],
  ["Délai d'exécution", "10 semaines calendaires"],
  ["Validité des offres", "90 jours à compter de la date limite de remise"],
];

const PIECES: Array<[string, string, string]> = [
  ["1", "CCTP — Cahier des clauses techniques particulières", "15/11/2026"],
  ["2", "Plans de toiture et de façades", "15/11/2026"],
  ["3", "Présent cadre de décomposition du prix", "01/12/2026"],
  ["4", "Règlement de consultation", "02/12/2026"],
];

const INSTRUCTIONS = "Les prix s'entendent hors TVA, en euros. Toute ligne non chiffrée sera considérée comme incluse dans les autres prix.";

export type ComplexRow =
  | { kind: "lot"; number: string; title: string }
  | { kind: "section"; number: string; title: string }
  | { kind: "item"; number: string; description: string; unit: string; quantity: string; price: string; total: string }
  | { kind: "subtotal"; description: string; total: string }
  | { kind: "footnote"; text: string };

export const COMPLEX_ROWS: ComplexRow[] = [
  { kind: "lot", number: "LOT 01", title: "INSTALLATION DE CHANTIER" },
  { kind: "item", number: "01.1", description: "Installation, clôture et signalisation de chantier", unit: "ens", quantity: "1", price: "4 850,00", total: "4 850,00" },
  { kind: "item", number: "01.2", description: "Échafaudage de façade, montage, location et démontage", unit: "m²", quantity: "1 240", price: "9,50", total: "11 780,00" },
  { kind: "item", number: "01.3", description: "Constat d'huissier avant travaux", unit: "ens", quantity: "PM", price: "", total: "PM" },
  { kind: "item", number: "01.4", description: "Nettoyage de fin de chantier", unit: "ens", quantity: "1", price: "Inclus", total: "Inclus" },
  { kind: "subtotal", description: "TOTAL LOT 01 HT", total: "16 630,00" },
  { kind: "lot", number: "LOT 02", title: "ÉTANCHÉITÉ TOITURE-TERRASSE" },
  // Client report 17 Dec 2026 B3/B4: LOT 02 has three sub-sections 02.1 / 02.2 / 02.3, like the tester's document.
  { kind: "section", number: "02.1", title: "Dépose" },
  { kind: "item", number: "02.1.1", description: "Dépose de l'étanchéité existante et évacuation en décharge agréée", unit: "m²", quantity: "865,4", price: "18,50", total: "16 009,90" },
  { kind: "subtotal", description: "Sous-total 02.1", total: "16 009,90" },
  { kind: "section", number: "02.2", title: "Isolation thermique" },
  { kind: "item", number: "02.2.1", description: "Isolant PIR ép. 140 mm (1)", unit: "m²", quantity: "865,4", price: "42,00", total: "36 346,80" },
  { kind: "subtotal", description: "Sous-total 02.2", total: "36 346,80" },
  { kind: "section", number: "02.3", title: "Étanchéité bicouche élastomère SBS" },
  { kind: "item", number: "02.3.1", description: "Pare-vapeur bitumineux soudé", unit: "m²", quantity: "865,4", price: "8,20", total: "7 096,28" },
  { kind: "item", number: "02.3.2", description: "Bicouche SBS, première couche soudée en plein et seconde couche autoprotégée", unit: "m²", quantity: "865,4", price: "46,00", total: "39 808,40" },
  { kind: "item", number: "02.3.3", description: "Crapaudine", unit: "U", quantity: "8", price: "22,50", total: "180,00" },
  { kind: "item", number: "02.3.4", description: "Ligne de vie conforme EN 795 type C, y compris note de calcul et contrôle", unit: "ens", quantity: "1", price: "6 450,00", total: "6 450,00" },
  { kind: "item", number: "02.3.5", description: "Essai d'étanchéité par mise en eau, 48 h", unit: "h", quantity: "16", price: "68,00", total: "1 088,00" },
  { kind: "item", number: "02.3.6", description: "Lestage en gravillons roulés 16/32 (2)", unit: "t", quantity: "43,3", price: "72,00", total: "3 117,60" },
  { kind: "subtotal", description: "Sous-total 02.3", total: "57 740,28" },
  { kind: "subtotal", description: "TOTAL LOT 02 HT", total: "110 096,98" },
  { kind: "footnote", text: "(1) Résistance thermique minimale exigée par le CCTP, article 4.2." },
  { kind: "footnote", text: "(2) Épaisseur minimale de 5 cm après mise en œuvre." },
  { kind: "lot", number: "LOT 03", title: "FAÇADES" },
  { kind: "item", number: "03.1", description: "Nettoyage haute pression des façades", unit: "m²", quantity: "1 240", price: "6,80", total: "8 432,00" },
  { kind: "item", number: "03.2", description: "Traitement des fissures : ouverture, mastic élastomère, entoilage", unit: "ml", quantity: "185", price: "27,50", total: "5 087,50" },
  { kind: "item", number: "03.3", description: "Ravalement par enduit minéral, 2 couches, teinte au choix de l'architecte", unit: "m²", quantity: "1 240", price: "48,00", total: "59 520,00" },
  { kind: "item", number: "03.4", description: "Peinture des garde-corps métalliques (dégraissage, primaire, 2 couches de finition)", unit: "ml", quantity: "96", price: "54,00", total: "5 184,00" },
  { kind: "item", number: "03.5", description: "Remplacement des couvertines en aluminium laqué", unit: "ml", quantity: "142,5", price: "61,00", total: "8 692,50" },
  { kind: "item", number: "03.6", description: "Travaux en régie pour imprévus, sur ordre écrit du maître d'œuvre", unit: "h", quantity: "20", price: "58,00", total: "1 160,00" },
  { kind: "item", number: "03.7", description: "Fourniture de mastic complémentaire", unit: "kg", quantity: "35", price: "14,80", total: "518,00" },
  {
    kind: "item",
    number: "03.8",
    description: "Imperméabilisation des façades par lasure siloxane incolore (2 couches).\nProtection des menuiseries, nettoyage et repli compris",
    unit: "m²",
    quantity: "467",
    price: "29,30",
    total: "13 683,10",
  },
  { kind: "subtotal", description: "TOTAL LOT 03 HT", total: "102 277,10" },
  { kind: "lot", number: "LOT 04", title: "OPTIONS ET VARIANTES (non comprises dans le total de l'offre)" },
  { kind: "item", number: "OPT-1", description: "Option : végétalisation extensive de la toiture (substrat 8 cm et plantes sedum)", unit: "m²", quantity: "420", price: "64,00", total: "26 880,00" },
  { kind: "item", number: "OPT-2", description: "Option : plus-value pour isolant ép. 160 mm au lieu de 140 mm", unit: "m²", quantity: "865,4", price: "5,20", total: "4 500,08" },
  { kind: "item", number: "VAR-1", description: "Variante : membrane synthétique PVC au lieu du bicouche SBS (moins-value)", unit: "m²", quantity: "865,4", price: "-6,80", total: "-5 884,72" },
  { kind: "subtotal", description: "TOTAL LOT 04 OPTIONS HT", total: "25 495,36" },
];

/** The designation as one line ("\n" = a line break in the source: a paragraph in Word, a new line in the PDF). */
export function designationOf(description: string): string {
  return description.replace(/\s*\n\s*/g, " ");
}

export const COMPLEX_RECAP: Array<[string, string]> = [
  ["LOT 01 — INSTALLATION DE CHANTIER", "16 630,00"],
  ["LOT 02 — ÉTANCHÉITÉ TOITURE-TERRASSE", "110 096,98"],
  ["LOT 03 — FAÇADES", "102 277,10"],
  ["TOTAL HT", "229 004,08"],
  ["Remise commerciale 3 %", "-6 870,12"],
  ["TOTAL HT APRÈS REMISE", "222 133,96"],
  ["TVA 17 %", "37 762,77"],
  ["TOTAL TTC", "259 896,73"],
  ["LOT 04 — OPTIONS ET VARIANTES (pour information, hors total)", "25 495,36"],
];

const CONDITIONS = [
  "Conditions de paiement : acompte de 30 % à la commande, situations mensuelles, solde à la réception.",
  "□ Offre conforme au règlement de consultation",
  "□ Attestations d'assurance jointes",
];
/** Client report 17 Dec 2026 B4: in the PDF the date and signature sit under the Unité column of the table. */
const SIGNATURE = ["Fait à ………………………, le ………………………", "Signature et cachet de l'entreprise"];

/** What a correct import gives (asserted by tests/integration/tenders/complex-tender.test.ts). */
export const COMPLEX_EXPECTED = {
  subject: COMPLEX_SUBJECT,
  clientName: "Copropriété Résidence Les Tilleuls",
  syndicName: "Gestion Immo Exemple S.à r.l.",
  siteAddress: "12, rue des Exemples L-9999 Exempleville",
  reference: "AO-2026-ETN-014",
  plannedStart: "2027-03-01",
  validityDays: 90,
  vatRate: 17,
  paymentTerms: "acompte de 30 % à la commande, situations mensuelles, solde à la réception",
  /** Euros, as printed in the recap (client report 17 Dec 2026: the validation criteria, to the cent). */
  totals: { beforeDiscount: 229004.08, discountPercent: 3, discountAmount: 6870.12, excludingTax: 222133.96, vat: 37762.77, includingTax: 259896.73 },
  /** Cents. */
  quote: { linesExcludingTax: 22900408, globalDiscount: 687012, totalExcludingTax: 22213396, totalVat: 3776277, totalIncludingTax: 25989673 },
  /** Options out of the total (cents): 26 880,00 + 4 500,08 − 5 884,72. */
  optionsCents: 2549536,
  /** Visible rows, in order: lot / section titles and articles only. */
  visible: COMPLEX_ROWS.filter((row) => row.kind === "lot" || row.kind === "section" || row.kind === "item").map((row) =>
    row.kind === "item" ? { kind: "item", number: row.number } : { kind: "section", number: row.number }
  ),
  lots: ["LOT 01", "LOT 02", "LOT 03", "LOT 04"],
  options: ["OPT-1", "OPT-2", "VAR-1"],
  /** Sum of the articles that are not options (cents), PM and Inclus at 0. */
  importedCents: 22900408,
};

// ── Word ─────────────────────────────────────────────────────────────────────

function xmlEscape(text: string): string {
  return text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
}

export async function buildComplexDocx(): Promise<Buffer> {
  const run = (text: string, bold = false) => `<w:r>${bold ? "<w:rPr><w:b/></w:rPr>" : ""}<w:t xml:space="preserve">${xmlEscape(text)}</w:t></w:r>`;
  const paragraph = (text: string, bold = false) => `<w:p>${run(text, bold)}</w:p>`;
  const cell = (text: string, width: number, span = 1, bold = false) =>
    `<w:tc><w:tcPr><w:tcW w:w="${width}" w:type="dxa"/>${span > 1 ? `<w:gridSpan w:val="${span}"/>` : ""}</w:tcPr>${paragraph(text, bold)}</w:tc>`;
  const cellParagraphs = (texts: string[], width: number, span = 1) =>
    `<w:tc><w:tcPr><w:tcW w:w="${width}" w:type="dxa"/>${span > 1 ? `<w:gridSpan w:val="${span}"/>` : ""}</w:tcPr>${texts.map((text) => paragraph(text)).join("")}</w:tc>`;
  const row = (cells: string[]) => `<w:tr>${cells.join("")}</w:tr>`;
  const table = (rows: string[]) => `<w:tbl><w:tblPr><w:tblW w:w="0" w:type="auto"/></w:tblPr>${rows.join("")}</w:tbl>`;
  const W = [900, 4200, 700, 900, 1200, 1300];

  const boq = [
    row(["N°", "Désignation", "Unité", "Qté", "Prix unitaire (€)", "Total HT (€)"].map((text, index) => cell(text, W[index], 1, true))),
    ...COMPLEX_ROWS.map((item) => {
      switch (item.kind) {
        case "lot":
          return row([cell(item.number, W[0], 1, true), cell(`— ${item.title}`, W[1] + W[2] + W[3] + W[4] + W[5], 5, true)]);
        case "section":
          return row([cell(item.number, W[0], 1, true), cell(item.title, W[1], 1, true), cell("", W[2]), cell("", W[3]), cell("", W[4]), cell("", W[5])]);
        case "item":
          return row([cell(item.number, W[0]), cellParagraphs(item.description.split("\n"), W[1]), cell(item.unit, W[2]), cell(item.quantity, W[3]), cell(item.price, W[4]), cell(item.total, W[5])]);
        case "subtotal":
          return row([cell("", W[0]), cell(item.description, W[1], 1, true), cell("", W[2]), cell("", W[3]), cell("", W[4]), cell(item.total, W[5], 1, true)]);
        case "footnote":
          return row([cell(item.text, W.reduce((sum, value) => sum + value, 0), 6)]);
      }
    }),
  ];

  const body = [
    ...COMPLEX_TITLE_LINES.map((line, index) => paragraph(line, index < 2)),
    table(
      COMPLEX_COVER.map(([label, value]) =>
        label === "Objet"
          ? row([cell(label, 2600, 1, true), cell(value, 4400), cell(SUBJECT_SIDE_CELL, 2200)])
          : label === "Adresse du chantier"
            ? row([cell(label, 2600, 1, true), cellParagraphs(value.split(/ (?=L-\d)/), 6600, 2)])
            : row([cell(label, 2600, 1, true), cell(value, 6600, 2)])
      )
    ),
    paragraph("Pièces constitutives du dossier", true),
    table([row([cell("N°", 900, 1, true), cell("Document", 6000, 1, true), cell("Date", 2300, 1, true)]), ...PIECES.map(([number, doc, date]) => row([cell(number, 900), cell(doc, 6000), cell(date, 2300)]))]),
    paragraph(INSTRUCTIONS),
    paragraph("Cadre de décomposition du prix global et forfaitaire", true),
    table(boq),
    paragraph("Récapitulatif de l'offre", true),
    table([row([cell("Lot", 6000, 1, true), cell("Montant HT (€)", 3200, 1, true)]), ...COMPLEX_RECAP.map(([label, amount]) => row([cell(label, 6000), cell(amount, 3200)]))]),
    ...CONDITIONS.map((line) => paragraph(line)),
    ...SIGNATURE.map((line) => paragraph(line)),
  ].join("");

  const zip = new JSZip();
  zip.file(
    "[Content_Types].xml",
    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/></Types>'
  );
  zip.file(
    "_rels/.rels",
    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/></Relationships>'
  );
  zip.file("word/document.xml", `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body>${body}<w:sectPr/></w:body></w:document>`);
  return zip.generateAsync({ type: "nodebuffer", compression: "DEFLATE", date: new Date("2026-12-16T00:00:00Z") } as JSZip.JSZipGeneratorOptions<"nodebuffer">);
}

// ── PDF ──────────────────────────────────────────────────────────────────────

const styles = StyleSheet.create({
  page: { paddingTop: 30, paddingHorizontal: 30, paddingBottom: 30, fontSize: 7.5, fontFamily: "Helvetica" },
  line: { flexDirection: "row", height: 11, alignItems: "center" },
  full: { width: 535 },
  label: { width: 130, fontFamily: "Helvetica-Bold" },
  value: { width: 405 },
  number: { width: 50 },
  description: { width: 250 },
  unit: { width: 40 },
  quantity: { width: 50, textAlign: "right" },
  price: { width: 70, textAlign: "right" },
  total: { width: 75, textAlign: "right" },
  recapLabel: { width: 300 },
  recapAmount: { width: 235, textAlign: "right" },
  gap: { height: 8 },
});

const bold = { fontFamily: "Helvetica-Bold" };

/** Greedy word wrap at `width` characters (one physical PDF line per chunk). */
function wrap(text: string, width = 58): string[] {
  const lines: string[] = [];
  let current = "";
  for (const word of text.split(/\s+/)) {
    if (current && `${current} ${word}`.length > width) {
      lines.push(current);
      current = word;
    } else current = current ? `${current} ${word}` : word;
  }
  if (current) lines.push(current);
  return lines;
}

let key = 0;
const line = (...children: React.ReactElement[]) => React.createElement(View, { key: `l${(key += 1)}`, style: styles.line }, ...children);
const text = (style: object | object[], value: string) => React.createElement(Text, { style: style as never }, value);
const gap = () => React.createElement(View, { key: `g${(key += 1)}`, style: styles.gap });

function boqLines(row: ComplexRow): React.ReactElement[] {
  switch (row.kind) {
    case "lot":
      // The lot title runs across the columns (number column + the rest of the width).
      return [line(text([styles.full, bold], `${row.number} — ${row.title}`))];
    case "section":
      return [line(text([styles.number, bold], row.number), text([styles.description, bold], row.title))];
    case "subtotal":
      return [line(text(styles.number, ""), text([styles.description, bold], row.description), text(styles.unit, ""), text(styles.quantity, ""), text(styles.price, ""), text([styles.total, bold], row.total))];
    case "footnote":
      return [line(text(styles.number, ""), text([styles.full, { width: 485 }], row.text))];
    case "item": {
      const parts = row.description.split("\n").flatMap((part) => wrap(part));
      return parts.map((part, index) =>
        index === 0
          ? line(text(styles.number, row.number), text(styles.description, part), text(styles.unit, row.unit), text(styles.quantity, row.quantity), text(styles.price, row.price), text(styles.total, row.total))
          : line(text(styles.number, ""), text(styles.description, part))
      );
    }
  }
}

export async function buildComplexPdf(): Promise<Buffer> {
  key = 0;
  const cover = [
    ...COMPLEX_TITLE_LINES.map((title, index) => line(text([styles.full, index < 2 ? bold : {}], title))),
    gap(),
    ...COMPLEX_COVER.flatMap(([label, value]) =>
      label === "Objet"
        ? [line(text(styles.label, label), text({ width: 300 }, value), text({ width: 105 }, SUBJECT_SIDE_CELL))]
        : label === "Adresse du chantier"
          ? // Client report 17 Dec 2026 B3: the address wraps, « L-9999 » starts the second line.
            value.split(/ (?=L-\d)/).map((part, index) => line(text(styles.label, index === 0 ? label : ""), text(styles.value, part)))
          : [line(text(styles.label, label), text(styles.value, value))]
    ),
    gap(),
    line(text([styles.full, bold], "Pièces constitutives du dossier")),
    line(text([styles.number, bold], "N°"), text([styles.value, bold], "Document")),
    ...PIECES.map(([number, doc, date]) => line(text(styles.number, number), text({ width: 350 }, doc), text({ width: 135 }, date))),
    gap(),
    line(text(styles.full, INSTRUCTIONS)),
  ];
  const header = line(
    text([styles.number, bold], "N°"),
    text([styles.description, bold], "Désignation"),
    text([styles.unit, bold], "Unité"),
    text([styles.quantity, bold], "Qté"),
    text([styles.price, bold], "Prix unitaire"),
    text([styles.total, bold], "Total HT")
  );
  const boq = COMPLEX_ROWS.flatMap(boqLines);
  const end = [
    gap(),
    line(text([styles.full, bold], "RÉCAPITULATIF DE L'OFFRE")),
    ...COMPLEX_RECAP.map(([label, amount]) => line(text(styles.recapLabel, label), text(styles.recapAmount, amount))),
    gap(),
    ...CONDITIONS.map((value) => line(text(styles.full, value))),
    gap(),
    // Client report 17 Dec 2026 B4: the date and signature lines start under the Unité column.
    ...SIGNATURE.map((value) => line(text({ width: styles.number.width + styles.description.width }, ""), text({ width: 235 }, value))),
  ];
  const document = React.createElement(
    Document,
    { title: "AO complexe toiture façades" },
    React.createElement(Page, { size: "A4", style: styles.page }, ...cover, gap(), line(text([styles.full, bold], "Cadre de décomposition du prix global et forfaitaire")), header, ...boq.slice(0, 30)),
    React.createElement(Page, { size: "A4", style: styles.page }, header, ...boq.slice(30), ...end)
  ) as React.ReactElement<DocumentProps>;
  return renderToBuffer(document);
}

if (process.argv[1] && /build-complex-tender\.ts$/.test(process.argv[1])) {
  const dir = path.join(process.cwd(), "tests", "fixtures", "tenders");
  Promise.all([buildComplexDocx().then((bytes) => fs.writeFile(path.join(dir, COMPLEX_DOCX_FILE), bytes)), buildComplexPdf().then((bytes) => fs.writeFile(path.join(dir, COMPLEX_PDF_FILE), bytes))])
    .then(() => console.log(`[fixtures] ${COMPLEX_DOCX_FILE}, ${COMPLEX_PDF_FILE}`))
    .catch((error) => {
      console.error(error);
      process.exit(1);
    });
}
