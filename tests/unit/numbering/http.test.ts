/** M02/T1: lib/numbering/http.ts (409 on numbering conflicts). */
import { describe, expect, it } from "vitest";

import { NumberingConflictError } from "@/lib/invoice-number";
import { numberingConflictResponse } from "@/lib/numbering/http";

describe("numberingConflictResponse", () => {
  it.each(["invoice", "quote"] as const)("answers 409 numbering.conflict for a %s allocation conflict", async (docType) => {
    const response = numberingConflictResponse(new NumberingConflictError(docType));
    expect(response?.status).toBe(409);
    expect(await response?.json()).toEqual({ success: false, message: "__i18n__:numbering.conflict" });
  });

  it.each([new Error("boom"), null, "conflict", { code: "numbering.conflict" }])("returns null for anything else (%s)", (error) => {
    expect(numberingConflictResponse(error)).toBeNull();
  });
});
