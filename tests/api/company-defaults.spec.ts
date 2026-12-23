/**
 * M02/B6: /api/settings/company-defaults contract. GET settings:view, PUT settings:manage.
 * Role defaults (lib/permissions.ts): only administrators have settings permissions, so manager,
 * standard_user and read_only all get 403. Alpha only; the one real change is restored at the end.
 */
import { expect, test } from "@playwright/test";
import { z } from "zod";

import { alpha, as, beta, expectStatus, expectValidationError, send } from "./helpers";

const text = z.object({ en: z.string().nullable(), fr: z.string().nullable() });
const template = z.object({ subject: text, body: text });

const viewSchema = z.object({
  success: z.literal(true),
  defaults: z.object({
    paymentTermsDays: z.number(),
    paymentTermsText: text,
    quoteValidityDays: z.number(),
    defaultVatRate: z.number(),
    allowedVatRates: z.array(z.number()),
    currency: z.string(),
  }),
  documentTexts: z.object({
    quoteIntro: text,
    quoteFooter: text,
    invoiceFooter: text,
    legalMentions: text,
    termsAndConditions: text,
  }),
  emailTemplates: z.object({ quoteSend: template, invoiceSend: template }),
  variables: z.array(z.string()),
});

const URL = "/api/settings/company-defaults";

test.describe("GET /api/settings/company-defaults", () => {
  test("401 without a session", async ({ request }) => {
    await expectStatus(await send(request, "GET", URL), 401);
  });

  test("403 for standard_user, manager and read_only (no settings:view by default)", async ({ request }) => {
    for (const role of ["standard_user", "manager", "read_only"] as const) {
      await expectStatus(await send(request, "GET", URL, as(alpha, role)), 403);
    }
  });

  test("200 for an administrator with the full shape", async ({ request }) => {
    const response = await send(request, "GET", URL, as(alpha));
    expect(response.status()).toBe(200);
    const body = viewSchema.parse(await response.json());
    expect(body.variables).toEqual(["clientName", "documentNumber", "amount", "dueDate", "companyName", "link", "supplierName", "projectName"]);
    expect(body.defaults.allowedVatRates).toContain(body.defaults.defaultVatRate);
  });
});

test.describe("PUT /api/settings/company-defaults", () => {
  test("401 without a session, 403 for a manager", async ({ request }) => {
    await expectStatus(await send(request, "PUT", URL, {}, { defaults: { paymentTermsDays: 30 } }), 401);
    await expectStatus(await send(request, "PUT", URL, as(alpha, "manager"), { defaults: { paymentTermsDays: 30 } }), 403);
  });

  test("400 shapes: invalid days, default VAT outside the allowed rates, empty body", async ({ request }) => {
    await expectValidationError(await send(request, "PUT", URL, as(alpha), { defaults: { paymentTermsDays: 400 } }), "defaults.paymentTermsDays");
    await expectValidationError(
      await send(request, "PUT", URL, as(alpha), { defaults: { defaultVatRate: 9, allowedVatRates: [0, 17] } }),
      "defaults.defaultVatRate"
    );
    await expectValidationError(await send(request, "PUT", URL, as(alpha), {}), "general");
  });

  test("400 lists unknown template variables", async ({ request }) => {
    const response = await send(request, "PUT", URL, as(alpha), {
      emailTemplates: { invoiceSend: { body: { en: "Hi {{clientName}}, pay {{total}} via {{iban}}" } } },
    });
    await expectValidationError(response, "emailTemplates.invoiceSend.body.en");
    // expectValidationError parses the standard shape only; the extra key is read from the raw body.
    expect(((await response.json()) as { unknownVariables: Record<string, string[]> }).unknownVariables).toEqual({
      "emailTemplates.invoiceSend.body.en": ["total", "iban"],
    });
  });

  test.describe.serial("happy path", () => {
    test("200 saves a legal mention (HTML stripped), ignores companyId, then restores it", async ({ request }) => {
      const response = await send(request, "PUT", URL, as(alpha), {
        companyId: beta.id,
        documentTexts: { legalMentions: { en: "<b>API spec</b> legal mention" } },
      });
      expect(response.status(), await response.text()).toBe(200);
      const body = viewSchema.parse(await response.json());
      expect(body.documentTexts.legalMentions.en).toBe("API spec legal mention");

      const betaView = await send(request, "GET", URL, as(beta));
      expect(viewSchema.parse(await betaView.json()).documentTexts.legalMentions.en).not.toBe("API spec legal mention");

      const restored = await send(request, "PUT", URL, as(alpha), { documentTexts: { legalMentions: { en: null } } });
      expect(viewSchema.parse(await restored.json()).documentTexts.legalMentions.en).toBeNull();
    });
  });
});
