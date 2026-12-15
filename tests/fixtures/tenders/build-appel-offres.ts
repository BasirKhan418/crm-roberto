/**
 * Test report v3 (C11, I14): a Word tender shaped like the tester's "Appel d'offre test.docx": a title, a
 * "Maître d'ouvrage / Adresse / Projet" paragraph with line breaks, "1. Détail des prestations et prix" with a
 * table (Désignation · Qté · Unité · Prix unit. HT · Total HT), then "2. Récapitulatif financier" and
 * "3. Conditions commerciales" as paragraphs. Run: npx tsx tests/fixtures/tenders/build-appel-offres.ts
 */
import { promises as fs } from "fs";
import path from "path";

import JSZip from "jszip";

export const APPEL_OFFRES_FILE = "appel-offres-extension.docx";

export const APPEL_OFFRES_ITEMS: Array<[string, string, string, string, string]> = [
  ["Installation du chantier", "1", "Forfait", "850 €", "850 €"],
  ["Terrassement", "30", "m³", "45 €", "1 350 €"],
  ["Évacuation des terres", "2", "Camions", "350 €", "700 €"],
  ["Béton de fondation", "8", "m³", "180 €", "1 440 €"],
  ["Acier de ferraillage", "450", "kg", "2,20 €", "990 €"],
  ["Dalle en béton armé", "30", "m²", "110 €", "3 300 €"],
  ["Fenêtres PVC double vitrage", "2", "Pièce", "650 €", "1 300 €"],
];

/** Sum of the totals above (euros). */
export const APPEL_OFFRES_TOTAL_HT = 9930;

function xmlEscape(text: string): string {
  return text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
}

export async function buildAppelOffresDocx(): Promise<Buffer> {
  const run = (text: string) => `<w:r><w:t xml:space="preserve">${xmlEscape(text)}</w:t></w:r>`;
  const paragraph = (...lines: string[]) => `<w:p>${lines.map((line, index) => `${index > 0 ? "<w:r><w:br/></w:r>" : ""}${run(line)}`).join("")}</w:p>`;
  const cell = (text: string) => `<w:tc><w:tcPr><w:tcW w:w="1800" w:type="dxa"/></w:tcPr>${paragraph(text)}</w:tc>`;
  const row = (cells: string[]) => `<w:tr>${cells.map(cell).join("")}</w:tr>`;
  const table = `<w:tbl><w:tblPr><w:tblW w:w="0" w:type="auto"/></w:tblPr>${row(["Désignation", "Qté", "Unité", "Prix unit. HT", "Total HT"])}${APPEL_OFFRES_ITEMS.map((cells) => row(cells)).join("")}</w:tbl>`;
  const body = [
    paragraph("Appel d'offres – Extension de maison de 30 m²"),
    paragraph("Maître d'ouvrage : Jean Dupont", "Adresse : Esch-sur-Alzette Luxembourg", "Projet : Extension de maison individuelle de 30 m²"),
    paragraph("1. Détail des prestations et prix"),
    table,
    paragraph("2. Récapitulatif financier"),
    paragraph("Total HT 9 930,00 €"),
    paragraph("TVA indicative (17 %) 1 688,10 €"),
    paragraph("TOTAL TTC 11 618,10 €"),
    paragraph("3. Conditions commerciales"),
    paragraph("Validité de l'offre : 30 jours."),
    paragraph("Délai estimé : 3 à 5 mois."),
    paragraph("Paiement : 30 % à la commande, 40 % en cours de chantier et 30 % à la réception."),
    paragraph("Début prévisionnel : mars 2027."),
    paragraph("Livraison souhaitée : juillet 2027."),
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
  zip.file(
    "word/document.xml",
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body>${body}<w:sectPr/></w:body></w:document>`
  );
  return zip.generateAsync({ type: "nodebuffer", compression: "DEFLATE", date: new Date("2026-12-15T00:00:00Z") } as JSZip.JSZipGeneratorOptions<"nodebuffer">);
}

if (process.argv[1] && /build-appel-offres\.ts$/.test(process.argv[1])) {
  buildAppelOffresDocx()
    .then((bytes) => fs.writeFile(path.join(process.cwd(), "tests", "fixtures", "tenders", APPEL_OFFRES_FILE), bytes))
    .then(() => console.log(`[fixtures] ${APPEL_OFFRES_FILE}`))
    .catch((error) => {
      console.error(error);
      process.exit(1);
    });
}
