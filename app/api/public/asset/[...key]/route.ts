import { NextResponse } from "next/server";

import { getStorageDriver } from "@/lib/storage/driver";
import { DEFAULT_MAX_UPLOAD_BYTES } from "@/lib/storage/limits";
import { isPublicAssetKey } from "@/lib/storage/public-asset";

export const dynamic = "force-dynamic";

const BROWSER_IMAGE_TYPES: Record<string, string> = { png: "image/png", jpeg: "image/jpeg", webp: "image/webp", gif: "image/gif" };

type RouteParams = { params: Promise<{ key: string[] }> };

function isPdf(bytes: Buffer): boolean {
  return bytes.subarray(0, 5).toString("latin1") === "%PDF-";
}

/**
 * Client report 17 Dec 2026 (I16, browser re-test): GET /api/public/asset/<storage key> — a company logo or a
 * catalogue file read from storage. Only keys of the public areas are served (they were already meant to be public:
 * a logo is printed on every quote, a catalogue image on quote lines).
 *
 * - PNG, JPEG, WebP, GIF are sent as stored; any other image (HEIC, SVG…) is sent as PNG (no script in a public SVG);
 * - a PDF (catalogue data sheet) is sent as a PDF; anything else is refused.
 */
export async function GET(_request: Request, { params }: RouteParams) {
  const { key: parts } = await params;
  const key = (parts ?? []).map((part) => decodeURIComponent(part)).join("/");
  if (!isPublicAssetKey(key)) return NextResponse.json({ success: false }, { status: 404 });
  try {
    const chunks: Buffer[] = [];
    let size = 0;
    for await (const chunk of (await getStorageDriver().getObjectStream(key)) as AsyncIterable<Buffer | string>) {
      const buffer = typeof chunk === "string" ? Buffer.from(chunk) : chunk;
      size += buffer.length;
      if (size > DEFAULT_MAX_UPLOAD_BYTES) return NextResponse.json({ success: false }, { status: 413 });
      chunks.push(buffer);
    }
    const bytes = Buffer.concat(chunks);
    let body: Buffer;
    let contentType: string;
    if (isPdf(bytes)) {
      body = bytes;
      contentType = "application/pdf";
    } else {
      const { default: sharp } = await import("sharp");
      const format = (await sharp(bytes).metadata()).format ?? "";
      const passThrough = BROWSER_IMAGE_TYPES[format];
      body = passThrough
        ? bytes
        : await sharp(bytes, { density: 200 }).resize({ width: 1600, height: 1600, fit: "inside", withoutEnlargement: true }).png().toBuffer();
      contentType = passThrough || "image/png";
    }
    return new NextResponse(new Uint8Array(body), {
      status: 200,
      headers: {
        "Content-Type": contentType,
        "Content-Disposition": "inline",
        // A new upload gets a new key (named uniquely): the URL can be cached.
        "Cache-Control": "public, max-age=86400, stale-while-revalidate=604800",
        "X-Content-Type-Options": "nosniff",
      },
    });
  } catch {
    return NextResponse.json({ success: false }, { status: 404 });
  }
}
