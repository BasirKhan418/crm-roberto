/**
 * M06/B5 (T1 + T8): the shared HEIC decoder lib/media/heic.ts (project media → JPEG; expense and tender OCR → PNG,
 * unchanged behaviour: only "image/heic" is converted for OCR), the static guarantee that both existing callers use it
 * (no direct heic-convert import left), sharp never imported at top level by a route or a lib module a route loads,
 * and the derivative renderer (orientation, 2048 / 400 px bounds, EXIF and GPS stripped).
 */
import { readdirSync, readFileSync, statSync } from "fs";
import path from "path";

import { describe, expect, it } from "vitest";

import { convertHeicToJpeg, convertHeicToPng, isHeicMimeType, normalizeOcrImage } from "@/lib/media/heic";
import { renderDerivatives } from "@/lib/media/process";
import { fixture } from "./fixtures";

const JPEG = [0xff, 0xd8, 0xff];
const PNG = [0x89, 0x50, 0x4e, 0x47];
const startsWith = (buffer: Buffer, magic: number[]) => magic.every((byte, index) => buffer[index] === byte);

async function exifOf(buffer: Buffer) {
  const exifr = (await import("exifr")).default;
  return exifr.parse(buffer, { tiff: true, exif: true, gps: true, xmp: true, iptc: true });
}

describe("lib/media/heic.ts", () => {
  it("isHeicMimeType", () => {
    expect(["image/heic", "IMAGE/HEIF", " image/heic "].map(isHeicMimeType)).toEqual([true, true, true]);
    expect(["image/jpeg", "", null, undefined].map(isHeicMimeType)).toEqual([false, false, false, false]);
  });

  it("decodes the iPhone HEIC fixture to JPEG and to PNG (2600 × 1400); the input is not modified", async () => {
    const heic = fixture("sample.heic");
    const copy = Buffer.from(heic);
    const sharp = (await import("sharp")).default;
    const jpeg = await convertHeicToJpeg(heic);
    expect(startsWith(jpeg, JPEG)).toBe(true);
    expect(await sharp(jpeg).metadata()).toMatchObject({ format: "jpeg", width: 2600, height: 1400 });
    const png = await convertHeicToPng(heic);
    expect(startsWith(png, PNG)).toBe(true);
    expect(await sharp(png).metadata()).toMatchObject({ format: "png", width: 2600, height: 1400 });
    expect(heic.equals(copy)).toBe(true);
  });

  it("rejects a file that is not a HEIC", async () => {
    await expect(convertHeicToJpeg(Buffer.from("not a heic"))).rejects.toThrow();
  });
});

describe("T8 regression: the expense OCR path converts HEIC through lib/media/heic.ts", () => {
  it("normalizeOcrImage: image/heic → PNG; every other type (image/heif included, as before) is returned unchanged", async () => {
    const heic = fixture("sample.heic");
    const converted = await normalizeOcrImage(heic, "image/heic");
    expect(converted.mimeType).toBe("image/png");
    expect(startsWith(converted.buffer, PNG)).toBe(true);
    const jpeg = fixture("sample.jpg");
    for (const type of ["image/jpeg", "image/png", "image/heif", "application/pdf"]) {
      const same = await normalizeOcrImage(jpeg, type);
      expect(same.buffer).toBe(jpeg);
      expect(same.mimeType).toBe(type);
    }
  });

  it("the expense worker and the tender OCR engine use lib/media/heic.ts and no longer import heic-convert", () => {
    const worker = readFileSync(path.join(process.cwd(), "workers", "expense-draft-ocr-worker.ts"), "utf8");
    expect(worker).toContain('import { normalizeOcrImage } from "../lib/media/heic";');
    expect(worker).toMatch(/await normalizeOcrImage\(params\.buffer, params\.mimeType\)/);
    expect(worker).not.toContain("heic-convert");
    const tender = readFileSync(path.join(process.cwd(), "lib", "tenders", "original-image.ts"), "utf8");
    expect(tender).toContain('import { convertHeicToPng, isHeicMimeType } from "@/lib/media/heic";');
    expect(tender).not.toMatch(/from "heic-convert"/);
    const users = walk(path.join(process.cwd(), "lib"))
      .concat(walk(path.join(process.cwd(), "workers")), walk(path.join(process.cwd(), "app")), walk(path.join(process.cwd(), "db")))
      .filter((file) => /from "heic-convert"/.test(readFileSync(file, "utf8")))
      .map((file) => path.relative(process.cwd(), file));
    expect(users).toEqual([path.join("lib", "media", "heic.ts")]);
  });
});

function walk(dir: string): string[] {
  const out: string[] = [];
  for (const entry of readdirSync(dir)) {
    const full = path.join(dir, entry);
    if (statSync(full).isDirectory()) out.push(...walk(full));
    else if (/\.(ts|tsx)$/.test(entry)) out.push(full);
  }
  return out;
}

describe("sharp is never imported at top level (M06 §9)", () => {
  it("no route and no lib / db module imports sharp statically (dynamic import() only)", () => {
    const files = walk(path.join(process.cwd(), "app", "api")).concat(walk(path.join(process.cwd(), "lib")), walk(path.join(process.cwd(), "db")));
    const offenders = files.filter((file) => /^\s*import\s+[^;]*from\s+["']sharp["']/m.test(readFileSync(file, "utf8"))).map((file) => path.relative(process.cwd(), file));
    expect(offenders).toEqual([]);
    expect(readFileSync(path.join(process.cwd(), "lib", "media", "process.ts"), "utf8")).toContain('await import("sharp")');
  });
});

describe("renderDerivatives", () => {
  it("2600 × 1400 GPS JPEG → display 2048 × 1103 + thumb 400 × 215, both JPEG without EXIF / GPS", async () => {
    const sharp = (await import("sharp")).default;
    const rendered = await renderDerivatives(fixture("sample-gps.jpg"));
    expect([rendered.width, rendered.height]).toEqual([2600, 1400]);
    expect([rendered.display.width, rendered.display.height, rendered.thumb.width, rendered.thumb.height]).toEqual([2048, 1103, 400, 215]);
    for (const buffer of [rendered.display.buffer, rendered.thumb.buffer]) {
      const meta = await sharp(buffer).metadata();
      expect(meta.format).toBe("jpeg");
      expect(meta.exif).toBeUndefined();
      expect(meta.icc).toBeUndefined();
      expect(await exifOf(buffer)).toBeUndefined();
    }
    expect(await exifOf(fixture("sample-gps.jpg"))).toMatchObject({ Make: "ROBY Test" });
  });

  it("applies the EXIF orientation (640 × 480, orientation 6 → 480 × 640) and never enlarges small images", async () => {
    const rendered = await renderDerivatives(fixture("sample.jpg"));
    expect([rendered.width, rendered.height, rendered.display.width, rendered.display.height, rendered.thumb.width, rendered.thumb.height]).toEqual([480, 640, 480, 640, 300, 400]);
    const sharp = (await import("sharp")).default;
    const tiny = await sharp({ create: { width: 40, height: 30, channels: 4, background: { r: 0, g: 0, b: 0, alpha: 0 } } }).png().toBuffer();
    const small = await renderDerivatives(tiny);
    expect([small.display.width, small.display.height, small.thumb.width, small.thumb.height]).toEqual([40, 30, 40, 30]);
    // Transparent PNG → flattened on white (JPEG has no alpha).
    const { data } = await sharp(small.display.buffer).raw().toBuffer({ resolveWithObject: true });
    expect(data[0]).toBeGreaterThan(240);
  });

  it("throws on bytes that are not an image", async () => {
    await expect(renderDerivatives(Buffer.from("nope"))).rejects.toThrow();
  });
});
