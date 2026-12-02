/**
 * M06/B5: regenerates the committed image fixtures of the project-media tests (run once on macOS, from the repo root):
 *   node tests/fixtures/images/make-fixtures.mjs
 *
 *  - sample.jpg      640 × 480 stored, EXIF Orientation 6 (displayed 480 × 640), DateTimeOriginal 2026:03:14 09:26:53, no GPS.
 *  - sample-gps.jpg  2600 × 1400, EXIF DateTimeOriginal 2026:05:20 14:30:00 + GPS ≈ 49.6116 N, 6.1319 E (Luxembourg City).
 *  - sample.heic     sample-gps.jpg converted by macOS `sips -s format heic` (keeps the date and the GPS).
 * Every file stays well under 200 KB. The tests read the EXIF back with exifr, so a regenerated file must keep these values.
 */
import { execFileSync } from "child_process";
import { statSync } from "fs";
import path from "path";

import sharp from "sharp";

const dir = path.join(process.cwd(), "tests", "fixtures", "images");

function scene(width, height) {
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}">
    <defs><linearGradient id="g" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#c47834"/><stop offset="1" stop-color="#2f6fa3"/></linearGradient></defs>
    <rect width="100%" height="100%" fill="url(#g)"/>
    <rect x="${Math.round(width * 0.1)}" y="${Math.round(height * 0.1)}" width="${Math.round(width * 0.3)}" height="${Math.round(height * 0.5)}" fill="#f4f1ea"/>
    <circle cx="${Math.round(width * 0.7)}" cy="${Math.round(height * 0.4)}" r="${Math.round(Math.min(width, height) * 0.15)}" fill="#3a3a3a"/>
  </svg>`;
  return sharp(Buffer.from(svg));
}

await scene(640, 480)
  .jpeg({ quality: 70 })
  .withExif({
    IFD0: { Make: "ROBY Test", Model: "Fixture" },
    IFD2: { DateTimeOriginal: "2026:03:14 09:26:53" },
  })
  .withMetadata({ orientation: 6 })
  .toFile(path.join(dir, "sample.jpg"));

await scene(2600, 1400)
  .jpeg({ quality: 55 })
  .withExif({
    IFD0: { Make: "ROBY Test", Model: "Fixture GPS" },
    IFD2: { DateTimeOriginal: "2026:05:20 14:30:00" },
    IFD3: {
      GPSLatitudeRef: "N",
      GPSLatitude: "49/1 36/1 4176/100",
      GPSLongitudeRef: "E",
      GPSLongitude: "6/1 7/1 5484/100",
    },
  })
  .toFile(path.join(dir, "sample-gps.jpg"));

execFileSync("sips", ["-s", "format", "heic", path.join(dir, "sample-gps.jpg"), "--out", path.join(dir, "sample.heic")], { stdio: "inherit" });

for (const name of ["sample.jpg", "sample-gps.jpg", "sample.heic"]) console.log(name, statSync(path.join(dir, name)).size, "bytes");
