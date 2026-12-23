/**
 * Client list 23 Dec 2026 §1: the photo of a bordereau as every step sees it: HEIC decoded, camera (EXIF) rotation
 * applied, so the OCR boxes, the screen and the priced PDF share the same upright pixels. Server only.
 */
import { convertHeicToPng, isHeicMimeType } from "@/lib/media/heic";

export async function uprightImage(bytes: Uint8Array, mimeType: string): Promise<{ bytes: Buffer; mimeType: "image/png" | "image/jpeg" }> {
  // Loaded on demand, like every use of sharp (M06 §9).
  const sharp = (await import("sharp")).default;
  const source = isHeicMimeType(mimeType) ? await convertHeicToPng(bytes) : Buffer.from(bytes);
  const { format, orientation } = await sharp(source).metadata();
  if (format === "png" && (orientation ?? 1) === 1) return { bytes: source, mimeType: "image/png" };
  if (format === "jpeg" && (orientation ?? 1) === 1) return { bytes: source, mimeType: "image/jpeg" };
  const rotated = sharp(source).rotate();
  return format === "jpeg" ? { bytes: await rotated.jpeg({ quality: 92 }).toBuffer(), mimeType: "image/jpeg" } : { bytes: await rotated.png().toBuffer(), mimeType: "image/png" };
}
