import { z } from "zod";

import { createI18nKey } from "@/lib/i18n/messages";
import { MAX_PATTERN_LENGTH, RESET_POLICIES, validatePattern } from "@/lib/numbering/pattern";

/**
 * M02/B5: PUT /api/settings/numbering body. Unknown keys (companyId, history…) are stripped.
 * Pattern errors carry the message key numbering.<code> (lib/numbering/pattern.ts PatternErrorCode).
 */
const numberingDocSchema = z
  .object({
    pattern: z
      .string({ message: createI18nKey("numbering.patternRequired") })
      .max(MAX_PATTERN_LENGTH, { message: createI18nKey("numbering.patternTooLong") }),
    resetPolicy: z.enum(RESET_POLICIES, { message: createI18nKey("numbering.invalidResetPolicy") }),
  })
  .superRefine((value, ctx) => {
    const result = validatePattern(value.pattern, value.resetPolicy);
    if (!result.ok) {
      ctx.addIssue({ code: "custom", path: ["pattern"], message: createI18nKey(`numbering.${result.code}`) });
    }
  });

export const updateNumberingSchema = z
  .object({
    quote: numberingDocSchema.optional(),
    invoice: numberingDocSchema.optional(),
  })
  .refine((value) => Boolean(value.quote || value.invoice), {
    message: createI18nKey("numbering.nothingToUpdate"),
    path: ["general"],
  });

export type UpdateNumberingBody = z.infer<typeof updateNumberingSchema>;
