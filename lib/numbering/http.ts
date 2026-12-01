import { NextResponse } from "next/server";

import { createI18nKey } from "@/lib/i18n/messages";
import { isNumberingConflictError } from "@/lib/invoice-number";

/** M02/B5: 409 when a document number could not be allocated after the retries, else null. */
export function numberingConflictResponse(error: unknown): NextResponse | null {
  if (!isNumberingConflictError(error)) return null;
  return NextResponse.json({ success: false, message: createI18nKey("numbering.conflict") }, { status: 409 });
}
