/**
 * M05/B3: helpers of the checklist routes (server-only).
 */
import { NextResponse } from "next/server";

import type { ChecklistActor } from "@/db/repository/checklist";
import type { CompanyRouteAccess } from "@/lib/company-route-access";
import { failureResponse } from "@/lib/projects/http";

type Granted = Extract<CompanyRouteAccess, { success: true }>;

export function checklistActorOf(auth: Granted): ChecklistActor {
  return { userId: auth.user.id, canManage: auth.permissions.canManage };
}

/** Failures that carry a machine code (completion guard: missing[]) keep it in the body. */
export function checklistFailure(failure: { status: number; message: string; field?: string; code?: string; missing?: unknown[] }): NextResponse {
  if (failure.code) return NextResponse.json({ success: false, message: failure.message, code: failure.code, ...(failure.missing ? { missing: failure.missing } : {}) }, { status: failure.status });
  return failureResponse(failure);
}
