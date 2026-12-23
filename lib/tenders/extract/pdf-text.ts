/**
 * M04/B3: PDF with a text layer. pdfjs getTextContent per page (page order), items placed top-left, grouped into
 * lines and columns by lib/tenders/extract/layout.ts; repeated page headers/footers removed. sourceRef {page, bbox}
 * in PDF points. Server only.
 */
import { layoutPages, type PageItems } from "@/lib/tenders/extract/layout";
import type { EngineResult } from "@/lib/tenders/extract/types";
import { loadPdfDocument } from "@/lib/tenders/pdfjs";

export async function readPdfTextItems(bytes: Uint8Array, onPage?: (page: number, total: number) => Promise<void> | void): Promise<PageItems[]> {
  const document = await loadPdfDocument(bytes);
  try {
    const pages: PageItems[] = [];
    for (let pageNumber = 1; pageNumber <= document.numPages; pageNumber += 1) {
      const page = await document.getPage(pageNumber);
      const viewport = page.getViewport({ scale: 1 });
      const content = await page.getTextContent();
      const items = [];
      for (const item of content.items) {
        if (!("str" in item) || !item.str) continue;
        const [, , c, d, e, f] = item.transform as number[];
        const height = item.height || Math.hypot(c, d) || 10;
        // As displayed: a page stored rotated, or cropped, is read the way the user sees it (client list 23 Dec 2026 §1).
        const [x, baseline] = viewport.convertToViewportPoint(e, f) as [number, number];
        items.push({ text: item.str, x, y: baseline - height, width: item.width, height });
      }
      pages.push({ page: pageNumber, items, width: viewport.width, height: viewport.height });
      page.cleanup();
      await onPage?.(pageNumber, document.numPages);
    }
    return pages;
  } finally {
    await document.destroy();
  }
}

export async function extractPdfText(bytes: Uint8Array, onPage?: (page: number, total: number) => Promise<void> | void): Promise<EngineResult> {
  const pages = await readPdfTextItems(bytes, onPage);
  const layout = layoutPages(pages);
  return {
    lines: layout.lines,
    columnMap: layout.columns ? { columns: layout.columns } : null,
    removedHeaders: layout.removedHeaders,
    headerDetected: layout.headerDetected,
    ocrMeanConfidence: null,
    method: ["native_pdf"],
    // Client spec 21 Dec 2026 §2.3: page sizes for the price zones (PDF points).
    pages: pages.map((page) => ({ page: page.page, width: page.width ?? 595.28, height: page.height ?? 841.89 })),
  };
}
