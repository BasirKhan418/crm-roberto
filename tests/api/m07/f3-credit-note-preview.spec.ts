/**
 * M07/F3 (T3): GET / POST /api/invoices/[id]/credit-note/preview — the credit-note dialog's read-only companion of
 * POST /api/invoices/[id]/credit-note. On a project this spec creates from its own accepted quote (100 m² × 100.00 €
 * HT, VAT 17 %) with one "full" invoice — never on the seeded projects. Covers 401, 403 by role, 404 unknown / other
 * company, 400 validation, 409 on a credit note, strict response schemas, and that previews consume nothing (no
 * number, no credit, creditable quantities only move after a real credit note).
 */
import { randomUUID } from "crypto";

import { expect, test } from "@playwright/test";
import { z } from "zod";

import { alpha, as, beta, expectStatus, expectValidationError, send, UNKNOWN_ID } from "../helpers";
import { removeOwnProject, removeOwnQuote } from "./m07-cleanup";

const money = z.number().int();
const contextSchema = z
  .object({
    success: z.literal(true),
    item: z
      .object({
        invoiceId: z.string(),
        invoiceNumber: z.string(),
        invoiceKind: z.enum(["standard", "advance", "progress", "final"]),
        totalExcludingTax: money,
        creditedAmountExclTax: money,
        availableExclTax: money,
        lines: z.array(
          z
            .object({
              workItemId: z.string(),
              number: z.string().nullable(),
              description: z.string(),
              unit: z.string().nullable(),
              billedQuantity: z.number(),
              creditableQuantity: z.number(),
            })
            .strict()
        ),
      })
      .strict(),
  })
  .strict();
const previewSchema = z
  .object({
    success: z.literal(true),
    item: z
      .object({
        amountExclTax: money,
        totals: z.object({ totalExcludingTax: money, totalVat: money, totalIncludingTax: money }).strict(),
        vatByRate: z.array(z.object({ vatRate: z.number(), amountExclTax: money, vatAmount: money }).strict()),
        quantityReductions: z.array(z.object({ workItemId: z.string(), quantity: z.number() }).strict()),
        progressLines: z.array(z.object({ workItemId: z.string(), thisQuantity: z.number(), thisAmountExclTax: money }).passthrough()),
      })
      .strict(),
  })
  .strict();

const PAST_DAY = `${new Date().getUTCFullYear() - 1}-11-16`;
const FUTURE_DAY = `${new Date().getUTCFullYear() + 1}-12-31`;

let projectId = "";
let finalId = "";
const admin = () => as(alpha);
const previewUrl = (id: string) => `/api/invoices/${id}/credit-note/preview`;

test.describe.configure({ mode: "serial" });

test.beforeAll(async ({ request }) => {
  const created = await send(request, "POST", "/api/quotes", admin(), {
    clientId: alpha.clients[0],
    subject: `M07 F3 credit preview ${randomUUID()}`,
    lineItems: [
      { kind: "section", number: "1", level: 0, name: "ÉTANCHÉITÉ", quantity: 0, unitPriceExcludingTax: 0, vatRate: 17 },
      { kind: "item", number: "1.1", level: 1, unit: "m²", name: "Étanchéité toiture", quantity: 100, unitPriceExcludingTax: 10000, vatRate: 17 },
    ],
  });
  expect(created.status(), await created.text()).toBe(201);
  const quoteId = (await created.json()).data._id;
  for (const to of ["sent", "accepted"]) expect((await send(request, "PATCH", `/api/quotes/${quoteId}/status`, admin(), { to })).status()).toBe(200);
  const project = await send(request, "POST", `/api/quotes/${quoteId}/create-project`, admin(), { status: "planned" });
  expect(project.status(), await project.text()).toBe(201);
  projectId = (await project.json()).project._id;
  await removeOwnQuote(request, quoteId);
  const issued = await send(request, "POST", `/api/projects/${projectId}/billing/issue`, admin(), { kind: "full", date: PAST_DAY, dueDate: FUTURE_DAY });
  expect(issued.status(), await issued.text()).toBe(201);
  finalId = (await issued.json()).item._id;
});

test.afterAll(async ({ request }) => {
  await removeOwnProject(request, projectId);
});

test("401 without a session; 403 without invoices:manage; 404 unknown / other company / malformed", async ({ request }) => {
  await expectStatus(await send(request, "GET", previewUrl(finalId)), 401);
  await expectStatus(await send(request, "POST", previewUrl(finalId), {}, { amountExclTax: 100 }), 401);
  for (const role of ["technician", "read_only"] as const) {
    await expectStatus(await send(request, "GET", previewUrl(finalId), as(alpha, role)), 403);
    await expectStatus(await send(request, "POST", previewUrl(finalId), as(alpha, role), { amountExclTax: 100 }), 403);
  }
  for (const id of [UNKNOWN_ID, beta.invoices.issued, "not-an-id"]) {
    await expectStatus(await send(request, "GET", previewUrl(id), admin()), 404);
    await expectStatus(await send(request, "POST", previewUrl(id), admin(), { amountExclTax: 100 }), 404);
  }
});

test("context, previews by amount and by quantity (nothing consumed), 400 / 409, then a real credit note moves the context", async ({ request }) => {
  const context = contextSchema.parse(await (await send(request, "GET", previewUrl(finalId), admin())).json()).item;
  expect(context).toMatchObject({ invoiceId: finalId, invoiceKind: "final", totalExcludingTax: 1000000, creditedAmountExclTax: 0, availableExclTax: 1000000 });
  expect(context.lines).toHaveLength(1);
  const workItemId = context.lines[0].workItemId;
  expect(context.lines[0]).toMatchObject({ number: "1.1", unit: "m²", billedQuantity: 100, creditableQuantity: 100 });

  const byAmount = previewSchema.parse(await (await send(request, "POST", previewUrl(finalId), admin(), { amountExclTax: 20000, reason: "ignored" })).json()).item;
  expect(byAmount).toMatchObject({ amountExclTax: 20000, totals: { totalExcludingTax: 20000, totalVat: 3400, totalIncludingTax: 23400 }, quantityReductions: [], progressLines: [] });
  const byLines = previewSchema.parse(await (await send(request, "POST", previewUrl(finalId), admin(), { lines: [{ workItemId, quantity: 10 }] })).json()).item;
  expect(byLines).toMatchObject({ amountExclTax: 100000, totals: { totalExcludingTax: 100000, totalVat: 17000, totalIncludingTax: 117000 }, quantityReductions: [{ workItemId, quantity: 10 }] });

  // 400: neither / both; 409: above what is left; 400: a quantity above what the line billed.
  await expectValidationError(await send(request, "POST", previewUrl(finalId), admin(), {}), "amountExclTax");
  await expectValidationError(await send(request, "POST", previewUrl(finalId), admin(), { amountExclTax: 100, lines: [{ workItemId, quantity: 1 }] }), "amountExclTax");
  await expectStatus(await send(request, "POST", previewUrl(finalId), admin(), { amountExclTax: 1000001 }), 409, "__i18n__:creditNotes.exceedsInvoice");
  await expectStatus(await send(request, "POST", previewUrl(finalId), admin(), { lines: [{ workItemId, quantity: 101 }] }), 400, "__i18n__:creditNotes.lineInvalid");

  // Previews saved nothing.
  const summary = (await (await send(request, "GET", `/api/projects/${projectId}/billing/summary`, admin())).json()).item;
  expect(summary.creditNotes).toEqual([]);
  expect(contextSchema.parse(await (await send(request, "GET", previewUrl(finalId), admin())).json()).item).toEqual(context);

  // A real credit note of 10 m² → the context shows 90 m² creditable and 9,000.00 € left; the credit note itself → 409.
  const credit = await send(request, "POST", `/api/invoices/${finalId}/credit-note`, admin(), { lines: [{ workItemId, quantity: 10 }], reason: "Surface remesurée" });
  expect(credit.status(), await credit.text()).toBe(201);
  const creditId = (await credit.json()).item._id;
  const after = contextSchema.parse(await (await send(request, "GET", previewUrl(finalId), admin())).json()).item;
  expect(after).toMatchObject({ creditedAmountExclTax: 100000, availableExclTax: 900000 });
  expect(after.lines[0]).toMatchObject({ billedQuantity: 100, creditableQuantity: 90 });
  await expectStatus(await send(request, "GET", previewUrl(creditId), admin()), 409, "__i18n__:creditNotes.notCreditable");
  await expectStatus(await send(request, "POST", previewUrl(creditId), admin(), { amountExclTax: 100 }), 409, "__i18n__:creditNotes.notCreditable");
});

test("a standard invoice: amount only (no lines)", async ({ request }) => {
  const context = contextSchema.parse(await (await send(request, "GET", previewUrl(alpha.invoices.issued), admin())).json()).item;
  expect(context.invoiceKind).toBe("standard");
  expect(context.lines).toEqual([]);
  expect(context.availableExclTax).toBeGreaterThan(0);
});
