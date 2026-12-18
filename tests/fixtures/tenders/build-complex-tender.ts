/**
 * Client test reports 16, 17 and 18 Dec 2026 (B3, B4): a "complex" tender shaped like the tester's
 * "AO-test-complexe_toiture-facades" document, written twice from the same data: as Word (complex-tender.docx) and as
 * a native-text PDF (complex-tender.pdf). Invented data (no real company, person or address).
 *
 *   cover page   three title lines, a two-column "label | value" table (no colon, no « Objet » row), the list of the
 *                tender's documents (« Règlement de consultation | 02/12/2026 »), a heading « Objet et consignes » and
 *                its paragraph;
 *   BOQ          one table N° · Désignation · Unité · Qté · P.U. HT · Total HT; 4 lots whose titles are merged cells;
 *                a note under the title of LOT 02 (measured surfaces); sub-sections 02.1 / 02.2 / 02.3 with their
 *                « Sous-total »; « TOTAL LOT xx HT » rows in merged cells; footnotes « (1) … »; a « PM » line whose
 *                unit is « — » and an « Inclus » line; units as typed (Ens, Fft, m².sem, m2, M2, m.l, pce, u, U);
 *                lot 04 = options and variants « non comprises dans le total », one of them a moins-value;
 *   end          « RÉCAPITULATIF » (lots, TOTAL GÉNÉRAL HT, 3 % commercial discount, total after discount, VAT 17 %,
 *                TTC, options for information), « CONDITIONS PARTICULIÈRES » with 7 bulleted « label : value » lines
 *                and the signature block (« Cachet et signature de l'entreprise » | « Bon pour accord », « Date : »).
 *
 * Client report 18 Dec 2026 B3/B4: to the cent the tester's figures (30 articles, 7 sections; total HT 229 004,08 €,
 * remise 3 % 6 870,12 €, net 222 133,96 €, TVA 17 % 37 762,77 €, TTC 259 896,73 €, options hors total 25 495,36 €).
 * The PDF is as hostile as a Word → PDF export: the header cells are CENTRED over their columns (« Désignation » sits
 * far right of the text below it), designations wrap with their quantity on the FIRST line and leave a short word
 * alone on the next one (« électricité », « mm »), a second paragraph starts with a capital, the bullets of the
 * conditions are « □ » glyphs in their own cell, a condition wraps on two lines, the owner and the address wrap, and
 * the right half of the signature block sits under the Unité column.
 * Run: npx tsx tests/fixtures/tenders/build-complex-tender.ts
 */
import { promises as fs } from "fs";
import path from "path";

import { Document, Font, Page, renderToBuffer, StyleSheet, Text, View, type DocumentProps } from "@react-pdf/renderer";
import JSZip from "jszip";
import React from "react";

export const COMPLEX_DOCX_FILE = "complex-tender.docx";
export const COMPLEX_PDF_FILE = "complex-tender.pdf";

export const COMPLEX_TITLE_LINES = ["RÉSIDENCE LES TILLEULS — COPROPRIÉTÉ", "APPEL D'OFFRES — MARCHÉ PRIVÉ DE TRAVAUX", "Réhabilitation de la toiture-terrasse et ravalement des façades"];

export const COMPLEX_SUBJECT = "Réhabilitation de la toiture-terrasse et ravalement des façades";

/**
 * In a text: "\n" = a new paragraph in the source (Word paragraph, new PDF line); "¦" = where the PDF wraps the line
 * (a plain space in Word and in the expected text).
 */
const WRAP_MARK = "¦";

export const COMPLEX_COVER: Array<[string, string]> = [
  ["Référence", "AO-2026-ETN-014"],
  ["Maître d'ouvrage", `Copropriété Résidence Les Tilleuls, représentée par son syndic${WRAP_MARK}Gestion Immo Exemple S.à r.l.`],
  ["Maître d'œuvre", "Atelier d'architecture Exemple — architecte mandataire"],
  ["Adresse du chantier", "12, rue des Exemples\nL-9999 Exempleville"],
  ["Lots", "01 Installation de chantier — 02 Étanchéité toiture-terrasse — 03 Façades — 04 Options et variantes"],
  ["Remise des offres", "au plus tard le 15/01/2027 à 12h00"],
  ["Début des travaux souhaité", "1er mars 2027"],
  ["Délai d'exécution", "10 semaines calendaires"],
  ["Validité des offres", "90 jours à compter de la date limite de remise"],
];

const PIECES: Array<[string, string]> = [
  ["CCTP — Cahier des clauses techniques particulières", "15/11/2026"],
  ["Plans de toiture et de façades", "15/11/2026"],
  ["Présent cadre de décomposition du prix", "01/12/2026"],
  ["Règlement de consultation", "02/12/2026"],
];

/** Client report 18 Dec 2026 B3 (W2): this heading is NOT the subject of the tender (« et consignes »). */
const INSTRUCTIONS_HEADING = "Objet et consignes";
const INSTRUCTIONS = `Les prix sont exprimés en euros hors TVA. Toute ligne non chiffrée sera considérée comme incluse dans les${WRAP_MARK}autres prix du présent cadre.`;

export type ComplexRow =
  | { kind: "lot"; number: string; title: string }
  | { kind: "note"; text: string }
  | { kind: "section"; number: string; title: string }
  | { kind: "item"; number: string; description: string; unit: string; quantity: string; price: string; total: string }
  | { kind: "subtotal"; description: string; total: string }
  | { kind: "footnote"; text: string };

/** Client report 18 Dec 2026 B4 (P4): printed under the title of LOT 02, never part of that title. */
export const COMPLEX_LOT_NOTE = "Surface de toiture mesurée sur plans : 865,40 m². Périmètre des relevés : 142,50 ml. Toiture accessible pour entretien uniquement.";

export const COMPLEX_ROWS: ComplexRow[] = [
  { kind: "lot", number: "LOT 01", title: "INSTALLATION DE CHANTIER" },
  { kind: "item", number: "01.1", description: `Installation et repli de chantier : base vie, clôture, eau et${WRAP_MARK}électricité`, unit: "Ens", quantity: "1", price: "4 850,00", total: "4 850,00" },
  { kind: "item", number: "01.2", description: "Échafaudage de façade : montage, location 8 semaines, démontage", unit: "m²", quantity: "1 240", price: "9,50", total: "11 780,00" },
  { kind: "item", number: "01.3", description: "Location de l'échafaudage au-delà de la 8e semaine", unit: "m².sem", quantity: "2 480", price: "0,45", total: "1 116,00" },
  { kind: "item", number: "01.4", description: "Études d'exécution, plans de calepinage et dossier des ouvrages exécutés", unit: "Fft", quantity: "1", price: "1 200,00", total: "1 200,00" },
  { kind: "item", number: "01.5", description: `Constat d'huissier avant travaux (à la charge du maître${WRAP_MARK}d'ouvrage)`, unit: "—", quantity: "", price: "", total: "PM" },
  { kind: "item", number: "01.6", description: "Nettoyage de fin de chantier et évacuation des installations", unit: "Ens", quantity: "1", price: "", total: "Inclus" },
  { kind: "subtotal", description: "TOTAL LOT 01 HT", total: "18 946,00" },
  { kind: "lot", number: "LOT 02", title: "ÉTANCHÉITÉ TOITURE-TERRASSE" },
  { kind: "note", text: COMPLEX_LOT_NOTE },
  { kind: "section", number: "02.1", title: "TRAVAUX PRÉPARATOIRES" },
  { kind: "item", number: "02.1.1", description: `Dépose de l'étanchéité existante et évacuation en décharge${WRAP_MARK}agréée`, unit: "m2", quantity: "865,4", price: "18,50", total: "16 009,90" },
  { kind: "item", number: "02.1.2", description: "Dépose des relevés et des bandes de solin", unit: "ml", quantity: "142,5", price: "12,00", total: "1 710,00" },
  { kind: "item", number: "02.1.3", description: "Dépose et repose des lanterneaux de désenfumage", unit: "U", quantity: "6", price: "385,00", total: "2 310,00" },
  { kind: "subtotal", description: "Sous-total 02.1", total: "20 029,90" },
  { kind: "section", number: "02.2", title: "COMPLEXE D'ÉTANCHÉITÉ" },
  { kind: "item", number: "02.2.1", description: "Pare-vapeur bitumineux soudé en plein sur support béton", unit: "m²", quantity: "865,4", price: "11,20", total: "9 692,48" },
  {
    kind: "item",
    number: "02.2.2",
    description: `Isolant PIR ép. 140 mm, R = 6,35 m².K/W (1), fixé mécaniquement${WRAP_MARK}à raison de 4 fixations/m²`,
    unit: "M2",
    quantity: "865,4",
    price: "38,90",
    total: "33 664,06",
  },
  {
    kind: "item",
    number: "02.2.3",
    description: `Étanchéité bicouche SBS : 1re couche 3 mm + 2e couche ardoisée 4${WRAP_MARK}mm\nY compris recouvrements de 10 cm minimum, soudure à la${WRAP_MARK}flamme et contrôle des joints.`,
    unit: "m²",
    quantity: "865,4",
    price: "42,60",
    total: "36 866,04",
  },
  { kind: "item", number: "02.2.4", description: "Relevés d'étanchéité avec équerre de renfort, hauteur 15 cm", unit: "m.l", quantity: "142,5", price: "36,80", total: "5 244,00" },
  { kind: "item", number: "02.2.5", description: "Bande de solin aluminium et joint mastic", unit: "ml", quantity: "142,5", price: "24,00", total: "3 420,00" },
  { kind: "subtotal", description: "Sous-total 02.2", total: "88 886,58" },
  { kind: "section", number: "02.3", title: "ÉVACUATIONS, SÉCURITÉ ET ACCESSOIRES" },
  { kind: "item", number: "02.3.1", description: "Entrée d'eau pluviale avec platine et moignon", unit: "pce", quantity: "8", price: "165,00", total: "1 320,00" },
  { kind: "item", number: "02.3.2", description: "Trop-plein de sécurité", unit: "u", quantity: "4", price: "98,00", total: "392,00" },
  { kind: "item", number: "02.3.3", description: "Crapaudine", unit: "U", quantity: "8", price: "22,50", total: "180,00" },
  { kind: "item", number: "02.3.4", description: `Ligne de vie conforme EN 795 type C, y compris note de calcul${WRAP_MARK}et contrôle`, unit: "ens", quantity: "1", price: "6 450,00", total: "6 450,00" },
  { kind: "item", number: "02.3.5", description: "Essai d'étanchéité par mise en eau, 48 h", unit: "h", quantity: "16", price: "68,00", total: "1 088,00" },
  { kind: "item", number: "02.3.6", description: "Lestage en gravillons roulés 16/32 (2)", unit: "t", quantity: "43,3", price: "72,00", total: "3 117,60" },
  { kind: "subtotal", description: "Sous-total 02.3", total: "12 547,60" },
  { kind: "subtotal", description: "TOTAL LOT 02 HT", total: "121 464,08" },
  { kind: "footnote", text: "(1) Résistance thermique minimale exigée par le CCTP, article 4.2." },
  { kind: "footnote", text: "(2) Épaisseur minimale de 5 cm après mise en œuvre." },
  { kind: "lot", number: "LOT 03", title: "FAÇADES" },
  { kind: "item", number: "03.1", description: "Nettoyage haute pression des façades", unit: "m²", quantity: "1 240", price: "6,80", total: "8 432,00" },
  { kind: "item", number: "03.2", description: `Traitement des fissures : ouverture, mastic élastomère,${WRAP_MARK}entoilage`, unit: "ml", quantity: "185", price: "27,50", total: "5 087,50" },
  { kind: "item", number: "03.3", description: `Ravalement par enduit minéral, 2 couches, teinte au choix de${WRAP_MARK}l'architecte`, unit: "m²", quantity: "1 240", price: "48,00", total: "59 520,00" },
  {
    kind: "item",
    number: "03.4",
    description: `Peinture des garde-corps métalliques (dégraissage, primaire,${WRAP_MARK}2 couches de finition)`,
    unit: "ml",
    quantity: "96",
    price: "54,00",
    total: "5 184,00",
  },
  { kind: "item", number: "03.5", description: "Remplacement des couvertines en aluminium laqué", unit: "ml", quantity: "142,5", price: "61,00", total: "8 692,50" },
  { kind: "item", number: "03.6", description: `Travaux en régie pour imprévus, sur ordre écrit du maître${WRAP_MARK}d'œuvre`, unit: "h", quantity: "20", price: "58,00", total: "1 160,00" },
  { kind: "item", number: "03.7", description: "Fourniture de mastic complémentaire", unit: "kg", quantity: "35", price: "14,80", total: "518,00" },
  { kind: "subtotal", description: "TOTAL LOT 03 HT", total: "88 594,00" },
  { kind: "lot", number: "LOT 04", title: "OPTIONS ET VARIANTES (non comprises dans le total de l'offre)" },
  {
    kind: "item",
    number: "OPT-1",
    description: `Option : végétalisation extensive de la toiture (substrat 8 cm${WRAP_MARK}et plantes sedum)`,
    unit: "m²",
    quantity: "420",
    price: "64,00",
    total: "26 880,00",
  },
  { kind: "item", number: "OPT-2", description: "Option : plus-value pour isolant ép. 160 mm au lieu de 140 mm", unit: "m²", quantity: "865,4", price: "5,20", total: "4 500,08" },
  {
    kind: "item",
    number: "VAR-1",
    description: `Variante : membrane synthétique PVC au lieu du bicouche SBS${WRAP_MARK}(moins-value)`,
    unit: "m²",
    quantity: "865,4",
    price: "-6,80",
    total: "-5 884,72",
  },
  { kind: "subtotal", description: "TOTAL LOT 04 OPTIONS HT", total: "25 495,36" },
];

/** The text as one line (paragraph breaks and PDF wraps are plain spaces). */
export function designationOf(description: string): string {
  return description.replace(new RegExp(`\\s*[\\n${WRAP_MARK}]\\s*`, "g"), " ");
}

/** Physical PDF lines of a text. */
function pdfLines(value: string): string[] {
  return value.split(new RegExp(`[\\n${WRAP_MARK}]`)).map((part) => part.trim());
}

/** Word paragraphs of a text. */
function paragraphsOf(value: string): string[] {
  return value.split("\n").map((part) => part.replace(new RegExp(WRAP_MARK, "g"), " "));
}

export const COMPLEX_RECAP: Array<[string, string]> = [
  ["Lot 01 — Installation de chantier", "18 946,00"],
  ["Lot 02 — Étanchéité toiture-terrasse", "121 464,08"],
  ["Lot 03 — Façades", "88 594,00"],
  ["TOTAL GÉNÉRAL HT", "229 004,08"],
  ["Remise commerciale 3 %", "-6 870,12"],
  ["TOTAL HT APRÈS REMISE", "222 133,96"],
  ["TVA 17 %", "37 762,77"],
  ["TOTAL TTC", "259 896,73"],
  ["Options et variantes du lot 04 (non comprises dans le total)", "25 495,36"],
];

const CONDITIONS_HEADING = "CONDITIONS PARTICULIÈRES";
/** Client report 18 Dec 2026 B3/B4 (W6, P7): 7 « label : value » conditions, bulleted (« □ » in the PDF). */
export const COMPLEX_CONDITIONS = [
  "Validité de l'offre : 90 jours à compter de la date limite de remise des offres.",
  "Délai d'exécution : 10 semaines calendaires à compter de l'ordre de service, hors intempéries.",
  `Modalités de paiement : acompte de 30 % à la commande, situations mensuelles d'avancement, solde à la réception${WRAP_MARK}des travaux. Paiement à 30 jours fin de mois.`,
  "Retenue de garantie : 5 % du montant des travaux, libérée un an après la réception.",
  "Révision des prix : prix fermes et non révisables pendant la durée du chantier.",
  "Pénalités de retard : 1/1000 du montant HT du marché par jour calendaire de retard.",
  "Assurances : attestations de responsabilité civile et décennale à joindre à l'offre.",
];
/** Two columns; in the PDF the right one starts under the Unité column of the table. */
const SIGNATURE: Array<[string, string]> = [
  ["Cachet et signature de l'entreprise", "Bon pour accord"],
  ["Date :", "Date :"],
];

const ITEMS = COMPLEX_ROWS.filter((row): row is Extract<ComplexRow, { kind: "item" }> => row.kind === "item");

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
  paymentTerms: "acompte de 30 % à la commande, situations mensuelles d'avancement, solde à la réception des travaux. Paiement à 30 jours fin de mois",
  delay: "10 semaines calendaires à compter de l'ordre de service, hors intempéries",
  /** The conditions that become notes of the quote, each once (client report 18 Dec 2026 W6). */
  notes: [
    "Délai d'exécution : 10 semaines calendaires à compter de l'ordre de service, hors intempéries",
    "Retenue de garantie : 5 % du montant des travaux, libérée un an après la réception",
    "Révision des prix : prix fermes et non révisables pendant la durée du chantier",
    "Pénalités de retard : 1/1000 du montant HT du marché par jour calendaire de retard",
    "Assurances : attestations de responsabilité civile et décennale à joindre à l'offre",
  ],
  /** Euros, as printed in the recap (client reports 17 and 18 Dec 2026: the validation criteria, to the cent). */
  totals: { beforeDiscount: 229004.08, discountPercent: 3, discountAmount: 6870.12, excludingTax: 222133.96, vat: 37762.77, includingTax: 259896.73 },
  /** Cents. */
  quote: { linesExcludingTax: 22900408, globalDiscount: 687012, totalExcludingTax: 22213396, totalVat: 3776277, totalIncludingTax: 25989673 },
  /** Options out of the total (cents): 26 880,00 + 4 500,08 − 5 884,72. */
  optionsCents: 2549536,
  /**
   * Visible rows, in order: lot / section titles, articles and the remark printed under the title of LOT 02 (a text
   * line of its own, never part of that title).
   */
  visible: COMPLEX_ROWS.filter((row) => row.kind === "lot" || row.kind === "section" || row.kind === "item" || row.kind === "note").map((row) =>
    row.kind === "note" ? { kind: "note", number: null } : row.kind === "item" ? { kind: "item", number: row.number } : { kind: "section", number: (row as { number: string }).number }
  ),
  lotNote: COMPLEX_LOT_NOTE,
  /** Every article with its designation on one line. */
  articles: ITEMS.map((row) => ({ number: row.number, description: designationOf(row.description) })),
  articleCount: 30,
  sectionCount: 7,
  lots: ["LOT 01", "LOT 02", "LOT 03", "LOT 04"],
  lotTitles: COMPLEX_ROWS.filter((row): row is Extract<ComplexRow, { kind: "lot" }> => row.kind === "lot").map((row) => ({ number: row.number, description: row.title })),
  options: ["OPT-1", "OPT-2", "VAR-1"],
  /** « PM » and « Inclus » lines (client report 18 Dec 2026 W5). */
  memo: "01.5",
  included: "01.6",
  /** Sum of the articles that are not options (cents), PM and Inclus at 0. */
  importedCents: 22900408,
};

// ── Word ─────────────────────────────────────────────────────────────────────

function xmlEscape(text: string): string {
  return text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
}

export async function buildComplexDocx(): Promise<Buffer> {
  const run = (text: string, bold = false, italic = false) =>
    `<w:r>${bold || italic ? `<w:rPr>${bold ? "<w:b/>" : ""}${italic ? "<w:i/>" : ""}</w:rPr>` : ""}<w:t xml:space="preserve">${xmlEscape(text)}</w:t></w:r>`;
  const paragraph = (text: string, bold = false, italic = false) => `<w:p>${run(text, bold, italic)}</w:p>`;
  /** A bulleted list paragraph: the bullet glyph belongs to the list style, it is NOT in the text. */
  const bullet = (text: string) => `<w:p><w:pPr><w:numPr><w:ilvl w:val="0"/><w:numId w:val="1"/></w:numPr></w:pPr>${run(text)}</w:p>`;
  const cellOf = (paragraphs: string, width: number, span = 1) => `<w:tc><w:tcPr><w:tcW w:w="${width}" w:type="dxa"/>${span > 1 ? `<w:gridSpan w:val="${span}"/>` : ""}</w:tcPr>${paragraphs}</w:tc>`;
  const cell = (text: string, width: number, span = 1, bold = false, italic = false) => cellOf(paragraph(text, bold, italic), width, span);
  const cellParagraphs = (texts: string[], width: number, span = 1) => cellOf(texts.map((text) => paragraph(text)).join(""), width, span);
  const row = (cells: string[]) => `<w:tr>${cells.join("")}</w:tr>`;
  const table = (rows: string[]) => `<w:tbl><w:tblPr><w:tblW w:w="0" w:type="auto"/></w:tblPr>${rows.join("")}</w:tbl>`;
  const W = [900, 4200, 700, 900, 1200, 1300];
  const span = (from: number, to: number) => W.slice(from, to).reduce((sum, value) => sum + value, 0);

  const boq = [
    row(["N°", "Désignation", "Unité", "Qté", "P.U. HT (€)", "Total HT (€)"].map((text, index) => cell(text, W[index], 1, true))),
    ...COMPLEX_ROWS.map((item) => {
      switch (item.kind) {
        case "lot":
          // The lot title is ONE merged cell across the table.
          return row([cell(`${item.number} — ${item.title}`, span(0, 6), 6, true)]);
        case "note":
          return row([cell(item.text, span(0, 6), 6, false, true)]);
        case "section":
          return row([cell(item.number, W[0], 1, true), cell(item.title, span(1, 6), 5, true)]);
        case "item":
          return row([cell(item.number, W[0]), cellParagraphs(paragraphsOf(item.description), W[1]), cell(item.unit, W[2]), cell(item.quantity, W[3]), cell(item.price, W[4]), cell(item.total, W[5])]);
        case "subtotal":
          // The label is a merged cell over the first five columns.
          return row([cell(item.description, span(0, 5), 5, true), cell(item.total, W[5], 1, true)]);
        case "footnote":
          return row([cell(item.text, span(0, 6), 6)]);
      }
    }),
  ];

  const body = [
    ...COMPLEX_TITLE_LINES.map((line, index) => paragraph(line, index < 2)),
    table(COMPLEX_COVER.map(([label, value]) => row([cell(label, 2600, 1, true), cellParagraphs(paragraphsOf(value), 6600)]))),
    paragraph("Pièces constitutives du dossier", true),
    table([row([cell("Pièce", 6900, 1, true), cell("Date", 2300, 1, true)]), ...PIECES.map(([doc, date]) => row([cell(doc, 6900), cell(date, 2300)]))]),
    paragraph(INSTRUCTIONS_HEADING, true),
    paragraph(designationOf(INSTRUCTIONS)),
    paragraph("Cadre de décomposition du prix global et forfaitaire", true),
    table(boq),
    paragraph("RÉCAPITULATIF", true),
    table([row([cell("Lot", 6000, 1, true), cell("Montant HT (€)", 3200, 1, true)]), ...COMPLEX_RECAP.map(([label, amount]) => row([cell(label, 6000), cell(amount, 3200)]))]),
    paragraph(CONDITIONS_HEADING, true),
    ...COMPLEX_CONDITIONS.map((line) => bullet(designationOf(line))),
    table(SIGNATURE.map(([left, right]) => row([cell(left, 4600), cell(right, 4600)]))),
  ].join("");

  const zip = new JSZip();
  zip.file(
    "[Content_Types].xml",
    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/><Override PartName="/word/numbering.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.numbering+xml"/></Types>'
  );
  zip.file(
    "_rels/.rels",
    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/></Relationships>'
  );
  zip.file(
    "word/_rels/document.xml.rels",
    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/numbering" Target="numbering.xml"/></Relationships>'
  );
  // One bullet list whose glyph is a Wingdings check box, like Word's « □ » list.
  zip.file(
    "word/numbering.xml",
    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><w:numbering xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:abstractNum w:abstractNumId="0"><w:lvl w:ilvl="0"><w:start w:val="1"/><w:numFmt w:val="bullet"/><w:lvlText w:val="&#xF0A8;"/><w:rPr><w:rFonts w:ascii="Wingdings" w:hAnsi="Wingdings" w:hint="default"/></w:rPr></w:lvl></w:abstractNum><w:num w:numId="1"><w:abstractNumId w:val="0"/></w:num></w:numbering>'
  );
  zip.file("word/document.xml", `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body>${body}<w:sectPr/></w:body></w:document>`);
  return zip.generateAsync({ type: "nodebuffer", compression: "DEFLATE", date: new Date("2026-12-18T00:00:00Z") } as JSZip.JSZipGeneratorOptions<"nodebuffer">);
}

// ── PDF ──────────────────────────────────────────────────────────────────────

/** The « □ » bullet needs a font that has the glyph (Helvetica has none): Liberation Sans, shipped with pdfjs-dist. */
const BULLET_FONT = "FixtureBullet";
const BULLET = "□";

const styles = StyleSheet.create({
  page: { paddingTop: 30, paddingHorizontal: 30, paddingBottom: 30, fontSize: 7.5, fontFamily: "Helvetica" },
  line: { flexDirection: "row", height: 11, alignItems: "center" },
  full: { width: 535 },
  label: { width: 130, fontFamily: "Helvetica-Bold" },
  value: { width: 405 },
  number: { width: 45 },
  description: { width: 265 },
  unit: { width: 40, textAlign: "center" },
  quantity: { width: 45, textAlign: "right" },
  price: { width: 65, textAlign: "right" },
  total: { width: 75, textAlign: "right" },
  recapLabel: { width: 300 },
  recapAmount: { width: 235, textAlign: "right" },
  bullet: { width: 14, fontFamily: BULLET_FONT },
  bulletText: { width: 521 },
  gap: { height: 8 },
});

const bold = { fontFamily: "Helvetica-Bold" };
const italic = { fontFamily: "Helvetica-Oblique" };
const centred = { textAlign: "center" };

let key = 0;
const line = (...children: React.ReactElement[]) => React.createElement(View, { key: `l${(key += 1)}`, style: styles.line }, ...children);
const text = (style: object | object[], value: string) => React.createElement(Text, { style: style as never }, value);
const gap = () => React.createElement(View, { key: `g${(key += 1)}`, style: styles.gap });

function boqLines(row: ComplexRow): React.ReactElement[] {
  switch (row.kind) {
    case "lot":
      // The lot title is a merged cell: it starts at the left edge of the table and runs across the columns.
      return [line(text([styles.full, bold], `${row.number} — ${row.title}`))];
    case "note":
      return [line(text([styles.full, italic], row.text))];
    case "section":
      return [line(text([styles.number, bold], row.number), text([styles.description, bold], row.title))];
    case "subtotal":
      // Merged label cell (first five columns), amount in the total column.
      return [line(text([{ width: 460 }, bold], row.description), text([styles.total, bold], row.total))];
    case "footnote":
      return [line(text(styles.full, row.text))];
    case "item":
      return pdfLines(row.description).map((part, index) =>
        index === 0
          ? line(text(styles.number, row.number), text(styles.description, part), text(styles.unit, row.unit), text(styles.quantity, row.quantity), text(styles.price, row.price), text(styles.total, row.total))
          : line(text(styles.number, ""), text(styles.description, part))
      );
  }
}

/** Lines of the BOQ printed on the first page (the table goes on, under a repeated header, on the second one). */
const FIRST_PAGE_ROWS = 20;

export async function buildComplexPdf(): Promise<Buffer> {
  key = 0;
  Font.register({ family: BULLET_FONT, src: path.join(process.cwd(), "node_modules", "pdfjs-dist", "standard_fonts", "LiberationSans-Regular.ttf") });
  const cover = [
    ...COMPLEX_TITLE_LINES.map((title, index) => line(text([styles.full, index < 2 ? bold : {}], title))),
    gap(),
    // A wrapped value continues under the value column, without its label.
    ...COMPLEX_COVER.flatMap(([label, value]) => pdfLines(value).map((part, index) => line(text(styles.label, index === 0 ? label : ""), text(styles.value, part)))),
    gap(),
    line(text([styles.full, bold], "Pièces constitutives du dossier")),
    line(text([{ width: 400 }, bold], "Pièce"), text([{ width: 135 }, bold], "Date")),
    ...PIECES.map(([doc, date]) => line(text({ width: 400 }, doc), text({ width: 135 }, date))),
    gap(),
    line(text([styles.full, bold], INSTRUCTIONS_HEADING)),
    ...pdfLines(INSTRUCTIONS).map((part) => line(text(styles.full, part))),
  ];
  // Client report 18 Dec 2026 B4: Word centres the header cells, so « Désignation » sits in the middle of its column.
  const header = () =>
    line(
      text([styles.number, bold, centred], "N°"),
      text([styles.description, bold, centred], "Désignation"),
      text([styles.unit, bold], "Unité"),
      text([styles.quantity, bold, centred], "Qté"),
      text([styles.price, bold, centred], "P.U. HT (€)"),
      text([styles.total, bold, centred], "Total HT (€)")
    );
  const firstRows = COMPLEX_ROWS.slice(0, FIRST_PAGE_ROWS).flatMap(boqLines);
  const nextRows = COMPLEX_ROWS.slice(FIRST_PAGE_ROWS).flatMap(boqLines);
  const end = [
    gap(),
    line(text([styles.full, bold], "RÉCAPITULATIF")),
    ...COMPLEX_RECAP.map(([label, amount]) => line(text(styles.recapLabel, label), text(styles.recapAmount, amount))),
    gap(),
    line(text([styles.full, bold], CONDITIONS_HEADING)),
    // Each condition: the « □ » glyph in its own cell, the text indented, a wrapped line under the text.
    ...COMPLEX_CONDITIONS.flatMap((value) => pdfLines(value).map((part, index) => line(text(styles.bullet, index === 0 ? BULLET : ""), text(styles.bulletText, part)))),
    gap(),
    gap(),
    // The right half of the signature block starts under the Unité column of the table.
    ...SIGNATURE.map(([left, right]) => line(text({ width: styles.number.width + styles.description.width }, left), text({ width: 225 }, right))),
  ];
  const document = React.createElement(
    Document,
    { title: "AO complexe toiture façades" },
    React.createElement(Page, { size: "A4", style: styles.page }, ...cover, gap(), line(text([styles.full, bold], "Cadre de décomposition du prix global et forfaitaire")), header(), ...firstRows),
    React.createElement(Page, { size: "A4", style: styles.page }, header(), ...nextRows, ...end)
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
