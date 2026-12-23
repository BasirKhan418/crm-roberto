import { degrees, PDFDocument, StandardFonts } from "pdf-lib";

/**
 * Client list 23 Dec 2026 §1: a bill of quantities of 16 articles WITHOUT price columns (number, designation, unit,
 * quantity), like the one the client priced and got back empty. `rotated`: a landscape sheet saved as a portrait page
 * turned by 90°, as some scanners and CAD exports do.
 */
export const PLAIN_BOQ_COUNT = 16;

export async function buildPlainBoq({ rotated = false }: { rotated?: boolean } = {}): Promise<Uint8Array> {
  const pdf = await PDFDocument.create();
  const font = await pdf.embedFont(StandardFonts.Helvetica);
  const [width, height] = rotated ? [842, 595] : [595, 842];
  const page = pdf.addPage([595, 842]);
  if (rotated) page.setRotation(degrees(90));
  const text = (value: string, x: number, top: number) => {
    // Displayed position (x, top) → position on the stored page.
    if (rotated) page.drawText(value, { x: top, y: x, size: 10, font, rotate: degrees(90) });
    else page.drawText(value, { x, y: height - top, size: 10, font });
  };
  const right = width - 40;
  text("BORDEREAU DE QUANTITES - LOT 03 GROS OEUVRE", 40, 40);
  text("N°", 40, 80);
  text("Désignation", 90, 80);
  text("Unité", right - 130, 80);
  text("Quantité", right - 50, 80);
  for (let index = 1; index <= PLAIN_BOQ_COUNT; index += 1) {
    const top = 80 + index * 24;
    text(`1.${index}`, 40, top);
    text(`Fourniture et pose ouvrage ${index}`, 90, top);
    text("m2", right - 130, top);
    text(String(index * 10), right - 50, top);
  }
  return pdf.save();
}
