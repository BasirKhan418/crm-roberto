/**
 * M04/B3: scans and photos. PDF pages are rendered at 200 DPI with pdf-to-img, HEIC photos are converted with
 * heic-convert (shared lib/media/heic.ts since M06/B5), then ONE tesseract.js worker (fra+eng from the repo root, PSM 6)
 * reads the pages in sequence and is terminated in `finally`. Words keep their bbox and confidence; layout.ts builds
 * lines and columns. sourceRef {page, bbox} in pixels of the rendered page. Server only.
 */
import { pdf } from "pdf-to-img";
import { createWorker, PSM } from "tesseract.js";

import { layoutPages, type PageItems } from "@/lib/tenders/extract/layout";
import type { EngineResult } from "@/lib/tenders/extract/types";
import { uprightImage } from "@/lib/tenders/original-image";

export const OCR_DPI = 200;
export const OCR_LANGUAGES = "fra+eng";

/** Width and height of a PNG or JPEG (header bytes); null when it is neither. */
export function imageSize(bytes: Uint8Array): { width: number; height: number } | null {
  const buffer = Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (buffer.length > 24 && buffer.readUInt32BE(0) === 0x89504e47) return { width: buffer.readUInt32BE(16), height: buffer.readUInt32BE(20) };
  if (buffer.length < 4 || buffer.readUInt16BE(0) !== 0xffd8) return null;
  for (let at = 2; at + 9 < buffer.length; ) {
    if (buffer[at] !== 0xff) return null;
    const marker = buffer[at + 1];
    if (marker === 0xff) {
      at += 1;
      continue;
    }
    if (marker >= 0xc0 && marker <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(marker)) return { width: buffer.readUInt16BE(at + 7), height: buffer.readUInt16BE(at + 5) };
    at += 2 + buffer.readUInt16BE(at + 2);
  }
  return null;
}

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
  return [(await uprightImage(bytes, mimeType)).bytes];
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
    // Client list 23 Dec 2026 §1: page sizes (pixels of the rendered page), to place the prices on scans and photos.
    pages: images.flatMap((image, index) => {
      const size = imageSize(image);
      return size ? [{ page: index + 1, ...size }] : [];
    }),
  };
}
