/**
 * M02/T3: GET /api/settings/numbering exposes the additive `nextSequence` (D40) used by the settings page
 * preview, consistent with `nextNumber`. Read-only (Alpha's numbering is not changed).
 */
import { expect, test } from "@playwright/test";
import { z } from "zod";

import { renderNumber } from "../../lib/numbering/pattern";
import { alpha, as, send } from "./helpers";

const docSchema = z.object({
  pattern: z.string(),
  resetPolicy: z.enum(["yearly", "never"]),
  nextNumber: z.string(),
  nextSequence: z.number().int().min(1),
  examples: z.array(z.string()).length(3),
});
const overviewSchema = z.object({ success: z.literal(true), quote: docSchema, invoice: docSchema, history: z.array(z.unknown()) });

test("nextSequence is the sequence of nextNumber, for quotes and invoices", async ({ request }) => {
  const response = await send(request, "GET", "/api/settings/numbering", as(alpha));
  expect(response.status()).toBe(200);
  const body = overviewSchema.parse(await response.json());
  for (const doc of [body.quote, body.invoice]) {
    expect(renderNumber(doc.pattern, { date: new Date(), seq: doc.nextSequence })).toBe(doc.nextNumber);
    expect(doc.examples[0]).toBe(doc.nextNumber);
  }
});
