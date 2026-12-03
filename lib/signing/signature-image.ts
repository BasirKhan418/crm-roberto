/**
 * M07: validation of a hand-drawn signature sent as a data URL (amendment acceptance, completion report signature).
 * Same contract as app/api/sign/[token] (a "data:image/png;base64," data URL, otherwise 400 invalid_signature) plus
 * the M07 limits: ≤ 300 KB decoded, a real PNG (magic bytes, decodable), not blank (a single colour everywhere,
 * e.g. an untouched transparent or white canvas). Server-only (sharp is loaded on demand).
 */
export const SIGNATURE_MAX_BYTES = 300 * 1024;
const PREFIX = "data:image/png;base64,";
const PNG_MAGIC = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
const BASE64 = /^[A-Za-z0-9+/]+={0,2}$/;

export type SignatureParseResult = { ok: true; png: Buffer; width: number; height: number } | { ok: false; error: "invalid_signature" };

const invalid: SignatureParseResult = { ok: false, error: "invalid_signature" };

export async function parseSignatureDataUrl(value: unknown): Promise<SignatureParseResult> {
  if (typeof value !== "string" || !value.startsWith(PREFIX)) return invalid;
  const payload = value.slice(PREFIX.length);
  // base64 is 4/3 of the bytes: refuse oversized strings before decoding them.
  if (payload.length === 0 || payload.length > Math.ceil((SIGNATURE_MAX_BYTES * 4) / 3) + 4 || !BASE64.test(payload)) return invalid;
  const png = Buffer.from(payload, "base64");
  if (png.length > SIGNATURE_MAX_BYTES || png.length < PNG_MAGIC.length || !png.subarray(0, PNG_MAGIC.length).equals(PNG_MAGIC)) return invalid;
  try {
    const sharp = (await import("sharp")).default;
    const image = sharp(png, { failOn: "error" });
    const [metadata, stats] = await Promise.all([image.metadata(), image.stats()]);
    if (metadata.format !== "png" || !metadata.width || !metadata.height) return invalid;
    const blank = stats.channels.every((channel) => channel.min === channel.max);
    if (blank) return invalid;
    return { ok: true, png, width: metadata.width, height: metadata.height };
  } catch {
    return invalid;
  }
}
