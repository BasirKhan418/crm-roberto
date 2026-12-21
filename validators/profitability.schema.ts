/**
 * M03/B6: profitability query + cost-rate validators. Messages are i18n keys (profitability.validation.*).
 */
import { z } from "zod";

import { dayString } from "@/validators/time-entry.schema";

const range = {
  from: dayString.optional(),
  to: dayString.optional(),
};
const rangeOrdered = (data: { from?: string; to?: string }) => !data.from || !data.to || data.from <= data.to;

/** GET /api/projects/[id]/profitability?from&to (both optional: all time). */
export const projectProfitabilityQuerySchema = z
  .object(range)
  .strip()
  .refine(rangeOrdered, { message: "profitability.validation.invalidRange", path: ["to"] });

/** GET /api/profitability?groupBy=project|client|month&from&to. */
export const profitabilityQuerySchema = z
  .object({
    groupBy: z.enum(["project", "client", "month"], { message: "profitability.validation.invalidGroupBy" }).default("project"),
    ...range,
  })
  .strip()
  .refine(rangeOrdered, { message: "profitability.validation.invalidRange", path: ["to"] });

/** PATCH /api/settings/users/[id]/cost-rate: EUR per hour excl. VAT, 2 decimals, null clears it. */
export const costRateSchema = z
  .object({
    hourlyCostRate: z
      .number({ message: "profitability.validation.invalidCostRate" })
      .min(0, "profitability.validation.invalidCostRate")
      .max(10000, "profitability.validation.invalidCostRate")
      .refine((value) => Number.isInteger(Math.round(value * 100)) && Math.abs(value * 100 - Math.round(value * 100)) < 1e-6, "profitability.validation.invalidCostRate")
      .nullable(),
  })
  .strip();

export type ProfitabilityQuery = z.infer<typeof profitabilityQuerySchema>;

/** Client spec 21 Dec 2026 §3.4: PATCH /api/settings/users/[id]/price-visibility — false hides prices, null = role. */
export const priceVisibilitySchema = z
  .object({
    canSeePrices: z.boolean({ message: "profitability.validation.invalidPriceVisibility" }).nullable(),
  })
  .strip();
