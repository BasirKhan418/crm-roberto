import mongoose from "mongoose";
import { NextResponse } from "next/server";

import ConnectDb from "@/db/connectDb";
import { buildInfo } from "@/lib/build-info";

export const dynamic = "force-dynamic";

/**
 * GET /api/health (public, M05/deploy): liveness + MongoDB reachability for load balancers, Docker and PM2 checks.
 * 200 {status: "ok", db: "up"} or 503 {status: "degraded", db: "down"}. Never returns data, configuration or errors.
 * Client report 18 Dec 2026: also `build` {id, date} (commit and build date), so anyone can check which version is
 * deployed before testing it.
 */
export async function GET() {
  const db = await Promise.race([
    (async () => {
      await ConnectDb();
      await mongoose.connection.db?.admin().ping();
      return "up" as const;
    })().catch(() => "down" as const),
    new Promise<"down">((resolve) => setTimeout(() => resolve("down"), 3000)),
  ]);
  const ok = db === "up";
  return NextResponse.json({ status: ok ? "ok" : "degraded", db, build: buildInfo() }, { status: ok ? 200 : 503, headers: { "cache-control": "no-store" } });
}
