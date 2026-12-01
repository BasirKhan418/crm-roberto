/**
 * M04/B3: scans and photos. PDF pages are rendered at 200 DPI with pdf-to-img, HEIC photos are converted with
 * heic-convert, then ONE tesseract.js worker (fra+eng from the repo root, PSM 6) reads the pages in sequence and is
 * terminated in `finally`. Words keep their bbox and confidence; layout.ts builds lines and columns.
 * sourceRef {page, bbox} in pixels of the rendered page. Server only.
 */
import heicConvert from "heic-convert";
import { pdf } from "pdf-to-img";
import { createWorker, PSM } from "tesseract.js";

import { layoutPages, type PageItems } from "@/lib/tenders/extract/layout";
import type { EngineResult } from "@/lib/tenders/extract/types";

export const OCR_DPI = 200;
export const OCR_LANGUAGES = "fra+eng";

async function toImages(bytes: Uint8Array, mimeType: string): Promise<Buffer[]> {
  if (mimeType === "application/pdf") {
    const document = await pdf(`data:application/pdf;base64,${Buffer.from(bytes).toString("base64")}`, { scale: OCR_DPI / 72 });
    const pages: Buffer[] = [];
    try {
      for (let page = 1; page <= document.length; page += 1) pages.push(Buffer.from(await document.getPage(page)));
    } finally {
      await document.destroy();
    }
    return pages;
  }
  if (mimeType === "image/heic") {
    const converted = await heicConvert({ buffer: Buffer.from(bytes), format: "PNG" });
    return [Buffer.from(converted as ArrayBuffer)];
  }
  return [Buffer.from(bytes)];
}

export async function extractOcr(
  bytes: Uint8Array,
  mimeType: string,
  onPage?: (page: number, total: number) => Promise<void> | void
): Promise<EngineResult> {
  const images = await toImages(bytes, mimeType);
  const worker = await createWorker(OCR_LANGUAGES, 1, { langPath: process.cwd(), gzip: false, cacheMethod: "none" });
  const pages: PageItems[] = [];
  const confidences: number[] = [];
  try {
    await worker.setParameters({ tessedit_pageseg_mode: PSM.SINGLE_BLOCK, preserve_interword_spaces: "1", user_defined_dpi: String(OCR_DPI) });
    for (let index = 0; index < images.length; index += 1) {
      const result = await worker.recognize(images[index], {}, { blocks: true, text: false });
      const items = [];
      for (const block of result.data.blocks ?? []) {
        for (const paragraph of block.paragraphs) {
          for (const line of paragraph.lines) {
            for (const word of line.words) {
              if (!word.text.trim()) continue;
              const confidence = Math.max(0, Math.min(1, word.confidence / 100));
              confidences.push(confidence);
              // Words share their tesseract line's top: a slightly rotated scan drifts by tens of pixels across a page.
              items.push({ text: word.text, x: word.bbox.x0, y: line.bbox.y0, width: word.bbox.x1 - word.bbox.x0, height: line.bbox.y1 - line.bbox.y0, confidence });
            }
          }
        }
      }
      pages.push({ page: index + 1, items });
      await onPage?.(index + 1, images.length);
    }
  } finally {
    await worker.terminate();
  }

  const layout = layoutPages(pages);
  return {
    lines: layout.lines,
    columnMap: layout.columns ? { columns: layout.columns } : null,
    removedHeaders: layout.removedHeaders,
    headerDetected: layout.headerDetected,
    ocrMeanConfidence: confidences.length ? Math.round((confidences.reduce((sum, value) => sum + value, 0) / confidences.length) * 1000) / 1000 : null,
    method: ["ocr"],
  };
}
