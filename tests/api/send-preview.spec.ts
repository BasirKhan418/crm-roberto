/**
 * M02/T3: API contract of GET /api/quotes/[id]/send and GET /api/invoices/[id]/send (send-modal prefill,
 * F5/D42). Alpha only. The French template is set for the 200 case and restored in `finally`, so Alpha's
 * company defaults stay unchanged (other specs send in English).
 */
import { expect, test, type APIRequestContext } from "@playwright/test";
import { z } from "zod";

import { alpha, as, beta, expectStatus, send, UNKNOWN_ID } from "./helpers";

const basePreview = { success: z.literal(true), subject: z.string().nullable(), body: z.string().nullable() };
/** Quotes also carry what the send dialog warns about (test report C8, v3 C11 / I25). */
const PREVIEW_SCHEMAS = {
  quotes: z
    .object({
      ...basePreview,
      missingCompanyInfo: z.array(z.string()),
      zeroTotal: z.boolean(),
      unpricedLines: z.number().int().min(0),
      quoteSubject: z.string().nullable(),
      senderName: z.string().nullable(),
    })
    .strict(),
  invoices: z.object(basePreview).strict(),
};
const DEFAULTS_URL = "/api/settings/company-defaults";

type Kind = "quoteSend" | "invoiceSend";
type Templates = Record<Kind, { subject: { en: string | null; fr: string | null }; body: { en: string | null; fr: string | null } }>;

async function currentTemplates(request: APIRequestContext): Promise<Templates> {
  const response = await send(request, "GET", DEFAULTS_URL, as(alpha));
  expect(response.status()).toBe(200);
  return ((await response.json()) as { emailTemplates: Templates }).emailTemplates;
}

const CASES = [
  { doc: "quotes" as const, kind: "quoteSend" as const, id: alpha.quotes.draft, foreign: beta.quotes.draft },
  { doc: "invoices" as const, kind: "invoiceSend" as const, id: alpha.invoices.issued, foreign: beta.invoices.issued },
];

for (const item of CASES) {
  test.describe(`GET /api/${item.doc}/[id]/send`, () => {
    const previewSchema = PREVIEW_SCHEMAS[item.doc];
    const url = (id: string, locale = "en") => `/api/${item.doc}/${id}/send?locale=${locale}`;

    test("401 without a session", async ({ request }) => {
      await expectStatus(await send(request, "GET", url(item.id)), 401);
    });

    test("403 for a secretary (view only, no manage)", async ({ request }) => {
      await expectStatus(await send(request, "GET", url(item.id), as(alpha, "secretary")), 403);
    });

    test("404 for an unknown id, a malformed id and another company's document", async ({ request }) => {
      await expectStatus(await send(request, "GET", url(UNKNOWN_ID), as(alpha)), 404);
      await expectStatus(await send(request, "GET", url("not-an-id"), as(alpha)), 404);
      const foreign = await send(request, "GET", url(item.foreign), as(alpha));
      expect(foreign.status()).toBe(404);
      expect(await foreign.text()).not.toContain(item.foreign);
    });

    test("200 with null subject and body when the company has no template for the locale", async ({ request }) => {
      const templates = await currentTemplates(request);
      test.skip(Boolean(templates[item.kind].subject.en || templates[item.kind].body.en), "Alpha has an English template");
      const response = await send(request, "GET", url(item.id), as(alpha));
      expect(response.status()).toBe(200);
      expect(previewSchema.parse(await response.json())).toMatchObject({ success: true, subject: null, body: null });
    });

    test("200 renders the French template; {{link}} stays literal until sending", async ({ request }) => {
      const original = await currentTemplates(request);
      try {
        const saved = await send(request, "PUT", DEFAULTS_URL, as(alpha), {
          emailTemplates: {
            [item.kind]: {
              subject: { fr: "Document {{documentNumber}} pour {{clientName}}" },
              body: { fr: "Bonjour {{clientName}},\nMontant : {{amount}}.\n{{link}}" },
            },
          },
        });
        expect(saved.status(), await saved.text()).toBe(200);

        const response = await send(request, "GET", url(item.id, "fr"), as(alpha));
        expect(response.status()).toBe(200);
        const body = previewSchema.parse(await response.json());
        expect(body.subject).toMatch(/^Document \S+ pour .+$/);
        expect(body.subject).not.toContain("{{");
        expect(body.body).toContain("{{link}}");
        expect(body.body).toMatch(/Montant : .*€/);
        // English has no template: still null.
        expect(previewSchema.parse(await (await send(request, "GET", url(item.id, "en"), as(alpha))).json()).subject).toBe(
          original[item.kind].subject.en
        );
      } finally {
        const restore = await send(request, "PUT", DEFAULTS_URL, as(alpha), {
          emailTemplates: { [item.kind]: { subject: { fr: original[item.kind].subject.fr }, body: { fr: original[item.kind].body.fr } } },
        });
        expect(restore.status(), await restore.text()).toBe(200);
      }
    });
  });
}
