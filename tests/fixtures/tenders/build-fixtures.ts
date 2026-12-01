/**
 * M04/B4: reproducible tender fixtures + their expected rows. Run: npx tsx tests/fixtures/tenders/build-fixtures.ts
 * Every file and its <name>.expected.json come from the SAME spec data below, so the expectation never depends on
 * the extraction being tested.
 *   dpgf-gros-oeuvre.xlsx   ≥ 120 lines, 3 levels, merged title cells (XLSX)
 *   dqe-etancheite.pdf      native text, 2 pages, repeated page header/footer + table header, one wrapped item
 *   bordereau.docx          paragraphs + a table (Word)
 *   cctp-scan.pdf           2 scanned pages (300 DPI images, rotated 1.5°, noise), no text layer
 *   photo-boq.png           one photographed page at 200 DPI (rotated, noise) — PNG: no JPEG encoder dependency (M04-D11)
 *   ../ai/tender_rows.json  AI_MOCK answer: the correct structure of bordereau.docx (the only AI-eligible native
 *                           fixture), so the AI path is accepted there; on other sources the validator refuses it.
 */
import { promises as fs } from "fs";
import path from "path";

import { Document, Page, renderToBuffer, StyleSheet, Text, View, type DocumentProps } from "@react-pdf/renderer";
import JSZip from "jszip";
import { degrees, PDFDocument, rgb } from "pdf-lib";
import { pdf } from "pdf-to-img";
import React from "react";
import * as XLSX from "xlsx";

const DIR = path.join(process.cwd(), "tests", "fixtures", "tenders");
const AI_DIR = path.join(process.cwd(), "tests", "fixtures", "ai");

export type ExpectedRow = { kind: "section" | "item" | "note" | "subtotal"; number: string | null; description: string; unit: string | null; quantity: number | null };

const h = React.createElement;

/** Deterministic pseudo-random numbers (no Math.random: fixtures must be identical on every run). */
function seeded(seed: number) {
  let state = seed >>> 0;
  return () => {
    state = (state * 1664525 + 1013904223) >>> 0;
    return state / 0x100000000;
  };
}

function frenchNumber(value: number): string {
  const [integer, fraction] = value.toFixed(value % 1 === 0 ? 0 : value * 100 % 1 === 0 ? 2 : 3).split(".");
  const grouped = integer.replace(/\B(?=(\d{3})+(?!\d))/g, " ");
  return fraction ? `${grouped},${fraction}` : grouped;
}

// ── XLSX: DPGF gros oeuvre ───────────────────────────────────────────────────

const XLSX_SECTIONS = ["TERRASSEMENTS", "FONDATIONS", "MAÇONNERIE", "BÉTON ARMÉ"];
const XLSX_SUBSECTIONS = ["Préparation", "Ouvrages courants", "Ouvrages spéciaux", "Finitions"];
const XLSX_ITEMS = [
  ["Décapage de la terre végétale sur 20 cm", "m²"],
  ["Fouilles en rigole pour semelles filantes", "m3"],
  ["Remblai compacté par couches de 30 cm", "m3"],
  ["Béton de propreté dosé à 150 kg/m³", "m²"],
  ["Armatures HA pour semelles", "kg"],
  ["Regard de visite 40x40 avec tampon fonte", "U"],
  ["Bordures béton T2 posées sur lit de mortier", "ml"],
  ["Installation et repli de chantier", "ens"],
  ["Évacuation des déblais en décharge agréée", "m3"],
  ["Mur en blocs béton creux de 20 cm", "m²"],
  ["Chaînage horizontal en béton armé", "ml"],
  ["Prestation forfaitaire de nettoyage", "ft"],
];

function buildXlsxSpec(): { rows: ExpectedRow[]; aoa: unknown[][]; merges: XLSX.Range[] } {
  const random = seeded(2026);
  const rows: ExpectedRow[] = [];
  const aoa: unknown[][] = [];
  const merges: XLSX.Range[] = [];
  aoa.push(["DPGF - Lot 02 Gros œuvre - Résidence Les Tilleuls"]);
  merges.push({ s: { r: 0, c: 0 }, e: { r: 0, c: 5 } });
  rows.push({ kind: "note", number: null, description: "DPGF - Lot 02 Gros œuvre - Résidence Les Tilleuls", unit: null, quantity: null });
  aoa.push([]);
  aoa.push(["N°", "Désignation des ouvrages", "U", "Qté", "PU HT", "Montant HT"]);
  let itemCursor = 0;
  XLSX_SECTIONS.forEach((section, s) => {
    const sectionNumber = `${s + 1}`;
    aoa.push([sectionNumber, section]);
    merges.push({ s: { r: aoa.length - 1, c: 1 }, e: { r: aoa.length - 1, c: 5 } });
    rows.push({ kind: "section", number: sectionNumber, description: section, unit: null, quantity: null });
    XLSX_SUBSECTIONS.forEach((subsection, t) => {
      const subNumber = `${sectionNumber}.${t + 1}`;
      aoa.push([subNumber, `${subsection} ${section.toLowerCase()}`]);
      merges.push({ s: { r: aoa.length - 1, c: 1 }, e: { r: aoa.length - 1, c: 5 } });
      rows.push({ kind: "section", number: subNumber, description: `${subsection} ${section.toLowerCase()}`, unit: null, quantity: null });
      for (let i = 0; i < 6; i += 1) {
        const [label, unit] = XLSX_ITEMS[itemCursor % XLSX_ITEMS.length];
        itemCursor += 1;
        const quantity = Math.round((1 + random() * 400) * (unit === "U" || unit === "ens" || unit === "ft" ? 1 : 100)) / (unit === "U" || unit === "ens" || unit === "ft" ? 1 : 100);
        const number = `${subNumber}.${i + 1}`;
        aoa.push([number, label, unit, quantity]);
        rows.push({ kind: "item", number, description: label, unit, quantity });
      }
    });
    aoa.push(["", `Sous-total ${sectionNumber}`]);
    rows.push({ kind: "subtotal", number: null, description: `Sous-total ${sectionNumber}`, unit: null, quantity: null });
    aoa.push(["", `Les ouvrages du chapitre ${sectionNumber} comprennent toutes sujétions de mise en œuvre.`]);
    rows.push({ kind: "note", number: null, description: `Les ouvrages du chapitre ${sectionNumber} comprennent toutes sujétions de mise en œuvre.`, unit: null, quantity: null });
  });
  return { rows, aoa, merges };
}

// ── native PDF: DQE étanchéité ───────────────────────────────────────────────

type PdfRow = { number: string; description: string; unit: string; quantity: string; continuation?: string };

const DQE_ROWS: PdfRow[] = [
  { number: "1", description: "TRAVAUX PRÉPARATOIRES", unit: "", quantity: "" },
  { number: "1.1", description: "Nettoyage du support existant", unit: "m²", quantity: "1 250,00" },
  { number: "1.2", description: "Dépose de l'ancienne étanchéité", unit: "m²", quantity: "1 180,50" },
  { number: "1.3", description: "Évacuation des gravats", unit: "ens", quantity: "1" },
  { number: "2", description: "ÉTANCHÉITÉ TOITURE TERRASSE", unit: "", quantity: "" },
  { number: "2.1", description: "Pare-vapeur bitumineux soudé", unit: "m²", quantity: "1 180,50" },
  { number: "2.2", description: "Isolant PIR 120 mm", unit: "m²", quantity: "1 180,50" },
  { number: "2.3", description: "Membrane bicouche élastomère", unit: "m²", quantity: "1 180,50", continuation: "avec autoprotection minérale ardoisée" },
  { number: "2.4", description: "Relevés d'étanchéité h = 20 cm", unit: "ml", quantity: "245,30" },
  { number: "2.5", description: "Naissances d'eaux pluviales", unit: "U", quantity: "8" },
  { number: "2.6", description: "Trop-pleins", unit: "U", quantity: "4" },
  { number: "2.7", description: "Couvertines aluminium", unit: "ml", quantity: "245,30" },
  { number: "3", description: "PROTECTION ET ACCESSOIRES", unit: "", quantity: "" },
  { number: "3.1", description: "Dalles sur plots en circulation", unit: "m²", quantity: "86,40" },
  { number: "3.2", description: "Gravillons roulés 4 cm", unit: "m²", quantity: "1 094,10" },
  { number: "3.3", description: "Ligne de vie horizontale", unit: "ml", quantity: "62" },
  { number: "3.4", description: "Crosses de passage de câbles", unit: "U", quantity: "6" },
  { number: "3.5", description: "Trappe d'accès 1,00 x 1,00 m", unit: "U", quantity: "1" },
  { number: "4", description: "ESSAIS ET RÉCEPTION", unit: "", quantity: "" },
  { number: "4.1", description: "Essai d'étanchéité par mise en eau", unit: "ens", quantity: "1" },
  { number: "4.2", description: "Dossier des ouvrages exécutés", unit: "ens", quantity: "1" },
  { number: "4.3", description: "Garantie décennale attestation", unit: "ens", quantity: "1" },
  { number: "5", description: "OPTIONS", unit: "", quantity: "" },
  { number: "5.1", description: "Végétalisation extensive", unit: "m²", quantity: "320,00" },
  { number: "5.2", description: "Panneaux photovoltaïques supports", unit: "U", quantity: "24" },
  { number: "5.3", description: "Garde-corps autoportants", unit: "ml", quantity: "48,50" },
];

const pdfStyles = StyleSheet.create({
  page: { paddingTop: 40, paddingHorizontal: 36, paddingBottom: 50, fontSize: 9, fontFamily: "Helvetica" },
  pageHeader: { position: "absolute", top: 14, left: 36, fontSize: 9 },
  footer: { position: "absolute", bottom: 20, left: 260, fontSize: 8 },
  row: { flexDirection: "row", height: 16, alignItems: "center" },
  number: { width: 50 },
  description: { width: 330 },
  unit: { width: 50 },
  quantity: { width: 70, textAlign: "right" },
});

function pdfRow(cells: [string, string, string, string], key: string, bold = false) {
  const style = bold ? { fontFamily: "Helvetica-Bold" } : {};
  return h(
    View,
    { key, style: pdfStyles.row },
    h(Text, { style: [pdfStyles.number, style] }, cells[0]),
    h(Text, { style: [pdfStyles.description, style] }, cells[1]),
    h(Text, { style: [pdfStyles.unit, style] }, cells[2]),
    h(Text, { style: [pdfStyles.quantity, style] }, cells[3])
  );
}

function dqeExpected(): ExpectedRow[] {
  return DQE_ROWS.map((row) => ({
    kind: row.quantity ? "item" : "section",
    number: row.number,
    description: row.continuation ? `${row.description} ${row.continuation}` : row.description,
    unit: row.unit || null,
    quantity: row.quantity ? Number(row.quantity.replace(/\s/g, "").replace(",", ".")) : null,
  }));
}

async function buildDqePdf(): Promise<Buffer> {
  const pages = [DQE_ROWS.slice(0, 13), DQE_ROWS.slice(13)];
  const document = h(
    Document,
    null,
    ...pages.map((rows, pageIndex) =>
      h(
        Page,
        { key: `p${pageIndex}`, size: "A4", style: pdfStyles.page },
        h(Text, { style: pdfStyles.pageHeader }, "DQE - LOT 05 ETANCHEITE - Résidence Les Tilleuls"),
        pdfRow(["N°", "Désignation", "Unité", "Quantité"], "header", true),
        ...rows.flatMap((row, index) => [
          // A wrapped item prints its unit and quantity on its LAST line (M04 B3 rule: a continuation line joins
          // the previous row while that row has no quantity yet).
          ...(row.continuation
            ? [pdfRow([row.number, row.description, "", ""], `r${index}`), pdfRow(["", row.continuation, row.unit, row.quantity], `c${index}`)]
            : [pdfRow([row.number, row.description, row.unit, row.quantity], `r${index}`, !row.quantity)]),
        ]),
        h(Text, { style: pdfStyles.footer }, `Page ${pageIndex + 1} / 2`)
      )
    )
  );
  return renderToBuffer(document as unknown as React.ReactElement<DocumentProps>);
}

// ── DOCX: bordereau ──────────────────────────────────────────────────────────

const DOCX_PARAGRAPHS_BEFORE = ["BORDEREAU DES PRIX UNITAIRES", "Lot 03 - Menuiseries intérieures"];
const DOCX_TABLE: Array<[string, string, string, string]> = [
  ["3", "MENUISERIES INTÉRIEURES", "", ""],
  ["3.1", "Portes isoplanes 83 x 204", "U", "24"],
  ["3.2", "Portes coupe-feu EI 30", "U", "6"],
  ["3.3", "Blocs-portes de placard coulissants", "U", "12"],
  ["3.4", "Plinthes bois à peindre", "ml", "412,50"],
  ["4", "AGENCEMENTS", "", ""],
  ["4.1", "Plans de travail stratifiés", "ml", "18,60"],
  ["4.2", "Étagères mélaminées", "m²", "22,40"],
  ["4.3", "Trappes de visite gaines techniques", "U", "9"],
  ["", "Quincaillerie comprise dans les prix unitaires", "", ""],
  ["", "Sous-total lot 03", "", ""],
];
const DOCX_PARAGRAPH_AFTER = "Fin du bordereau";

function docxExpected(): ExpectedRow[] {
  const toRow = ([number, description, unit, quantity]: [string, string, string, string]): ExpectedRow => ({
    kind: /^sous-total/i.test(description) ? "subtotal" : quantity ? "item" : number ? "section" : "note",
    number: number || null,
    description,
    unit: unit || null,
    quantity: quantity ? Number(quantity.replace(",", ".")) : null,
  });
  return [
    ...DOCX_PARAGRAPHS_BEFORE.map((text) => ({ kind: "note" as const, number: null, description: text, unit: null, quantity: null })),
    ...DOCX_TABLE.map(toRow),
    { kind: "note", number: null, description: DOCX_PARAGRAPH_AFTER, unit: null, quantity: null },
  ];
}

function xmlEscape(text: string): string {
  return text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
}

async function buildDocx(): Promise<Buffer> {
  const paragraph = (text: string) => `<w:p><w:r><w:t xml:space="preserve">${xmlEscape(text)}</w:t></w:r></w:p>`;
  const cell = (text: string) => `<w:tc><w:tcPr><w:tcW w:w="2000" w:type="dxa"/></w:tcPr>${paragraph(text)}</w:tc>`;
  const row = (cells: string[]) => `<w:tr>${cells.map(cell).join("")}</w:tr>`;
  const table = `<w:tbl><w:tblPr><w:tblW w:w="0" w:type="auto"/></w:tblPr>${row(["N°", "Désignation", "Unité", "Quantité"])}${DOCX_TABLE.map((cells) => row(cells)).join("")}</w:tbl>`;
  const body = `${DOCX_PARAGRAPHS_BEFORE.map(paragraph).join("")}${table}${paragraph(DOCX_PARAGRAPH_AFTER)}`;
  const zip = new JSZip();
  zip.file(
    "[Content_Types].xml",
    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/></Types>'
  );
  zip.file(
    "_rels/.rels",
    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/></Relationships>'
  );
  zip.file(
    "word/document.xml",
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body>${body}<w:sectPr/></w:body></w:document>`
  );
  // Fixed dates so the zip bytes are reproducible.
  return zip.generateAsync({ type: "nodebuffer", compression: "DEFLATE", date: new Date("2026-12-01T00:00:00Z") } as JSZip.JSZipGeneratorOptions<"nodebuffer">);
}

// ── scans and photo (rasterised, rotated, noise) ─────────────────────────────

const SCAN_ROWS: PdfRow[] = [
  { number: "1", description: "GROS OEUVRE", unit: "", quantity: "" },
  { number: "1.1", description: "Terrassement general", unit: "m3", quantity: "245,50" },
  { number: "1.2", description: "Semelles filantes", unit: "m3", quantity: "38,20" },
  { number: "1.3", description: "Longrines prefabriquees", unit: "ml", quantity: "96" },
  { number: "1.4", description: "Dallage sur terre plein", unit: "m2", quantity: "412,00" },
  { number: "1.5", description: "Murs en blocs beton", unit: "m2", quantity: "530,75" },
  { number: "1.6", description: "Poteaux beton arme", unit: "U", quantity: "18" },
  { number: "1.7", description: "Poutres beton arme", unit: "ml", quantity: "142,40" },
  { number: "1.8", description: "Linteaux prefabriques", unit: "U", quantity: "36" },
  { number: "1.9", description: "Appuis de fenetres", unit: "U", quantity: "28" },
  { number: "2", description: "CHARPENTE COUVERTURE", unit: "", quantity: "" },
  { number: "2.1", description: "Charpente fermettes", unit: "m2", quantity: "460,00" },
  { number: "2.2", description: "Ecran sous toiture", unit: "m2", quantity: "505,00" },
  { number: "2.3", description: "Tuiles terre cuite", unit: "m2", quantity: "505,00" },
  { number: "2.4", description: "Gouttieres zinc", unit: "ml", quantity: "84,60" },
  { number: "2.5", description: "Descentes eaux pluviales", unit: "U", quantity: "6" },
  { number: "3", description: "CLOISONS DOUBLAGES", unit: "", quantity: "" },
  { number: "3.1", description: "Cloisons plaques de platre", unit: "m2", quantity: "620,30" },
  { number: "3.2", description: "Doublages isolants", unit: "m2", quantity: "388,90" },
  { number: "3.3", description: "Faux plafonds", unit: "m2", quantity: "412,00" },
  { number: "3.4", description: "Bandes et joints", unit: "ens", quantity: "1" },
  { number: "3.5", description: "Trappes de visite", unit: "U", quantity: "12" },
];

const PHOTO_ROWS: PdfRow[] = [
  { number: "4", description: "PEINTURE", unit: "", quantity: "" },
  { number: "4.1", description: "Impression des murs", unit: "m2", quantity: "1 240,00" },
  { number: "4.2", description: "Peinture acrylique mate", unit: "m2", quantity: "1 240,00" },
  { number: "4.3", description: "Peinture des plafonds", unit: "m2", quantity: "412,00" },
  { number: "4.4", description: "Lasure des boiseries", unit: "ml", quantity: "318,50" },
  { number: "4.5", description: "Peinture des portes", unit: "U", quantity: "24" },
  { number: "5", description: "SOLS SOUPLES", unit: "", quantity: "" },
  { number: "5.1", description: "Ragreage autolissant", unit: "m2", quantity: "380,00" },
  { number: "5.2", description: "Revetement vinyle", unit: "m2", quantity: "380,00" },
  { number: "5.3", description: "Plinthes assorties", unit: "ml", quantity: "290,00" },
  { number: "5.4", description: "Barres de seuil", unit: "U", quantity: "18" },
];

const scanStyles = StyleSheet.create({
  page: { padding: 50, fontSize: 12, fontFamily: "Helvetica" },
  row: { flexDirection: "row", height: 24, alignItems: "center" },
  number: { width: 50 },
  description: { width: 270 },
  unit: { width: 60 },
  quantity: { width: 90, textAlign: "right" },
  title: { fontSize: 14, marginBottom: 12 },
});

function scanRow(cells: [string, string, string, string], key: string) {
  return h(
    View,
    { key, style: scanStyles.row },
    h(Text, { style: scanStyles.number }, cells[0]),
    h(Text, { style: scanStyles.description }, cells[1]),
    h(Text, { style: scanStyles.unit }, cells[2]),
    h(Text, { style: scanStyles.quantity }, cells[3])
  );
}

async function renderPages(pages: PdfRow[][], title: string): Promise<Buffer> {
  const document = h(
    Document,
    null,
    ...pages.map((rows, pageIndex) =>
      h(
        Page,
        { key: `p${pageIndex}`, size: "A4", style: scanStyles.page },
        pageIndex === 0 ? h(Text, { style: scanStyles.title }, title) : null,
        scanRow(["N°", "Designation", "Unite", "Quantite"], "header"),
        ...rows.map((row, index) => scanRow([row.number, row.description, row.unit, row.quantity], `r${index}`))
      )
    )
  );
  return renderToBuffer(document as unknown as React.ReactElement<DocumentProps>);
}

async function rasterise(pdfBytes: Buffer, dpi: number): Promise<Buffer[]> {
  const document = await pdf(`data:application/pdf;base64,${pdfBytes.toString("base64")}`, { scale: dpi / 72 });
  const images: Buffer[] = [];
  try {
    for (let page = 1; page <= document.length; page += 1) images.push(Buffer.from(await document.getPage(page)));
  } finally {
    await document.destroy();
  }
  return images;
}

/**
 * Image-only PDF (no text layer): every page image is drawn rotated by 1.5° with dust/noise dots, like a scan.
 * (Rotating inside react-pdf made its layout loop forever, so the rotation is applied here.)
 */
async function imagesToScanPdf(images: Buffer[], seed: number): Promise<Buffer> {
  const output = await PDFDocument.create();
  output.setCreationDate(new Date("2026-12-01T00:00:00Z"));
  output.setModificationDate(new Date("2026-12-01T00:00:00Z"));
  const random = seeded(seed);
  for (const image of images) {
    const png = await output.embedPng(image);
    const page = output.addPage([595.28, 841.89]);
    page.drawRectangle({ x: 0, y: 0, width: 595.28, height: 841.89, color: rgb(1, 1, 1) });
    page.drawImage(png, { x: 18, y: -4, width: 575, height: 813, rotate: degrees(1.5) });
    for (let dot = 0; dot < 160; dot += 1) {
      const size = 0.6 + random() * 1.2;
      page.drawRectangle({ x: random() * 590, y: random() * 836, width: size, height: size, color: rgb(0.35, 0.35, 0.35) });
    }
  }
  return Buffer.from(await output.save({ useObjectStreams: false }));
}

function rowsExpected(rows: PdfRow[], title?: string): ExpectedRow[] {
  return [
    ...(title ? [{ kind: "note" as const, number: null, description: title, unit: null, quantity: null }] : []),
    ...rows.map((row) => ({
      kind: (row.quantity ? "item" : "section") as ExpectedRow["kind"],
      number: row.number,
      description: row.description,
      unit: row.unit || null,
      quantity: row.quantity ? Number(row.quantity.replace(/\s/g, "").replace(",", ".")) : null,
    })),
  ];
}

// ── main ─────────────────────────────────────────────────────────────────────

async function write(name: string, bytes: Buffer | string, expected?: ExpectedRow[]) {
  await fs.writeFile(path.join(DIR, name), bytes);
  if (expected) await fs.writeFile(path.join(DIR, `${name}.expected.json`), `${JSON.stringify({ rows: expected }, null, 2)}\n`);
  console.log(`[fixtures] ${name}${expected ? ` (${expected.length} rows)` : ""}`);
}

export async function buildFixtures() {
  await fs.mkdir(DIR, { recursive: true });

  const xlsxSpec = buildXlsxSpec();
  const sheet = XLSX.utils.aoa_to_sheet(xlsxSpec.aoa);
  sheet["!merges"] = xlsxSpec.merges;
  const workbook = XLSX.utils.book_new();
  workbook.Props = { CreatedDate: new Date("2026-12-01T00:00:00Z") };
  XLSX.utils.book_append_sheet(workbook, sheet, "DPGF Lot 02");
  await write("dpgf-gros-oeuvre.xlsx", XLSX.write(workbook, { type: "buffer", bookType: "xlsx", compression: true }) as Buffer, xlsxSpec.rows);

  await write("dqe-etancheite.pdf", await buildDqePdf(), dqeExpected());

  const docxRows = docxExpected();
  await write("bordereau.docx", await buildDocx(), docxRows);
  await fs.mkdir(AI_DIR, { recursive: true });
  await fs.writeFile(
    path.join(AI_DIR, "tender_rows.json"),
    `${JSON.stringify({ rows: docxRows.map((row, index) => ({ sourceLineIndexes: [index], kind: row.kind, number: row.number, description: row.description, unit: row.unit, quantity: row.quantity })) }, null, 2)}\n`
  );
  console.log("[fixtures] ../ai/tender_rows.json");

  const scanTitle = "CCTP - Annexe quantitative";
  await write("cctp-scan.pdf", await imagesToScanPdf(await rasterise(await renderPages([SCAN_ROWS.slice(0, 11), SCAN_ROWS.slice(11)], scanTitle), 300), 7), rowsExpected(SCAN_ROWS, scanTitle));

  const [photo] = await rasterise(await imagesToScanPdf(await rasterise(await renderPages([PHOTO_ROWS], "Releve chantier"), 200), 11), 200);
  await write("photo-boq.png", photo, rowsExpected(PHOTO_ROWS, "Releve chantier"));
}

if (process.argv[1] && /build-fixtures\.ts$/.test(process.argv[1])) {
  buildFixtures().catch((error) => {
    console.error(error);
    process.exit(1);
  });
}
