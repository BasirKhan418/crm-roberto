/**
 * M04: pdfjs-dist in Node (legacy build, no eval, no worker thread; 00-GROUND-RULES pitfall). Server only.
 */
import type { PDFDocumentProxy } from "pdfjs-dist/types/src/display/api";

export async function loadPdfDocument(data: Uint8Array): Promise<PDFDocumentProxy> {
  const pdfjs = await import("pdfjs-dist/legacy/build/pdf.mjs");
  // A copy: pdfjs transfers (detaches) the buffer it is given.
  return pdfjs.getDocument({ data: new Uint8Array(data), isEvalSupported: false, useSystemFonts: false, verbosity: 0 }).promise;
}

/** Visible characters of one page's text layer (whitespace excluded). */
export async function pageTextLength(document: PDFDocumentProxy, pageNumber: number): Promise<number> {
  const page = await document.getPage(pageNumber);
  const content = await page.getTextContent();
  let length = 0;
  for (const item of content.items) {
    if ("str" in item) length += item.str.replace(/\s+/g, "").length;
  }
  page.cleanup();
  return length;
}
