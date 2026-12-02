import mongoose from "mongoose";
import { NextResponse } from "next/server";

import ConnectDb from "@/db/connectDb";

export const dynamic = "force-dynamic";

/**
 * GET /api/health (public, M05/deploy): liveness + MongoDB reachability for load balancers, Docker and PM2 checks.
 * 200 {status: "ok", db: "up"} or 503 {status: "degraded", db: "down"}. Never returns data, configuration or errors.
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
  return NextResponse.json({ status: ok ? "ok" : "degraded", db }, { status: ok ? 200 : 503, headers: { "cache-control": "no-store" } });
}
