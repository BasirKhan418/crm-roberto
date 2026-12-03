/**
 * M06/B5: the one HEIC/HEIF decoder of the app (iPhone photos), shared by the expense OCR worker, the tender OCR
 * engine (both: HEIC → PNG for tesseract, unchanged behaviour) and the project-media processor (HEIC/HEIF → JPEG
 * before sharp: sharp's prebuilt libvips cannot decode HEVC-compressed HEIF). heic-convert is pure JS/WASM.
 * Server-only. The input buffer is never modified.
 */
import heicConvert from "heic-convert";

export const HEIC_MIME_TYPES = ["image/heic", "image/heif"] as const;

/** True for image/heic and image/heif (case-insensitive). */
export function isHeicMimeType(mimeType: string | null | undefined): boolean {
  return (HEIC_MIME_TYPES as readonly string[]).includes(String(mimeType ?? "").trim().toLowerCase());
}

/** Decodes the primary image of a HEIC/HEIF file into JPEG or PNG bytes. Throws on an undecodable file. */
export async function convertHeic(buffer: Buffer | Uint8Array, format: "JPEG" | "PNG", quality = 0.92): Promise<Buffer> {
  const converted = await heicConvert({ buffer: Buffer.from(buffer), format, ...(format === "JPEG" ? { quality } : {}) });
  return Buffer.from(converted as ArrayBuffer);
}

/** HEIC/HEIF → JPEG (project media: then rotated / resized / re-encoded by sharp). */
export function convertHeicToJpeg(buffer: Buffer | Uint8Array, quality = 0.92): Promise<Buffer> {
  return convertHeic(buffer, "JPEG", quality);
}

/** HEIC/HEIF → PNG (lossless input for OCR: expense drafts, tender scans). */
export function convertHeicToPng(buffer: Buffer | Uint8Array): Promise<Buffer> {
  return convertHeic(buffer, "PNG");
}

/**
 * The expense OCR worker's image normalisation (moved here unchanged from workers/expense-draft-ocr-worker.ts):
 * exactly "image/heic" becomes a PNG; every other type is returned as is (same buffer).
 */
export async function normalizeOcrImage(buffer: Buffer, mimeType: string): Promise<{ buffer: Buffer; mimeType: string }> {
  if (mimeType !== "image/heic") {
    return { buffer, mimeType };
  }
  return { buffer: await convertHeicToPng(buffer), mimeType: "image/png" };
}
