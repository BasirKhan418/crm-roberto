/**
 * Client report 18 Dec 2026 I13: pure decisions of the browser-side photo preparation (lib/media/downscale.ts): when a
 * photo is resized / converted before its upload, when the re-encoded file is kept, its name and its capture date.
 */
import { describe, expect, it } from "vitest";

import { UPLOAD_MAX_PX, captureTimeOf, jpegFileName, keepDownscaledResult, planImageDownscale, prepareImageForUpload } from "@/lib/media/downscale";

describe("planImageDownscale", () => {
  it("leaves a small JPEG / PNG / WebP alone", () => {
    expect(planImageDownscale({ mimeType: "image/jpeg", width: 1600, height: 1200 })).toBeNull();
    expect(planImageDownscale({ mimeType: "image/png", width: UPLOAD_MAX_PX, height: 10 })).toBeNull();
    expect(planImageDownscale({ mimeType: "image/webp", width: 800, height: 2560 })).toBeNull();
  });

  it("fits a large photo inside 2560 px, keeping the aspect ratio (landscape and portrait)", () => {
    expect(planImageDownscale({ mimeType: "image/jpeg", width: 8000, height: 6000 })).toEqual({ width: 2560, height: 1920, resized: true, converted: false });
    expect(planImageDownscale({ mimeType: "IMAGE/JPEG", width: 3024, height: 4032 })).toEqual({ width: 1920, height: 2560, resized: true, converted: false });
    expect(planImageDownscale({ mimeType: "image/png", width: 2561, height: 1 })).toEqual({ width: 2560, height: 1, resized: true, converted: false });
  });

  it("converts a HEIC / HEIF even when it is small, and resizes a large one", () => {
    expect(planImageDownscale({ mimeType: "image/heic", width: 1000, height: 800 })).toEqual({ width: 1000, height: 800, resized: false, converted: true });
    expect(planImageDownscale({ mimeType: "image/heif", width: 4032, height: 3024 })).toEqual({ width: 2560, height: 1920, resized: true, converted: true });
  });

  it("never touches videos, PDFs, GIFs or an image without a valid size", () => {
    expect(planImageDownscale({ mimeType: "video/mp4", width: 4000, height: 3000 })).toBeNull();
    expect(planImageDownscale({ mimeType: "application/pdf", width: 4000, height: 3000 })).toBeNull();
    expect(planImageDownscale({ mimeType: "image/gif", width: 4000, height: 3000 })).toBeNull();
    expect(planImageDownscale({ mimeType: "image/jpeg", width: 0, height: 3000 })).toBeNull();
    expect(planImageDownscale({ mimeType: "image/jpeg", width: Number.NaN, height: 3000 })).toBeNull();
  });
});

describe("keepDownscaledResult", () => {
  it("keeps a lighter file, drops one that is not lighter, always keeps a conversion", () => {
    expect(keepDownscaledResult({ originalBytes: 8_000_000, resultBytes: 900_000, converted: false })).toBe(true);
    expect(keepDownscaledResult({ originalBytes: 500_000, resultBytes: 500_000, converted: false })).toBe(false);
    expect(keepDownscaledResult({ originalBytes: 500_000, resultBytes: 700_000, converted: false })).toBe(false);
    expect(keepDownscaledResult({ originalBytes: 500_000, resultBytes: 700_000, converted: true })).toBe(true);
    expect(keepDownscaledResult({ originalBytes: 500_000, resultBytes: 0, converted: true })).toBe(false);
  });
});

describe("jpegFileName", () => {
  it("replaces the extension by .jpg", () => {
    expect(jpegFileName("IMG_0042.HEIC")).toBe("IMG_0042.jpg");
    expect(jpegFileName("toit.nord.png")).toBe("toit.nord.jpg");
    expect(jpegFileName("photo")).toBe("photo.jpg");
    expect(jpegFileName("")).toBe("photo.jpg");
  });
});

describe("captureTimeOf", () => {
  const now = Date.UTC(2026, 11, 18, 12, 0, 0);
  const exif = new Date(Date.UTC(2026, 11, 16, 8, 30, 0));
  const modified = Date.UTC(2026, 11, 17, 9, 0, 0);

  it("prefers the EXIF date, then the file's lastModified, then now", () => {
    expect(captureTimeOf({ exifDate: exif, lastModified: modified, now })).toBe(exif.getTime());
    expect(captureTimeOf({ exifDate: null, lastModified: modified, now })).toBe(modified);
    expect(captureTimeOf({ exifDate: null, lastModified: null, now })).toBe(now);
  });

  it("ignores an impossible date (camera clock in the future, 1970, invalid)", () => {
    expect(captureTimeOf({ exifDate: new Date(now + 86_400_000), lastModified: modified, now })).toBe(modified);
    expect(captureTimeOf({ exifDate: new Date(0), lastModified: modified, now })).toBe(modified);
    expect(captureTimeOf({ exifDate: new Date(Number.NaN), lastModified: 0, now })).toBe(now);
  });
});

describe("prepareImageForUpload", () => {
  it("returns the original file untouched when the environment cannot decode images, and for non-photo types", async () => {
    // Node (this test) has no createImageBitmap: exactly the "browser cannot decode" path.
    const photo = new File([new Uint8Array([1, 2, 3])], "toit.jpg", { type: "image/jpeg", lastModified: 1_700_000_000_000 });
    const prepared = await prepareImageForUpload(photo, "image/jpeg");
    expect(prepared.changed).toBe(false);
    expect(prepared.file).toBe(photo);
    expect(prepared.mimeType).toBe("image/jpeg");

    const pdf = new File([new Uint8Array([1])], "plan.pdf", { type: "application/pdf" });
    expect(await prepareImageForUpload(pdf, "application/pdf")).toMatchObject({ file: pdf, changed: false, location: null });
  });
});
