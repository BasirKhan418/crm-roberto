/**
 * M06/B5: capture date and GPS of a photo, read from the ORIGINAL bytes (JPEG, HEIC/HEIF, PNG, WebP) with exifr
 * before anything is re-encoded. exifr is loaded with a dynamic import (worker / inline processor only).
 *
 * Capture date: EXIF DateTimeOriginal (else CreateDate / DateTimeDigitized), a wall time without zone. With an
 * OffsetTimeOriginal (e.g. "+02:00") that offset is used; otherwise the wall time is read as Luxembourg time (the
 * company's business zone, M05-D3), so the result never depends on the server's TZ.
 */
import { zonedWallTimeToUtc } from "@/lib/calendar/view";

export type MediaLocation = { lat: number; lng: number; accuracyM: number | null };
export type MediaExif = { capturedAt: Date | null; location: MediaLocation | null };

const EXIF_DATE = /^(\d{4})[:-](\d{2})[:-](\d{2})[ T](\d{2}):(\d{2})(?::(\d{2}))?/;
const OFFSET = /^([+-])(\d{2}):?(\d{2})$/;

/** "2026:03:14 09:26:53" (+ optional "+02:00") → instant; null when malformed or out of range. Pure. */
export function parseExifDate(raw: unknown, offset?: unknown): Date | null {
  if (raw instanceof Date) return Number.isNaN(raw.getTime()) ? null : raw;
  const match = EXIF_DATE.exec(String(raw ?? "").trim());
  if (!match) return null;
  const [, y, mo, d, h, mi, s] = match;
  const year = Number(y);
  const month = Number(mo);
  const day = Number(d);
  const hour = Number(h);
  const minute = Number(mi);
  const second = Number(s ?? 0);
  if (year < 1990 || month < 1 || month > 12 || day < 1 || day > 31 || hour > 23 || minute > 59 || second > 59) return null;
  const check = new Date(Date.UTC(year, month - 1, day));
  if (check.getUTCMonth() !== month - 1) return null;
  const offsetMatch = OFFSET.exec(String(offset ?? "").trim());
  if (offsetMatch) {
    const sign = offsetMatch[1] === "-" ? -1 : 1;
    const minutes = sign * (Number(offsetMatch[2]) * 60 + Number(offsetMatch[3]));
    return new Date(Date.UTC(year, month - 1, day, hour, minute, second) - minutes * 60_000);
  }
  const wall = zonedWallTimeToUtc(`${y}-${mo}-${d}`, `${h}:${mi}`);
  return new Date(wall.getTime() + second * 1000);
}

/** Valid WGS84 coordinates (not the 0,0 "null island" of cameras without a fix) → location; else null. Pure. */
export function normalizeLocation(lat: unknown, lng: unknown, accuracy?: unknown): MediaLocation | null {
  if (typeof lat !== "number" || typeof lng !== "number" || !Number.isFinite(lat) || !Number.isFinite(lng)) return null;
  if (lat < -90 || lat > 90 || lng < -180 || lng > 180 || (lat === 0 && lng === 0)) return null;
  const accuracyM = typeof accuracy === "number" && Number.isFinite(accuracy) && accuracy >= 0 ? Math.round(accuracy * 10) / 10 : null;
  return { lat: Math.round(lat * 1e6) / 1e6, lng: Math.round(lng * 1e6) / 1e6, accuracyM };
}

type ExifrModule = { parse: (input: Buffer, options: Record<string, unknown>) => Promise<Record<string, unknown> | undefined> };

/** Never throws: a file without (readable) metadata gives { capturedAt: null, location: null }. */
export async function readMediaExif(buffer: Buffer): Promise<MediaExif> {
  let tags: Record<string, unknown> | undefined;
  try {
    const exifr = ((await import("exifr")) as unknown as { default?: ExifrModule } & ExifrModule);
    const parser = exifr.default ?? exifr;
    tags = await parser.parse(buffer, {
      tiff: true,
      exif: true,
      gps: true,
      ifd1: false,
      xmp: false,
      icc: false,
      iptc: false,
      reviveValues: false,
      translateValues: false,
      pick: ["DateTimeOriginal", "CreateDate", "DateTimeDigitized", "OffsetTimeOriginal", "OffsetTime", "GPSLatitude", "GPSLatitudeRef", "GPSLongitude", "GPSLongitudeRef", "GPSHPositioningError"],
    });
  } catch {
    return { capturedAt: null, location: null };
  }
  if (!tags) return { capturedAt: null, location: null };
  const capturedAt =
    parseExifDate(tags.DateTimeOriginal, tags.OffsetTimeOriginal ?? tags.OffsetTime) ??
    parseExifDate(tags.CreateDate, tags.OffsetTime) ??
    parseExifDate(tags.DateTimeDigitized, tags.OffsetTime);
  const lat = dmsToDegrees(tags.GPSLatitude, tags.GPSLatitudeRef);
  const lng = dmsToDegrees(tags.GPSLongitude, tags.GPSLongitudeRef);
  const accuracy = rational(tags.GPSHPositioningError);
  return { capturedAt, location: normalizeLocation(lat, lng, accuracy) };
}

function rational(value: unknown): number | null {
  if (typeof value === "number") return value;
  if (Array.isArray(value) && value.length === 2 && typeof value[0] === "number" && typeof value[1] === "number" && value[1] !== 0) return value[0] / value[1];
  return null;
}

/** [deg, min, sec] + "N"/"S"/"E"/"W" → signed decimal degrees. Pure. */
export function dmsToDegrees(value: unknown, ref: unknown): number | null {
  let degrees: number | null = null;
  if (typeof value === "number") degrees = value;
  else if (Array.isArray(value) && value.length >= 1 && value.every((part) => typeof part === "number" && Number.isFinite(part))) {
    const [d, m = 0, s = 0] = value as number[];
    degrees = d + m / 60 + s / 3600;
  }
  if (degrees === null || !Number.isFinite(degrees)) return null;
  const direction = String(ref ?? "").trim().toUpperCase();
  return direction === "S" || direction === "W" ? -Math.abs(degrees) : degrees;
}
