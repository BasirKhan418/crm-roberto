/**
 * M04/B2: server-side inspection of an uploaded tender original: real size + sha256 (never trusted from the
 * client), page count and, for PDFs, whether a text layer exists (pdf_text) or the file is a scan (pdf_scan).
 * A PDF has a text layer when its sampled pages average ≥ 30 visible characters (M04-D6: at most the first
 * TEXT_LAYER_SAMPLE_PAGES pages are sampled so the upload request stays fast; extraction re-reads every page).
 */
import { createHash } from "crypto";
import type { Readable } from "stream";

import { TENDER_MAX_UPLOAD_BYTES, sourceTypeForMime, type TenderSourceType } from "@/lib/tenders/constants";
import { loadPdfDocument, pageTextLength } from "@/lib/tenders/pdfjs";

export const TEXT_LAYER_MIN_CHARS_PER_PAGE = 30;
export const TEXT_LAYER_SAMPLE_PAGES = 5;

export type ReadObjectResult = { ok: true; bytes: Buffer; size: number; sha256: string } | { ok: false; reason: "too_large" };

/** Reads the whole object (≤ the tender limit) and hashes it. */
export async function readAndHash(stream: Readable, maxBytes = TENDER_MAX_UPLOAD_BYTES): Promise<ReadObjectResult> {
  const hash = createHash("sha256");
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of stream) {
    const buffer = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk as Uint8Array);
    size += buffer.length;
    if (size > maxBytes) {
      stream.destroy();
      return { ok: false, reason: "too_large" };
    }
    hash.update(buffer);
    chunks.push(buffer);
  }
  return { ok: true, bytes: Buffer.concat(chunks, size), size, sha256: hash.digest("hex") };
}

export type DetectedSource = { sourceType: TenderSourceType; pageCount: number | null };

/** Source type from the MIME type; PDFs are opened to count pages and look for a text layer. Throws on an unreadable PDF. */
export async function detectTenderSource(mimeType: string, bytes: Uint8Array): Promise<DetectedSource | null> {
  const base = sourceTypeForMime(mimeType);
  if (!base) return null;
  if (base !== "pdf") return { sourceType: base, pageCount: base === "image" ? 1 : null };

  const document = await loadPdfDocument(bytes);
  try {
    const pageCount = document.numPages;
    const sampled = Math.min(pageCount, TEXT_LAYER_SAMPLE_PAGES);
    let characters = 0;
    for (let page = 1; page <= sampled; page += 1) characters += await pageTextLength(document, page);
    const average = sampled > 0 ? characters / sampled : 0;
    return { sourceType: average >= TEXT_LAYER_MIN_CHARS_PER_PAGE ? "pdf_text" : "pdf_scan", pageCount };
  } finally {
    await document.destroy();
  }
}
