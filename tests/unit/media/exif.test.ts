/**
 * M06/B5 (T1): EXIF capture date (Luxembourg wall time unless an offset is recorded) and GPS parsing, plus exifr on the
 * committed fixtures (JPEG without GPS, JPEG with GPS, HEIC with GPS) and on garbage.
 */
import { describe, expect, it } from "vitest";

import { dmsToDegrees, normalizeLocation, parseExifDate, readMediaExif } from "@/lib/media/exif";
import { fixture } from "./fixtures";

describe("parseExifDate", () => {
  it.each([
    ["2026:03:14 09:26:53", undefined, "2026-03-14T08:26:53.000Z"], // CET (+01:00)
    ["2026:05:20 14:30:00", undefined, "2026-05-20T12:30:00.000Z"], // CEST (+02:00)
    ["2026:10:25 02:30:00", undefined, "2026-10-25T01:30:00.000Z"], // ambiguous DST-end wall time: resolved like zonedWallTimeToUtc (CET)
    ["2026:05:20 14:30:00", "+05:30", "2026-05-20T09:00:00.000Z"],
    ["2026:05:20 14:30:00", "-04:00", "2026-05-20T18:30:00.000Z"],
    ["2026:05:20 14:30:00", "garbage", "2026-05-20T12:30:00.000Z"],
    ["2026-05-20T14:30", undefined, "2026-05-20T12:30:00.000Z"],
    ["2026:05:20 14:30", undefined, "2026-05-20T12:30:00.000Z"],
  ])("%s %s → %s", (raw, offset, iso) => {
    expect(parseExifDate(raw, offset)?.toISOString()).toBe(iso);
  });

  it.each([["0000:00:00 00:00:00"], ["2026:02:30 10:00:00"], ["2026:13:01 10:00:00"], ["2026:01:01 24:00:00"], ["1989:12:31 23:59:59"], ["not a date"], [""], [null], [42]])("%j → null", (raw) => {
    expect(parseExifDate(raw)).toBeNull();
  });

  it("passes a valid Date through and rejects an invalid one", () => {
    expect(parseExifDate(new Date("2026-01-01T00:00:00.000Z"))?.toISOString()).toBe("2026-01-01T00:00:00.000Z");
    expect(parseExifDate(new Date("nope"))).toBeNull();
  });
});

describe("GPS helpers", () => {
  it.each([
    [[49, 36, 41.76], "N", 49.6116],
    [[6, 7, 54.84], "E", 6.1319],
    [[33, 51, 0], "S", -33.85],
    [[151, 12, 36], "W", -151.21],
    [12.5, "N", 12.5],
    [[49], "n", 49],
  ])("%j %s → %d", (value, ref, degrees) => {
    expect(dmsToDegrees(value, ref)).toBeCloseTo(degrees, 4);
  });

  it.each([[null], ["49"], [["a", 1, 2]], [[Number.NaN]]])("%j → null", (value) => {
    expect(dmsToDegrees(value, "N")).toBeNull();
  });

  it("normalizeLocation keeps valid WGS84 positions only (6 decimals, accuracy ≥ 0)", () => {
    expect(normalizeLocation(49.61161234, 6.13191234, 4.56)).toEqual({ lat: 49.611612, lng: 6.131912, accuracyM: 4.6 });
    expect(normalizeLocation(49.6, 6.1)).toEqual({ lat: 49.6, lng: 6.1, accuracyM: null });
    expect(normalizeLocation(49.6, 6.1, -3)).toEqual({ lat: 49.6, lng: 6.1, accuracyM: null });
    for (const [lat, lng] of [[0, 0], [91, 0], [0, 181], [-91, 10], [null, 6], [Number.NaN, 6], ["49", 6]]) expect(normalizeLocation(lat, lng)).toBeNull();
  });
});

describe("readMediaExif on the fixtures", () => {
  it("sample.jpg: date, no GPS", async () => {
    expect(await readMediaExif(fixture("sample.jpg"))).toEqual({ capturedAt: new Date("2026-03-14T08:26:53.000Z"), location: null });
  });

  it("sample-gps.jpg and sample.heic: date + Luxembourg City GPS", async () => {
    for (const name of ["sample-gps.jpg", "sample.heic"] as const) {
      const exif = await readMediaExif(fixture(name));
      expect(exif.capturedAt?.toISOString(), name).toBe("2026-05-20T12:30:00.000Z");
      expect(exif.location, name).toEqual({ lat: 49.6116, lng: 6.1319, accuracyM: null });
    }
  });

  it("a file without metadata or garbage gives nulls (never throws)", async () => {
    expect(await readMediaExif(Buffer.from("not an image at all"))).toEqual({ capturedAt: null, location: null });
    expect(await readMediaExif(Buffer.alloc(0))).toEqual({ capturedAt: null, location: null });
    const sharp = (await import("sharp")).default;
    const bare = await sharp({ create: { width: 8, height: 8, channels: 3, background: "#808080" } }).jpeg().toBuffer();
    expect(await readMediaExif(bare)).toEqual({ capturedAt: null, location: null });
  });
});
