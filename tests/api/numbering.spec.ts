/**
 * M02/B5: /api/settings/numbering contract (settings:manage). Alpha only; the PUTs here are no-ops or
 * refused, so Alpha's numbering format never changes for the other specs.
 */
import { expect, test } from "@playwright/test";
import { z } from "zod";

import { alpha, as, beta, expectStatus, expectValidationError, send } from "./helpers";

const docSchema = z.object({
  pattern: z.string(),
  resetPolicy: z.enum(["yearly", "never"]),
  nextNumber: z.string(),
  examples: z.array(z.string()).length(3),
});

const overviewSchema = z.object({
  success: z.literal(true),
  quote: docSchema,
  invoice: docSchema,
  history: z.array(
    z.object({
      docType: z.enum(["quote", "invoice"]),
      pattern: z.string(),
      resetPolicy: z.enum(["yearly", "never"]),
      changedAt: z.string(),
      changedBy: z.string().nullable(),
      changedByName: z.string().nullable(),
    })
  ),
});

const URL = "/api/settings/numbering";
const DEFAULTS = {
  quote: { pattern: "DEV-{YYYY}-{SEQ:3}", resetPolicy: "yearly" },
  invoice: { pattern: "FAC-{YYYY}-{SEQ:3}", resetPolicy: "yearly" },
};

test.describe("GET /api/settings/numbering", () => {
  test("401 without a session", async ({ request }) => {
    await expectStatus(await send(request, "GET", URL), 401);
  });

  test("403 for a manager (no settings:manage)", async ({ request }) => {
    await expectStatus(await send(request, "GET", URL, as(alpha, "manager")), 403);
  });

  test("200 for an administrator with the default formats and next numbers", async ({ request }) => {
    const response = await send(request, "GET", URL, as(alpha));
    expect(response.status()).toBe(200);
    const body = overviewSchema.parse(await response.json());
    expect(body.invoice.pattern).toBe(DEFAULTS.invoice.pattern);
    expect(body.quote.pattern).toBe(DEFAULTS.quote.pattern);
    expect(body.invoice.nextNumber).toMatch(/^FAC-\d{4}-\d{3,}$/);
    expect(body.quote.nextNumber).toMatch(/^DEV-\d{4}-\d{3,}$/);
  });

  test("the preview equals GET /api/invoices/next-number", async ({ request }) => {
    const overview = overviewSchema.parse(await (await send(request, "GET", URL, as(alpha))).json());
    const next = await (await send(request, "GET", "/api/invoices/next-number", as(alpha))).json();
    expect(next).toEqual({ invoiceNumber: overview.invoice.nextNumber });
  });
});

test.describe("PUT /api/settings/numbering", () => {
  test("401 without a session", async ({ request }) => {
    await expectStatus(await send(request, "PUT", URL, {}, DEFAULTS), 401);
  });

  test("403 for a manager and a standard user", async ({ request }) => {
    await expectStatus(await send(request, "PUT", URL, as(alpha, "manager"), DEFAULTS), 403);
    await expectStatus(await send(request, "PUT", URL, as(alpha, "standard_user"), DEFAULTS), 403);
  });

  test("400 with the pattern code: year missing for a yearly format", async ({ request }) => {
    const body = await expectValidationError(
      await send(request, "PUT", URL, as(alpha), { invoice: { pattern: "F-{SEQ:5}", resetPolicy: "yearly" } }),
      "invoice.pattern"
    );
    expect(body.message).toContain("numbering.yearRequired");
  });

  test("400 for illegal characters, two sequences, an unknown token and a bad policy", async ({ request }) => {
    const cases: Array<[unknown, string, string]> = [
      [{ invoice: { pattern: "F#{YYYY}{SEQ:3}", resetPolicy: "yearly" } }, "invoice.pattern", "numbering.invalidCharacter"],
      [{ quote: { pattern: "{YYYY}{SEQ:3}{SEQ:2}", resetPolicy: "yearly" } }, "quote.pattern", "numbering.sequenceDuplicate"],
      [{ quote: { pattern: "{CLIENT}{YYYY}{SEQ:3}", resetPolicy: "yearly" } }, "quote.pattern", "numbering.invalidToken"],
      [{ invoice: { pattern: "FAC-{YYYY}-{SEQ:3}", resetPolicy: "monthly" } }, "invoice.resetPolicy", "numbering.invalidResetPolicy"],
      [{ invoice: { pattern: "X".repeat(41), resetPolicy: "never" } }, "invoice.pattern", "numbering.patternTooLong"],
    ];
    for (const [payload, field, code] of cases) {
      const body = await expectValidationError(await send(request, "PUT", URL, as(alpha), payload), field);
      expect(body.errors.find((error) => error.field === field)?.message).toContain(code);
    }
  });

  test("400 for an empty body", async ({ request }) => {
    await expectValidationError(await send(request, "PUT", URL, as(alpha), {}), "general");
  });

  test("409 resetPolicyLocked when invoices were already issued this year", async ({ request }) => {
    const response = await send(request, "PUT", URL, as(alpha), { invoice: { pattern: "F-{SEQ:6}", resetPolicy: "never" } });
    await expectStatus(response, 409);
    const after = overviewSchema.parse(await (await send(request, "GET", URL, as(alpha))).json());
    expect(after.invoice).toMatchObject(DEFAULTS.invoice);
  });

  test("200 for an unchanged format; companyId in the body is ignored", async ({ request }) => {
    const response = await send(request, "PUT", URL, as(alpha), { ...DEFAULTS, companyId: beta.id });
    expect(response.status()).toBe(200);
    const body = overviewSchema.parse(await response.json());
    expect(body.invoice).toMatchObject(DEFAULTS.invoice);
    expect(body.history).toEqual([]);
  });
});
