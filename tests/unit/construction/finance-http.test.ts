/**
 * M07/B1: every FinanceError code maps to a status and to an i18n key that exists in EN and FR.
 */
import { describe, expect, it } from "vitest";

import { financeErrorHttp, type FinanceErrorContext } from "@/lib/construction/finance-http";
import { FINANCE_ERROR_CODES } from "@/lib/construction/project-finance";
import { translate } from "@/lib/i18n/messages";

const CONTEXTS: FinanceErrorContext[] = ["progress", "amendments", "billing", "creditNotes"];

describe("financeErrorHttp", () => {
  it.each(FINANCE_ERROR_CODES.flatMap((code) => CONTEXTS.map((context) => ({ code, context }))))("$code in $context", ({ code, context }) => {
    const { status, messageKey } = financeErrorHttp(code, context);
    expect([400, 409]).toContain(status);
    for (const locale of ["en", "fr"] as const) expect(translate(locale, messageKey)).not.toBe(messageKey);
  });

  it("context-specific keys", () => {
    expect(financeErrorHttp("QUANTITY_NEGATIVE", "amendments").messageKey).toBe("amendments.quantityNegative");
    expect(financeErrorHttp("QUANTITY_NEGATIVE", "progress").messageKey).toBe("progress.quantityNegative");
    expect(financeErrorHttp("WORKITEM_REMOVED", "progress")).toEqual({ status: 409, messageKey: "progress.workItemRemoved" });
    expect(financeErrorHttp("WORKITEM_NOT_FOUND", "amendments")).toEqual({ status: 400, messageKey: "amendments.workItemNotFound" });
    expect(financeErrorHttp("REMOVAL_EXCEEDS_UNINVOICED", "amendments")).toEqual({ status: 409, messageKey: "amendments.removalExceedsUninvoiced" });
  });
});
