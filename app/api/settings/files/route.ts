import { NextResponse } from "next/server";

import { checkCompanyFiles, missingFileView } from "@/db/repository/file-recovery";
import { authorizeCompanyRoute } from "@/lib/company-route-access";
import { internalError } from "@/lib/projects/http";

/** GET /api/settings/files (settings:manage): how many files the records point to and which ones the storage does not have. */
export async function GET() {
  try {
    const auth = await authorizeCompanyRoute({ moduleKey: "settings", action: "manage" });
    if (!auth.success) return auth.response;
    const { total, missing } = await checkCompanyFiles(auth.companyObjectId);
    return NextResponse.json({ success: true, total, missing: missing.map(missingFileView) });
  } catch (error) {
    return internalError("GET /api/settings/files", error);
  }
}
