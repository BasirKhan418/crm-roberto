/**
 * Client report 24 Dec 2026 P1-02 / P1-03: a GENERATED test copy of the client's bordereau (chapter 8, 4 pages numbered
 * 29 to 32, 7 positions). The client's own file is not available: the layout follows its description in the report —
 *  - a position starts with its number and its title, goes on with « Le prix comprend… » / « Y compris… » paragraphs,
 *    « Marque et produit proposé : …… » and ENDS with the line « m2  36  ……  …… », on the next page when it is long;
 *  - « A REPORTER » (without accent) at the bottom, « REPORT » and « *** Suivi pos. 8.2 *** » at the top of a page;
 *  - « P.u.e.t.l. : …… » (price in words) next to the quantity line, separator lines made of dots only.
 * Quantities and prices are the report's: 120 / 36 / 15 / 40 / 40 / 50 / 50 and 45 / 62 / 48 / 38,50 / 14 / 32 / 28,50.
 * Variants: `header` prints the column titles; `glued` writes unit, quantity and dots as one text run; `wordsLast` puts
 * P.u.e.t.l. under the quantity line; `chapter` renumbers everything (nothing may depend on « 8. »).
 * Run: npx tsx tests/fixtures/tenders/build-bordereau-client.ts
 */
import { promises as fs } from "fs";
import path from "path";

import { PDFDocument, rgb, StandardFonts, type PDFFont, type PDFPage } from "pdf-lib";

export const CLIENT_BORDEREAU_FILE = "bordereau-client-chapitre-8.pdf";

export type ClientBordereauOptions = { header?: boolean; glued?: boolean; wordsLast?: boolean; chapter?: number };

export type ClientPosition = { index: number; title: string[]; before: string[]; after?: string[]; product: boolean; unit: string; quantity: number; price: number; description: string };

/** `before`: text on the page of the title; `after`: text on the next page, before the quantity line. */
const POSITIONS: Array<Omit<ClientPosition, "description">> = [
  {
    index: 1,
    title: ["Etanchéité bicouche en lés de bitume élastomère sur toiture", "plate du bâtiment principal"],
    before: ["Le prix comprend la préparation du support, le primaire d'accrochage,", "les deux couches soudées et les recouvrements.", "Y compris toutes les sujétions de mise en oeuvre et les raccords."],
    product: true,
    unit: "m2",
    quantity: 120,
    price: 4500,
  },
  {
    index: 2,
    title: ["Isolation thermique en panneaux PIR 140 mm"],
    before: ["Le prix comprend les découpes, les chutes et la fixation mécanique", "des panneaux posés à joints décalés sur deux couches."],
    after: ["Y compris le traitement des points singuliers et des émergences.", "La fiche technique du produit est à joindre à l'offre."],
    product: true,
    unit: "m2",
    quantity: 36,
    price: 6200,
  },
  { index: 3, title: ["Relevés d'étanchéité sur acrotères"], before: ["Le prix comprend les bandes de renfort et la protection en tête."], product: false, unit: "m2", quantity: 15, price: 4800 },
  {
    index: 4,
    title: ["Protection par gravier roulé lavé 16/32"],
    before: ["Le prix comprend la fourniture, le levage et l'épandage", "sur une épaisseur minimale de 5 cm."],
    after: ["Y compris la natte de protection sous le gravier."],
    product: false,
    unit: "m2",
    quantity: 40,
    price: 3850,
  },
  { index: 5, title: ["Pare-vapeur bitumineux"], before: ["Le prix comprend le primaire et les remontées périphériques."], product: true, unit: "m2", quantity: 40, price: 1400 },
  { index: 6, title: ["Bande de solin en aluminium"], before: ["Le prix comprend la fixation et le joint d'étanchéité."], product: true, unit: "ml", quantity: 50, price: 3200 },
  {
    index: 7,
    title: ["Couvre-mur en aluminium laqué"],
    before: ["Le prix comprend les pattes de fixation et les éclisses."],
    after: ["Y compris les angles et les abouts."],
    product: true,
    unit: "ml",
    quantity: 50,
    price: 2850,
  },
];

export const CLIENT_POSITIONS: ClientPosition[] = POSITIONS.map((position) => ({ ...position, description: [...position.title, ...position.before, ...(position.after ?? [])].join(" ") }));

/** Pages: positions whose quantity line is printed there (« > »: starts here, ends on the next page). */
const LAYOUT: string[][] = [["1", "2>"], ["<2", "3", "4>"], ["<4", "5", "6", "7>"], ["<7"]];
export const CLIENT_CARRY = [540000, 835200, 1205200];
export const CLIENT_TOTAL = 1347700;

const DOTS = ".".repeat(22);
const LONG_DOTS = ".".repeat(70);
const X = { number: 45, text: 85, unit: 330, quantity: 370, price: 420, total: 500 };

export async function buildClientBordereau(options: ClientBordereauOptions = {}): Promise<Buffer> {
  const chapter = options.chapter ?? 8;
  const document = await PDFDocument.create();
  document.setCreationDate(new Date("2026-12-24T00:00:00Z"));
  document.setModificationDate(new Date("2026-12-24T00:00:00Z"));
  const font = await document.embedFont(StandardFonts.Helvetica);
  const bold = await document.embedFont(StandardFonts.HelveticaBold);
  const total = LAYOUT.length;
  for (const [pageIndex, entries] of LAYOUT.entries()) {
    const page = document.addPage([595.28, 841.89]);
    let y = 800;
    const write = (text: string, x: number, face: PDFFont = font, size = 9) => page.drawText(text, { x, y, size, font: face, color: rgb(0, 0, 0) });
    const line = (gap = 13) => {
      y -= gap;
    };
    write("Résidence Beaulieu - Travaux de toiture", X.number, font, 8);
    write("Cahier des charges - Bordereau", 420, font, 8);
    line(26);
    if (options.header) {
      write("Pos.", X.number, bold);
      write("Désignation", X.text, bold);
      write("Unité", X.unit, bold);
      write("Quantité", X.quantity, bold);
      write("Prix unitaire", X.price, bold);
      write("Montant", X.total, bold);
      line(20);
    }
    if (pageIndex === 0) {
      write(String(chapter), X.number, bold, 10);
      write("ETANCHEITE", X.text, bold, 10);
      line(20);
    } else {
      write("REPORT", X.price - 60, bold);
      write(DOTS, X.total);
      line(20);
    }
    const ending = (position: ClientPosition) => {
      const words = () => {
        write("P.u.e.t.l.", X.text);
        write(LONG_DOTS, X.text + 50);
        line(16);
      };
      if (!options.wordsLast) words();
      if (options.glued) write(`${position.unit} ${position.quantity} ${DOTS} ${DOTS}`, X.unit);
      else {
        write(position.unit, X.unit);
        write(String(position.quantity), X.quantity);
        write(DOTS, X.price);
        write(DOTS, X.total);
      }
      line(16);
      if (options.wordsLast) words();
      line(12);
    };
    const product = () => {
      write(`Marque et produit proposé : ${".".repeat(40)}`, X.text);
      line();
    };
    for (const entry of entries) {
      const position = CLIENT_POSITIONS[Number(entry.replace(/[<>]/g, "")) - 1];
      const starts = !entry.startsWith("<");
      const ends = !entry.endsWith(">");
      const number = `${chapter}.${position.index}`;
      if (starts) {
        write(number, X.number, bold);
        for (const text of position.title) {
          write(text, X.text, bold);
          line();
        }
        line(4);
        for (const text of position.before) {
          write(text, X.text);
          line();
        }
        line(4);
      } else {
        write(`*** Suivi pos. ${number} ***`, X.text);
        line(18);
        for (const text of position.after ?? []) {
          write(text, X.text);
          line();
        }
        line(4);
      }
      if (ends) {
        if (position.product) product();
        ending(position);
      }
    }
    y = 90;
    if (pageIndex < total - 1) {
      write("A REPORTER", X.price - 60, bold);
      write(DOTS, X.total);
    } else {
      write("TOTAL", X.price - 60, bold);
      write(DOTS, X.total);
    }
    y = 40;
    write(`Page ${29 + pageIndex}`, 280, font, 8);
    void (page as PDFPage);
  }
  return Buffer.from(await document.save());
}

async function main() {
  const file = path.join(process.cwd(), "tests", "fixtures", "tenders", CLIENT_BORDEREAU_FILE);
  await fs.writeFile(file, await buildClientBordereau());
  console.log("written", file);
}

if (process.argv[1]?.endsWith("build-bordereau-client.ts")) void main();
