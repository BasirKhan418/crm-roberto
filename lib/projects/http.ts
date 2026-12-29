/**
 * M03/B1: shared helpers of the project routes (Business Center).
 */
import { NextResponse } from "next/server";

import { isMissingFile, missingFileJson } from "@/lib/storage/missing-file";
import type { ProjectAccess } from "@/db/repository/project";
import type { CompanyRouteAccess } from "@/lib/company-route-access";
import { createI18nKey } from "@/lib/i18n/messages";
import { trialErrorResponse } from "@/lib/trial/http";

type Granted = Extract<CompanyRouteAccess, { success: true }>;

/** Visibility context of the caller (role + projects:manage), computed from the authorizer result. */
export function projectAccessOf(auth: Granted, canManage = auth.permissions.canManage): ProjectAccess {
  return { userId: auth.user.id, role: String(auth.user.role ?? ""), canManage };
}

/** Repository failure → JSON response (validation-like shape when the failure names a field). */
/** `details`: extra payload of the failure (e.g. the existing record of a 409 duplicate). */
/** `code` (client report 18 Dec 2026 I4): "project_read_only" of the shared project write guard reaches the body. */
export function failureResponse(failure: { status: number; message: string; field?: string; code?: string; details?: Record<string, unknown> }): NextResponse {
  const code = typeof (failure as { code?: unknown }).code === "string" ? { code: (failure as { code: string }).code } : {};
  if (failure.field && failure.status === 400) {
    return NextResponse.json(
      {
        success: false,
        message: failure.message,
        errors: [{ field: failure.field, message: failure.message, code: "custom" }],
        fieldErrors: { [failure.field]: [failure.message] },
        missingFields: [],
      },
      { status: 400 }
    );
  }
  return NextResponse.json({ success: false, message: failure.message, ...code, ...(failure.field ? { field: failure.field } : {}), ...(failure.details ?? {}) }, { status: failure.status });
}

export function internalError(label: string, error: unknown): NextResponse {
  // A trial limit hit deep in a service (PDF generation…) is the 402 "subscribe" answer, not a server error.
  const trialAnswer = trialErrorResponse(error);
  if (trialAnswer) return trialAnswer;
  // Client report 29 Dec 2026: a file missing from the storage is said clearly; it is not a server error.
  if (isMissingFile(error)) {
    console.warn(`[${label}] stored file missing`);
    return missingFileJson();
  }
  console.error(`[${label}]`, error);
  return NextResponse.json({ success: false, message: createI18nKey("serverMessages.internalError") }, { status: 500 });
}

export async function readJson(request: Request): Promise<unknown> {
  try {
    return await request.json();
  } catch {
    return null;
  }
}
