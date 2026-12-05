/**
 * M09/B6: small HTTP helpers shared by the template routes (route files export handlers only).
 */
import { NextResponse } from "next/server";
import { createI18nKey } from "@/lib/i18n/messages";

export async function readJsonBody(request: Request): Promise<unknown> {
  try {
    return await request.json();
  } catch {
    return null;
  }
}

/** Repository failure → JSON `{ success: false, message, issues? }` with its status. */
export function templateFailure(result: { status: number; message: string; issues?: Array<{ path: string; message: string }> }) {
  return NextResponse.json(
    {
      success: false,
      message: result.message,
      ...(result.issues ? { errors: result.issues.map((issue) => ({ field: issue.path || "general", message: issue.message, code: "custom" })) } : {}),
    },
    { status: result.status }
  );
}

export function templateInternalError(label: string, error: unknown) {
  console.error(label, error);
  return NextResponse.json({ success: false, message: createI18nKey("serverMessages.internalError") }, { status: 500 });
}
