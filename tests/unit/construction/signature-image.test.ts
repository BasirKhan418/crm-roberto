/**
 * M07: lib/signing/signature-image.ts — PNG data URL, ≤ 300 KB, real PNG, not blank.
 */
import sharp from "sharp";
import { describe, expect, it } from "vitest";

import { parseSignatureDataUrl, SIGNATURE_MAX_BYTES } from "@/lib/signing/signature-image";

async function png(draw: boolean, background = { r: 0, g: 0, b: 0, alpha: 0 }, size = 60): Promise<Buffer> {
  const base = sharp({ create: { width: size, height: 30, channels: 4, background } });
  if (!draw) return base.png().toBuffer();
  const stroke = Buffer.from(`<svg width="${size}" height="30"><path d="M2 20 L20 5 L40 25" stroke="black" stroke-width="3" fill="none"/></svg>`);
  return base.composite([{ input: stroke }]).png().toBuffer();
}
const dataUrl = (buffer: Buffer) => `data:image/png;base64,${buffer.toString("base64")}`;

describe("parseSignatureDataUrl", () => {
  it("accepts a drawn PNG on a transparent or white canvas", async () => {
    const drawn = await parseSignatureDataUrl(dataUrl(await png(true)));
    expect(drawn).toEqual(expect.objectContaining({ ok: true, width: 60, height: 30 }));
    expect((await parseSignatureDataUrl(dataUrl(await png(true, { r: 255, g: 255, b: 255, alpha: 1 })))).ok).toBe(true);
  });

  it("rejects blank canvases (transparent or white)", async () => {
    expect(await parseSignatureDataUrl(dataUrl(await png(false)))).toEqual({ ok: false, error: "invalid_signature" });
    expect((await parseSignatureDataUrl(dataUrl(await png(false, { r: 255, g: 255, b: 255, alpha: 1 })))).ok).toBe(false);
  });

  it("rejects other types, non-strings, bad base64, non-PNG bytes, corrupt PNGs and oversize payloads", async () => {
    const jpeg = await sharp({ create: { width: 10, height: 10, channels: 3, background: "red" } }).jpeg().toBuffer();
    for (const value of [
      undefined,
      42,
      "",
      "data:image/png;base64,",
      "data:image/jpeg;base64," + jpeg.toString("base64"),
      "data:image/png;base64," + jpeg.toString("base64"),
      "data:image/png;base64,@@@@",
      "data:image/png;base64," + Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3]).toString("base64"),
      "data:image/png;base64," + "A".repeat(Math.ceil((SIGNATURE_MAX_BYTES * 4) / 3) + 8),
    ]) {
      expect(await parseSignatureDataUrl(value)).toEqual({ ok: false, error: "invalid_signature" });
    }
  });

  it("rejects a valid PNG above 300 KB decoded", async () => {
    const big = Buffer.concat([await png(true), Buffer.alloc(SIGNATURE_MAX_BYTES)]);
    expect((await parseSignatureDataUrl(dataUrl(big))).ok).toBe(false);
  });
});
