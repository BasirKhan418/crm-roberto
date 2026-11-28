import { Readable } from "stream";

import { NextRequest, NextResponse } from "next/server";

import { createLocalStorageDriver, verifyLocalStorageSignature } from "@/lib/storage/driver";
import { areTestRoutesEnabled, testRouteNotFound } from "@/lib/testing/test-routes";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

type RouteContext = { params: Promise<{ key: string[] }> };

function isEnabled(): boolean {
  return areTestRoutesEnabled() && process.env.STORAGE_DRIVER === "local";
}

async function resolveKey(context: RouteContext): Promise<string> {
  const { key } = await context.params;
  return (key || []).map((segment) => decodeURIComponent(segment)).join("/");
}

// Test-only: serves presigned GET URLs of the local storage driver.
export async function GET(request: NextRequest, context: RouteContext) {
  if (!isEnabled()) return testRouteNotFound();
  const key = await resolveKey(context);
  const valid = verifyLocalStorageSignature({
    method: "GET",
    key,
    expires: request.nextUrl.searchParams.get("expires"),
    signature: request.nextUrl.searchParams.get("sig"),
  });
  if (!valid) {
    return NextResponse.json({ success: false, message: "Forbidden" }, { status: 403 });
  }
  try {
    const stream = await createLocalStorageDriver().getObjectStream(key);
    return new NextResponse(Readable.toWeb(stream as Readable) as ReadableStream, {
      status: 200,
      headers: { "Content-Type": "application/octet-stream" },
    });
  } catch {
    return testRouteNotFound();
  }
}

// Test-only: receives presigned PUT uploads of the local storage driver.
export async function PUT(request: NextRequest, context: RouteContext) {
  if (!isEnabled()) return testRouteNotFound();
  const key = await resolveKey(context);
  const valid = verifyLocalStorageSignature({
    method: "PUT",
    key,
    expires: request.nextUrl.searchParams.get("expires"),
    signature: request.nextUrl.searchParams.get("sig"),
  });
  if (!valid) {
    return NextResponse.json({ success: false, message: "Forbidden" }, { status: 403 });
  }
  try {
    const body = Buffer.from(await request.arrayBuffer());
    await createLocalStorageDriver().putObject({
      key,
      body,
      contentType: request.headers.get("content-type") || undefined,
    });
    return NextResponse.json({ success: true });
  } catch {
    return NextResponse.json({ success: false, message: "Invalid storage key" }, { status: 400 });
  }
}
