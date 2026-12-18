/**
 * Client report 18 Dec 2026 I13: photos are made lighter in the browser BEFORE they are uploaded (site journal, Photos
 * tab, /field). A phone photo of 12–48 MP weighs 4–15 MB; on a construction site's mobile network that upload often
 * fails or is abandoned, which is one way a photo "disappears". When the browser can decode the image it is drawn at
 * most UPLOAD_MAX_PX on its longest side and re-encoded as JPEG (quality UPLOAD_JPEG_QUALITY); an iPhone HEIC / HEIF
 * becomes a JPEG every browser (and the PDF) can show without the processing worker.
 *
 * The capture date is kept: EXIF DateTimeOriginal when it can be read, else the file's lastModified; it becomes the
 * new file's lastModified, which the upload sends as the capture hint (lib/media/ui-upload.ts captureHint), so the
 * "photos of the day" rule of the journal still works. The GPS position (stored only when the company keeps it) is
 * read from the EXIF block and sent as the location hint. When anything fails (no createImageBitmap, undecodable
 * file, timeout) the ORIGINAL file is uploaded untouched. Client-safe; the pure decisions are unit tested in
 * tests/unit/media/downscale.test.ts.
 */
import { dmsToDegrees, normalizeLocation, parseExifDate } from "@/lib/media/exif";

export const UPLOAD_MAX_PX = 2560;
export const UPLOAD_JPEG_QUALITY = 0.85;
/** A preparation that takes longer than this is abandoned (the original is uploaded). */
export const UPLOAD_PREPARE_TIMEOUT_MS = 20_000;

const RESIZABLE_TYPES = new Set(["image/jpeg", "image/png", "image/webp", "image/heic", "image/heif"]);
const HEIC_TYPES = new Set(["image/heic", "image/heif"]);

export type DownscalePlan = {
  /** Target size in pixels (aspect ratio kept, never enlarged). */
  width: number;
  height: number;
  /** The image is larger than UPLOAD_MAX_PX. */
  resized: boolean;
  /** The type changes (HEIC / HEIF → JPEG) even without a resize. */
  converted: boolean;
};

/**
 * What to do with a decoded image: null = upload the original as it is (already small enough and a type every
 * browser shows, or not a photo type). Pure.
 */
export function planImageDownscale(params: { mimeType: string; width: number; height: number; maxPx?: number }): DownscalePlan | null {
  const type = String(params.mimeType ?? "").toLowerCase();
  if (!RESIZABLE_TYPES.has(type)) return null;
  const { width, height } = params;
  if (!Number.isFinite(width) || !Number.isFinite(height) || width <= 0 || height <= 0) return null;
  const maxPx = params.maxPx ?? UPLOAD_MAX_PX;
  const longest = Math.max(width, height);
  const converted = HEIC_TYPES.has(type);
  if (longest <= maxPx) return converted ? { width: Math.round(width), height: Math.round(height), resized: false, converted } : null;
  const ratio = maxPx / longest;
  return { width: Math.max(1, Math.round(width * ratio)), height: Math.max(1, Math.round(height * ratio)), resized: true, converted };
}

/**
 * Keep the re-encoded file? Yes when the type had to change (HEIC), or when it is really lighter. A re-encode that
 * comes out as heavy as the original brings nothing: the original is uploaded. Pure.
 */
export function keepDownscaledResult(params: { originalBytes: number; resultBytes: number; converted: boolean }): boolean {
  if (!Number.isFinite(params.resultBytes) || params.resultBytes <= 0) return false;
  if (params.converted) return true;
  return params.resultBytes < params.originalBytes;
}

/** "IMG_0042.HEIC" → "IMG_0042.jpg" (a name without extension gets one). Pure. */
export function jpegFileName(name: string): string {
  const base = String(name ?? "").replace(/\.[^./\\]+$/, "");
  return `${base || "photo"}.jpg`;
}

/**
 * Capture instant kept on the prepared file: the EXIF date when it is a plausible past instant, else the file's
 * lastModified, else `now`. Pure.
 */
export function captureTimeOf(params: { exifDate: Date | null | undefined; lastModified: number | null | undefined; now: number }): number {
  const plausible = (value: number | null | undefined): value is number =>
    typeof value === "number" && Number.isFinite(value) && value > Date.UTC(1990, 0, 1) && value <= params.now + 60_000;
  const exif = params.exifDate instanceof Date ? params.exifDate.getTime() : null;
  if (plausible(exif)) return exif;
  if (plausible(params.lastModified)) return params.lastModified;
  return params.now;
}

export type UploadLocationHint = { lat: number; lng: number };

export type PreparedUpload = {
  file: File;
  mimeType: string;
  /** False = the original file, untouched. */
  changed: boolean;
  location: UploadLocationHint | null;
};

type ExifParse = (input: Blob, options: Record<string, unknown>) => Promise<Record<string, unknown> | undefined>;

/**
 * EXIF capture date + GPS of the original file, read like the server does (lib/media/exif.ts: same tags, a wall time
 * without offset is Luxembourg time). Never throws (no metadata → nulls).
 */
async function readCaptureMeta(file: File): Promise<{ date: Date | null; location: UploadLocationHint | null }> {
  try {
    const loaded = (await import("exifr")) as unknown as { default?: { parse?: ExifParse }; parse?: ExifParse };
    const parse = loaded.default?.parse ?? loaded.parse;
    if (!parse) return { date: null, location: null };
    const tags = await parse(file, {
      tiff: true,
      exif: true,
      gps: true,
      ifd1: false,
      xmp: false,
      icc: false,
      iptc: false,
      reviveValues: false,
      translateValues: false,
      pick: ["DateTimeOriginal", "CreateDate", "OffsetTimeOriginal", "OffsetTime", "GPSLatitude", "GPSLatitudeRef", "GPSLongitude", "GPSLongitudeRef"],
    });
    if (!tags) return { date: null, location: null };
    const date = parseExifDate(tags.DateTimeOriginal, tags.OffsetTimeOriginal ?? tags.OffsetTime) ?? parseExifDate(tags.CreateDate, tags.OffsetTime);
    const location = normalizeLocation(dmsToDegrees(tags.GPSLatitude, tags.GPSLatitudeRef), dmsToDegrees(tags.GPSLongitude, tags.GPSLongitudeRef));
    return { date, location: location ? { lat: location.lat, lng: location.lng } : null };
  } catch {
    return { date: null, location: null };
  }
}

async function encodeJpeg(bitmap: ImageBitmap, plan: DownscalePlan): Promise<Blob | null> {
  if (typeof OffscreenCanvas !== "undefined") {
    const canvas = new OffscreenCanvas(plan.width, plan.height);
    const context = canvas.getContext("2d");
    if (!context) return null;
    context.fillStyle = "#ffffff";
    context.fillRect(0, 0, plan.width, plan.height);
    context.drawImage(bitmap, 0, 0, plan.width, plan.height);
    return canvas.convertToBlob({ type: "image/jpeg", quality: UPLOAD_JPEG_QUALITY });
  }
  if (typeof document === "undefined") return null;
  const canvas = document.createElement("canvas");
  canvas.width = plan.width;
  canvas.height = plan.height;
  const context = canvas.getContext("2d");
  if (!context) return null;
  context.fillStyle = "#ffffff";
  context.fillRect(0, 0, plan.width, plan.height);
  context.drawImage(bitmap, 0, 0, plan.width, plan.height);
  return new Promise((resolve) => canvas.toBlob((blob) => resolve(blob), "image/jpeg", UPLOAD_JPEG_QUALITY));
}

async function prepare(file: File, mimeType: string): Promise<PreparedUpload> {
  const untouched: PreparedUpload = { file, mimeType, changed: false, location: null };
  if (typeof createImageBitmap !== "function" || !RESIZABLE_TYPES.has(mimeType.toLowerCase())) return untouched;
  let bitmap: ImageBitmap;
  try {
    bitmap = await createImageBitmap(file, { imageOrientation: "from-image" });
  } catch {
    // The browser cannot decode it (e.g. HEIC outside Safari): the original goes up, the server converts it.
    return untouched;
  }
  try {
    const plan = planImageDownscale({ mimeType, width: bitmap.width, height: bitmap.height });
    if (!plan) return untouched;
    const blob = await encodeJpeg(bitmap, plan);
    if (!blob || blob.type !== "image/jpeg" || !keepDownscaledResult({ originalBytes: file.size, resultBytes: blob.size, converted: plan.converted })) return untouched;
    const meta = await readCaptureMeta(file);
    const lastModified = captureTimeOf({ exifDate: meta.date, lastModified: file.lastModified, now: Date.now() });
    return { file: new File([blob], jpegFileName(file.name), { type: "image/jpeg", lastModified }), mimeType: "image/jpeg", changed: true, location: meta.location };
  } catch {
    return untouched;
  } finally {
    bitmap.close?.();
  }
}

/** The file to upload for a picked photo: a lighter JPEG when possible, else the original. Never throws. */
export async function prepareImageForUpload(file: File, mimeType: string): Promise<PreparedUpload> {
  const untouched: PreparedUpload = { file, mimeType, changed: false, location: null };
  try {
    return await Promise.race([
      prepare(file, mimeType),
      new Promise<PreparedUpload>((resolve) => setTimeout(() => resolve(untouched), UPLOAD_PREPARE_TIMEOUT_MS)),
    ]);
  } catch {
    return untouched;
  }
}
