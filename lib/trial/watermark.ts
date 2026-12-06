/**
 * The DEMO / TEST watermark of documents generated during the free trial. Drawn INTO every page's content (not an
 * annotation or a layer a viewer can switch off): a large diagonal text across the page plus a red band at the top
 * and the bottom. The document metadata says so too.
 */
import { degrees, PDFDocument, rgb, StandardFonts } from "pdf-lib";

import { isTestInvoiceNumber } from "@/lib/trial/config";

export const TRIAL_WATERMARK_TEXT = "DEMO / TEST — NOT FOR COMMERCIAL USE";

/** Watermarks the PDF of a TEST-numbered invoice (reminders, formal notices, payment orders…); others unchanged. */
export async function watermarkTestInvoicePdf(invoiceNumber: string | null | undefined, pdf: Buffer): Promise<Buffer> {
  return isTestInvoiceNumber(invoiceNumber) ? applyTrialWatermark(pdf) : pdf;
}

export async function applyTrialWatermark(pdf: Buffer | Uint8Array): Promise<Buffer> {
  const document = await PDFDocument.load(pdf, { updateMetadata: false });
  const font = await document.embedFont(StandardFonts.HelveticaBold);
  for (const page of document.getPages()) {
    const { width, height } = page.getSize();
    // Diagonal text, sized to fit the page diagonal.
    const diagonal = Math.sqrt(width * width + height * height);
    const size = Math.max(18, Math.min(54, (diagonal * 0.8) / font.widthOfTextAtSize(TRIAL_WATERMARK_TEXT, 1)));
    const textWidth = font.widthOfTextAtSize(TRIAL_WATERMARK_TEXT, size);
    const angle = Math.atan2(height, width);
    const x = width / 2 - (Math.cos(angle) * textWidth) / 2 + (Math.sin(angle) * size) / 3;
    const y = height / 2 - (Math.sin(angle) * textWidth) / 2 - (Math.cos(angle) * size) / 3;
    page.drawText(TRIAL_WATERMARK_TEXT, { x, y, size, font, color: rgb(0.86, 0.15, 0.15), opacity: 0.22, rotate: degrees((angle * 180) / Math.PI) });
    // Top and bottom bands.
    const bandSize = 8;
    const bandWidth = font.widthOfTextAtSize(TRIAL_WATERMARK_TEXT, bandSize);
    for (const bandY of [height - 14, 4]) {
      page.drawRectangle({ x: 0, y: bandY - 3, width, height: bandSize + 6, color: rgb(0.86, 0.15, 0.15), opacity: 0.9 });
      page.drawText(TRIAL_WATERMARK_TEXT, { x: (width - bandWidth) / 2, y: bandY, size: bandSize, font, color: rgb(1, 1, 1) });
    }
  }
  document.setKeywords(["DEMO", "TEST", "NOT FOR COMMERCIAL USE"]);
  document.setSubject(TRIAL_WATERMARK_TEXT);
  return Buffer.from(await document.save());
}
