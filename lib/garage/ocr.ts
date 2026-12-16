/**
 * Garage sector, phase 5 (automotive requirements §19): plain-text OCR of a scan (photo or PDF) for the assisted
 * identification and the document classification. Same engine as the tender import (tesseract.js, fra+eng language
 * files at the repo root, PDF pages rendered with pdf-to-img, HEIC converted). Only the first pages are read. The
 * bytes stay in memory: nothing is stored. Server only.
 */
import { pdf } from "pdf-to-img";
import { createWorker, PSM } from "tesseract.js";

import { convertHeicToPng } from "@/lib/media/heic";

export const GARAGE_OCR_MAX_PAGES = 2;
const OCR_DPI = 200;
/** Phone photos (12 MP and more) are reduced first: enough for printed text, and far quicker to read. */
const OCR_MAX_SIDE = 2400;

async function fitImage(image: Buffer): Promise<Buffer> {
  try {
    // Loaded on demand like everywhere else (native module, never imported at top level).
    const sharp = (await import("sharp")).default;
    return await sharp(image).rotate().resize({ width: OCR_MAX_SIDE, height: OCR_MAX_SIDE, fit: "inside", withoutEnlargement: true }).png().toBuffer();
  } catch {
    return image;
  }
}

async function pagesOf(bytes: Uint8Array, mimeType: string, maxPages: number): Promise<Buffer[]> {
  if (mimeType === "application/pdf") {
    const document = await pdf(`data:application/pdf;base64,${Buffer.from(bytes).toString("base64")}`, { scale: OCR_DPI / 72 });
    const pages: Buffer[] = [];
    try {
      for (let page = 1; page <= Math.min(document.length, maxPages); page += 1) pages.push(Buffer.from(await document.getPage(page)));
    } finally {
      await document.destroy();
    }
    return pages;
  }
  if (mimeType === "image/heic") return [await fitImage(await convertHeicToPng(bytes))];
  return [await fitImage(Buffer.from(bytes))];
}

/** The text of the first pages (lines kept), or "" when nothing is read. */
export async function recognizeScanText(bytes: Uint8Array, mimeType: string, maxPages: number = GARAGE_OCR_MAX_PAGES): Promise<string> {
  const images = await pagesOf(bytes, mimeType, maxPages);
  if (!images.length) return "";
  const worker = await createWorker("fra+eng", 1, { langPath: process.cwd(), gzip: false, cacheMethod: "none" });
  try {
    await worker.setParameters({ tessedit_pageseg_mode: PSM.AUTO, preserve_interword_spaces: "1", user_defined_dpi: String(OCR_DPI) });
    const texts: string[] = [];
    for (const image of images) {
      const result = await worker.recognize(image);
      texts.push(result.data.text ?? "");
    }
    return texts.join("\n").replace(/[ \t]+/g, " ").trim();
  } finally {
    await worker.terminate();
  }
}
