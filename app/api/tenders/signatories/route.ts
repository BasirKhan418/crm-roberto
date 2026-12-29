import { NextResponse } from "next/server";

import ConnectDb from "@/db/connectDb";
import User from "@/db/models/User";
import { authorizeCompanyRoute } from "@/lib/company-route-access";
import { plannableUserFilter } from "@/db/repository/planning";
import { internalError } from "@/lib/projects/http";

/**
 * GET /api/tenders/signatories (tenders:view, feature construction) — client report 28 Dec 2026: the active members of
 * the company who can sign an offer letter, with their position. Names and positions only.
 */
export async function GET() {
  try {
    const auth = await authorizeCompanyRoute({ moduleKey: "tenders", action: "view", feature: "construction" });
    if (!auth.success) return auth.response;
    await ConnectDb();
    const rows = await User.find(plannableUserFilter(auth.companyObjectId))
      .select("_id name jobTitle")
      .sort({ name: 1, _id: 1 })
      .limit(1000)
      .lean<Array<{ _id: unknown; name?: string; jobTitle?: string | null }>>();
    return NextResponse.json({
      success: true,
      currentUserId: String(auth.user.id),
      items: rows.filter((row) => row.name?.trim()).map((row) => ({ _id: String(row._id), name: row.name!.trim(), jobTitle: row.jobTitle?.trim() || null })),
    });
  } catch (error) {
    return internalError("GET /api/tenders/signatories", error);
  }
}
