/**
 * M05/B6: GET /api/me/work query (from/to Luxembourg days, at most 31 days; asOf test-only, ignored elsewhere).
 */
import { z } from "zod";

import { createI18nKey as i18nKey } from "@/lib/i18n/messages";
import { daySpan, isDayString } from "@/lib/planning/constants";

export const MY_WORK_MAX_DAYS = 31;

const day = z.string().trim().refine(isDayString, { message: i18nKey("field.validation.invalidDate") });

export const myWorkQuerySchema = z
  .object({ from: day.optional(), to: day.optional(), asOf: z.string().optional() })
  .strip()
  .superRefine((value, ctx) => {
    if (value.from && value.to) {
      if (value.to < value.from) ctx.addIssue({ code: "custom", path: ["to"], message: i18nKey("field.validation.endBeforeStart") });
      else if (daySpan(value.from, value.to) > MY_WORK_MAX_DAYS) ctx.addIssue({ code: "custom", path: ["to"], message: i18nKey("field.validation.rangeTooLong") });
    }
  });
export type MyWorkQuery = z.infer<typeof myWorkQuerySchema>;
