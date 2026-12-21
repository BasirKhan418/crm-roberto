import { NextResponse } from "next/server";

import { recordMailOpen } from "@/db/repository/document-send";

export const dynamic = "force-dynamic";

type RouteParams = { params: Promise<{ token: string }> };

// A transparent 1×1 GIF.
const PIXEL = Buffer.from("R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7", "base64");

/**
 * Client spec 21 Dec 2026 §1.3 (G3): the "opened" image of one recipient of a sent document. Always answers the
 * image (an unknown or malformed token changes nothing); never cached, so each opening counts.
 */
export async function GET(_request: Request, { params }: RouteParams) {
  const { token } = await params;
  try {
    await recordMailOpen(token);
  } catch {
    // The image is still served: an e-mail never shows a broken image because of the tracking.
  }
  return new NextResponse(new Uint8Array(PIXEL), {
    status: 200,
    headers: { "Content-Type": "image/gif", "Cache-Control": "no-store, max-age=0", "Content-Length": String(PIXEL.length) },
  });
}
