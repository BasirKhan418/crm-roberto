/**
 * Client report 27 Dec 2026 P1-03: a GENERATED bordereau whose fill-in fields are announced by their label only (the
 * client's file is not available). What follows « P.u.e.t.l. : », « Marque et produit proposé … : », « A REPORTER : »,
 * « REPORT : » and « TOTAL CHAPITRE 8 : » is one of: nothing (`blank`), dots on the next line (`nextline`), a drawn
 * dotted line (`vector`), dots separated by spaces (`spaced`). 2 pages, positions 8.4 to 8.7, 40 m2 each; both pages
 * print the quantity lines at the same heights, like a page header.
 */
import { PDFDocument, rgb, StandardFonts } from "pdf-lib";

export const LABEL_MODES = ["blank", "nextline", "vector", "spaced"] as const;
export type LabelMode = (typeof LABEL_MODES)[number];

/** Sentences printed under the title of the chapter (`intro`): the screens show them together (report of 28 Dec 2026). */
export const LABEL_INTRO = [
  "Les travaux comprennent la fourniture et la pose de tous les matériaux.",
  "L'entrepreneur vérifie les supports avant de commencer.",
  "Les prix s'entendent hors taxes, transport et déchets compris.",
] as const;

export async function buildLabelBordereau(mode: LabelMode, options: { intro?: boolean } = {}): Promise<Buffer> {
  const document = await PDFDocument.create();
  const font = await document.embedFont(StandardFonts.Helvetica);
  const dots = ".".repeat(22);
  for (const [index, numbers] of [["8.4", "8.5"], ["8.6", "8.7"]].entries()) {
    const page = document.addPage([595.28, 841.89]);
    let y = 790;
    const write = (text: string, x: number) => page.drawText(text, { x, y, size: 9, font });
    const leader = (from: number, to: number) => {
      if (mode === "vector") page.drawLine({ start: { x: from, y: y - 1 }, end: { x: to, y: y - 1 }, thickness: 0.5, dashArray: [1, 2], color: rgb(0, 0, 0) });
      if (mode === "spaced") write(". ".repeat(Math.floor((to - from) / 5)).trim(), from);
    };
    const field = (label: string, from: number) => {
      write(label, 85);
      if (mode === "nextline") {
        y -= 13;
        write(".".repeat(80), 85);
      } else leader(from, 480);
    };
    if (index === 0) {
      write("8", 45);
      write("ETANCHEITE", 85);
      for (const sentence of options.intro ? LABEL_INTRO : []) {
        y -= 14;
        write(sentence, 85);
      }
    } else {
      write("REPORT :", 360);
      leader(500, 560);
    }
    y -= 20;
    for (const number of numbers) {
      const datasheet = number > "8.5";
      write(number, 45);
      write(`Pare-vapeur bitumineux ${number}`, 85);
      y -= 14;
      write("Le prix comprend le primaire et les remontées.", 85);
      y -= 14;
      field(datasheet ? "Marque et produit proposé (fiche technique à joindre) :" : "Marque et produit proposé :", datasheet ? 320 : 205);
      y -= 14;
      field("P.u.e.t.l. :", 135);
      y -= 16;
      write("m2", 330);
      write("40", 370);
      write(dots, 420);
      write(dots, 500);
      y -= 30;
    }
    y = 90;
    write(index === 0 ? "A REPORTER :" : "TOTAL CHAPITRE 8 :", 360);
    leader(500, 560);
  }
  return Buffer.from(await document.save());
}
