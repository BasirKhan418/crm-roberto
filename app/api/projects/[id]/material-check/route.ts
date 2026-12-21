import { NextRequest, NextResponse } from "next/server";

import { getMaterialCheck } from "@/db/repository/material-check";
import { authorizeCompanyRoute } from "@/lib/company-route-access";
import { projectGate } from "@/lib/materials/api";
import { internalError } from "@/lib/projects/http";

type RouteParams = { params: Promise<{ id: string }> };

/**
 * Client spec 21 Dec 2026 §5.6: GET /api/projects/[id]/material-check (materials:view + project access) — per article:
 * planned in the quote / ordered / delivered / installed (progress) and the gaps. Quantities only.
 */
export async function GET(_request: NextRequest, { params }: RouteParams) {
  try {
    const auth = await authorizeCompanyRoute({ moduleKey: "materials", action: "view", feature: "construction" });
    if (!auth.success) return auth.response;
    const { id } = await params;
    const gate = await projectGate(auth, id);
    if (!gate.ok) return gate.response;
    const result = await getMaterialCheck({ companyId: auth.companyObjectId, projectId: gate.project._id });
    return NextResponse.json({ success: true, ...result });
  } catch (error) {
    return internalError("GET /api/projects/[id]/material-check", error);
  }
}
