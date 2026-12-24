/**
 * M07/B5 (T3): project billing API contract on Alpha, on a project this spec creates from its own accepted quote
 * (100 m² × 100.00 € HT, VAT 17 %) — never on the seeded projects. Covers summary / preview / issue (401, 403 by role
 * and without projectFinancials:view, 404 unknown / other company, 400 validation, 409 nothing to invoice / advance
 * over the contract, happy paths with strict Zod schemas), the immutability of issued project invoices (409), credit
 * notes (201 / 409 / 400) and the multi-recipient send (3 recipients + cc land in the outbox). Beta (construction
 * OFF) is covered in m02-feature-flags.spec.ts (CONSTRUCTION_CALLS).
 */
import { randomUUID } from "crypto";

import { expect, test } from "@playwright/test";
import { z } from "zod";

import { alpha, as, beta, expectStatus, expectValidationError, send, UNKNOWN_ID } from "../helpers";
import { removeOwnProject, removeOwnQuote } from "./m07-cleanup";

const money = z.number().int();
const totals = z.object({ totalExcludingTax: money, totalVat: money, totalIncludingTax: money }).strict();
const vatPart = z.object({ vatRate: z.number(), amountExclTax: money, vatAmount: money }).strict();
const progressLine = z
  .object({
    workItemId: z.string(),
    number: z.string().nullable(),
    description: z.string(),
    unit: z.string().nullable(),
    contractQuantity: z.number(),
    unitPriceExclTax: money,
    vatRate: z.number(),
    previousQuantity: z.number(),
    cumulativeQuantity: z.number(),
    thisQuantity: z.number(),
    cumulativePercent: z.number(),
    thisAmountExclTax: money,
  })
  .strict();
const lineItem = z
  .object({
    lineType: z.literal("item"),
    name: z.string(),
    quantity: z.number(),
    unitPriceExcludingTax: money,
    baseUnitPriceExcludingTax: money,
    discountPercentage: z.literal(0),
    vatRate: z.number(),
    totalExcludingTaxBeforeDiscount: money,
    discountAmountExcludingTax: z.literal(0),
    totalExcludingTax: money,
    vatAmount: money,
    totalIncludingTax: money,
    kind: z.literal("item"),
    number: z.string().nullable(),
    level: z.literal(0),
    unit: z.string().nullable(),
  })
  .strict();
const draftSchema = z
  .object({
    success: z.literal(true),
    item: z
      .object({
        kind: z.enum(["advance", "progress", "final", "full"]),
        invoiceKind: z.enum(["advance", "progress", "final"]),
        totals,
        vatByRate: z.array(vatPart),
        lineItems: z.array(lineItem),
        progressLines: z.array(progressLine),
        advanceRecovery: z.object({ amountExclTax: money, vatByRate: z.array(vatPart) }).strict(),
        advanceSettings: z.object({ mode: z.enum(["percent", "fixed"]), value: z.number(), baseContractTotal: money }).strict().nullable(),
        workBilled: money,
        warnings: z.array(z.object({ code: z.string(), workItemId: z.string(), previousQuantity: z.number(), cumulativeQuantity: z.number() }).strict()),
        after: z.object({ C0: money, A: money, CT: money, I: money, R: money, WB: money }).strict(),
        recoveryMode: z.enum(["prorata", "final"]),
        // Test report C6: withheld on progress / final invoices when the schedule carries a percentage.
        retention: z.object({ percent: z.number(), amount: money, netToPay: money }).strict().nullable(),
      })
      .strict(),
  })
  .strict();
const issuedSchema = z
  .object({
    success: z.literal(true),
    item: z.object({ _id: z.string(), invoiceNumber: z.string().regex(/^FAC-\d{4}-\d{3,}$/), invoiceKind: z.enum(["advance", "progress", "final"]), totals, warnings: z.array(z.unknown()) }).strict(),
    send: z.union([z.null(), z.object({ ok: z.boolean(), delivery: z.enum(["sent", "queued"]).optional(), to: z.array(z.string()).optional(), cc: z.array(z.string()).optional(), message: z.string().optional() }).strict()]),
  })
  .strict();
const scheduleSchema = z
  .object({
    advanceRecoveryMode: z.enum(["prorata", "final"]),
    // Test report C6: retenue de garantie.
    retentionPercent: z.number().min(0),
    retentionReleaseDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).nullable(),
    // Client spec 21 Dec 2026 §4.1: release after the reception, or a bank guarantee.
    retentionMonths: z.number().nullable(),
    retentionMode: z.enum(["retention", "bank_guarantee"]),
    bankGuarantee: z.object({ number: z.string().nullable(), bank: z.string().nullable(), amount: z.number().nullable(), expiryDate: z.string().nullable(), documentId: z.string().nullable(), documentName: z.string().nullable(), documentUrl: z.string().nullable() }).strict().nullable(),
    receptionDate: z.string().nullable(),
    retentionRelease: z.object({ releaseDay: z.string().nullable(), basis: z.enum(["reception", "awaitingReception", "fixedDate", "none"]) }).strict(),
    entries: z.array(
      z
        .object({
          _id: z.string(),
          type: z.enum(["advance", "progress", "final", "fixed"]),
          mode: z.enum(["percent", "fixed", "from_progress"]),
          value: z.number().nullable(),
          label: z.string().nullable(),
          plannedDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
          status: z.enum(["planned", "proposed", "issued", "skipped"]),
          proposedAt: z.string().nullable(),
          invoiceId: z.string().nullable(),
          autoPropose: z.boolean(),
        })
        .strict()
    ),
    updatedAt: z.string().nullable(),
  })
  .strict();
const summarySchema = z
  .object({
    success: z.literal(true),
    item: z
      .object({
        C0: money,
        A: money,
        CT: money,
        W: money,
        ADV: money,
        WB: money,
        REC: money,
        I: money,
        INV_TTC: money,
        PAID: money,
        OUT: money,
        R: money,
        WNI: money,
        percentComplete: z.number(),
        perWorkItem: z.array(z.object({ workItemId: z.string(), contractValue: money, completedValue: money, invoicedValue: money, notInvoicedValue: money }).strict()),
        invoices: z.array(z.object({ id: z.string(), number: z.string(), kind: z.string(), date: z.string(), ht: money, ttc: money, status: z.string(), paid: money, credited: money, retention: z.object({ percent: z.number(), amount: money, releasedAt: z.string().nullable() }).strict().nullable() }).strict()),
        creditNotes: z.array(z.object({ id: z.string(), number: z.string(), date: z.string(), ht: money, ttc: money, originalInvoiceId: z.string().nullable(), reason: z.string().nullable() }).strict()),
        schedule: scheduleSchema,
        retention: z.object({ percent: z.number(), releaseDate: z.string().nullable(), withheld: money, released: money, total: money, months: z.number().nullable(), basis: z.enum(["reception", "awaitingReception", "fixedDate", "none"]), mode: z.enum(["retention", "bank_guarantee"]), receptionDate: z.string().nullable() }).strict(),
      })
      .strict(),
  })
  .strict();
const creditSchema = z
  .object({
    success: z.literal(true),
    item: z.object({ _id: z.string(), invoiceNumber: z.string().regex(/^AV-\d{4}-\d{3,}$/), totals, amountExclTax: money, quantityReductions: z.array(z.object({ workItemId: z.string(), quantity: z.number() }).strict()) }).strict(),
  })
  .strict();

/**
 * Invoices issued here are dated in a past year (FAC-<year−1>-NNN): they never push the seeded FAC-<year>-001 off the
 * first page of the invoice list (tests/e2e/regression/invoices.spec.ts) when the suites share one server.
 */
const PAST_DAY = `${new Date().getUTCFullYear() - 1}-11-15`;
const FUTURE_DAY = `${new Date().getUTCFullYear() + 1}-12-31`;

let quoteId = "";
let projectId = "";
const billing = () => `/api/projects/${projectId}/billing`;
const admin = () => as(alpha);

test.describe.configure({ mode: "serial" });

test.beforeAll(async ({ request }) => {
  const created = await send(request, "POST", "/api/quotes", admin(), {
    clientId: alpha.clients[0],
    subject: `M07 billing ${randomUUID()}`,
    lineItems: [
      { kind: "section", number: "1", level: 0, name: "ÉTANCHÉITÉ", quantity: 0, unitPriceExcludingTax: 0, vatRate: 17 },
      { kind: "item", number: "1.1", level: 1, unit: "m²", name: "Étanchéité toiture", quantity: 100, unitPriceExcludingTax: 10000, vatRate: 17 },
    ],
  });
  expect(created.status(), await created.text()).toBe(201);
  quoteId = (await created.json()).data._id;
  for (const to of ["sent", "accepted"]) expect((await send(request, "PATCH", `/api/quotes/${quoteId}/status`, admin(), { to })).status()).toBe(200);
  const project = await send(request, "POST", `/api/quotes/${quoteId}/create-project`, admin(), { status: "planned" });
  expect(project.status(), await project.text()).toBe(201);
  projectId = (await project.json()).project._id;
  await removeOwnQuote(request, quoteId);
});

test.afterAll(async ({ request }) => {
  await removeOwnProject(request, projectId);
});

test("401 without a session on every billing route", async ({ request }) => {
  await expectStatus(await send(request, "GET", `${billing()}/summary`), 401);
  await expectStatus(await send(request, "POST", `${billing()}/preview`, {}, { kind: "progress" }), 401);
  await expectStatus(await send(request, "POST", `${billing()}/issue`, {}, { kind: "progress" }), 401);
  await expectStatus(await send(request, "GET", `${billing()}/schedule`), 401);
  await expectStatus(await send(request, "PUT", `${billing()}/schedule`, {}, { entries: [] }), 401);
  await expectStatus(await send(request, "POST", `/api/invoices/${alpha.invoices.issued}/credit-note`, {}, { amountExclTax: 1, reason: "x" }), 401);
});

test("403 without projectFinancials:view (summary / preview) or invoices:create (issue); money never leaks", async ({ request }) => {
  for (const role of ["technician", "secretary", "standard_user"] as const) {
    for (const [method, url, body] of [
      ["GET", `${billing()}/summary`, undefined],
      ["POST", `${billing()}/preview`, { kind: "advance", mode: "percent", value: 10 }],
      ["POST", `${billing()}/issue`, { kind: "advance", mode: "percent", value: 10 }],
      ["GET", `${billing()}/schedule`, undefined],
    ] as const) {
      const response = await send(request, method, url, as(alpha, role), body);
      expect(response.status(), `${role} ${method} ${url}`).toBe(403);
      expect(await response.text()).not.toContain("1000000");
    }
  }
  // read_only: may see the summary, may not issue.
  await expectStatus(await send(request, "GET", `${billing()}/summary`, as(alpha, "read_only")), 200);
  await expectStatus(await send(request, "POST", `${billing()}/issue`, as(alpha, "read_only"), { kind: "advance", mode: "percent", value: 10 }), 403);
});

test("404 for an unknown project or another company's project; 400 validation", async ({ request }) => {
  for (const id of [UNKNOWN_ID, beta.m07.multiVatProject, "not-an-id"]) {
    await expectStatus(await send(request, "GET", `/api/projects/${id}/billing/summary`, admin()), 404);
    await expectStatus(await send(request, "POST", `/api/projects/${id}/billing/issue`, admin(), { kind: "progress" }), 404);
  }
  await expectValidationError(await send(request, "POST", `${billing()}/preview`, admin(), { kind: "everything" }), "kind");
  await expectValidationError(await send(request, "POST", `${billing()}/preview`, admin(), { kind: "advance", mode: "percent" }), "value");
  await expectValidationError(await send(request, "POST", `${billing()}/preview`, admin(), { kind: "advance", value: 10 }), "mode");
  await expectValidationError(await send(request, "POST", `${billing()}/issue`, admin(), { kind: "advance", mode: "percent", value: 10, vatRate: 150 }), "vatRate");
  await expectValidationError(await send(request, "POST", `${billing()}/issue`, admin(), { kind: "advance", mode: "percent", value: 10, recipients: ["nope"] }), "recipients.0");
  await expectValidationError(await send(request, "POST", `${billing()}/issue`, admin(), { kind: "advance", mode: "percent", value: 10, date: "2026-02-30" }), "date");
  await expectStatus(await send(request, "POST", `${billing()}/issue`, admin(), { kind: "advance", mode: "percent", value: 10, date: "2999-01-01" }), 400, "__i18n__:billing.validation.dateInFuture");
  await expectStatus(await send(request, "POST", `${billing()}/preview`, admin(), { kind: "advance", mode: "percent", value: 120 }), 400, "__i18n__:billing.invalidAmount");
});

test("preview consumes nothing; advance → progress without progress 409 → final; summary; immutability; credit note; 3-recipient send", async ({ request }) => {
  const summaryBefore = summarySchema.parse(await (await send(request, "GET", `${billing()}/summary`, admin())).json()).item;
  expect(summaryBefore).toMatchObject({ C0: 1000000, CT: 1000000, I: 0, R: 1000000, invoices: [], creditNotes: [] });

  const preview = draftSchema.parse(await (await send(request, "POST", `${billing()}/preview`, admin(), { kind: "advance", mode: "percent", value: 30 })).json()).item;
  expect(preview).toMatchObject({ invoiceKind: "advance", totals: { totalExcludingTax: 300000, totalVat: 51000, totalIncludingTax: 351000 }, after: { CT: 1000000, I: 300000, R: 700000 } });
  const again = draftSchema.parse(await (await send(request, "POST", `${billing()}/preview`, admin(), { kind: "advance", mode: "percent", value: 30 })).json()).item;
  expect(again).toEqual(preview);

  // Mass assignment ignored: totals / invoiceKind / companyId / status in the body change nothing.
  const issued = await send(request, "POST", `${billing()}/issue`, admin(), { kind: "advance", mode: "percent", value: 30, date: PAST_DAY, dueDate: FUTURE_DAY, invoiceKind: "final", totals: { totalExcludingTax: 1 }, companyId: beta.id, status: "paid", lineItems: [] });
  expect(issued.status(), await issued.text()).toBe(201);
  const advance = issuedSchema.parse(await issued.json()).item;
  expect(advance).toMatchObject({ invoiceKind: "advance", totals: { totalExcludingTax: 300000, totalVat: 51000, totalIncludingTax: 351000 } });
  const advanceDoc = (await (await send(request, "GET", `/api/invoices/${advance._id}`, admin())).json()).data;
  expect(advanceDoc).toMatchObject({ invoiceKind: "advance", status: "unpaid", projectId, totalExcludingTax: 300000 });

  // Over the contract: 80 % more → 409.
  await expectStatus(await send(request, "POST", `${billing()}/issue`, admin(), { kind: "advance", mode: "percent", value: 80 }), 409, "__i18n__:billing.advanceExceedsContract");
  // No progress recorded → nothing to invoice.
  await expectStatus(await send(request, "POST", `${billing()}/issue`, admin(), { kind: "progress" }), 409, "__i18n__:billing.nothingToInvoice");

  // Final ("full") invoice: all work at contract quantities minus the advance.
  const final = issuedSchema.parse(await (await send(request, "POST", `${billing()}/issue`, admin(), { kind: "full", date: PAST_DAY, dueDate: FUTURE_DAY })).json()).item;
  expect(final).toMatchObject({ invoiceKind: "final", totals: { totalExcludingTax: 700000, totalVat: 119000, totalIncludingTax: 819000 } });
  expect(Number(final.invoiceNumber.split("-")[2])).toBeGreaterThan(Number(advance.invoiceNumber.split("-")[2]));
  await expectStatus(await send(request, "POST", `${billing()}/issue`, admin(), { kind: "final" }), 409, "__i18n__:billing.nothingToInvoice");
  const summary = summarySchema.parse(await (await send(request, "GET", `${billing()}/summary`, admin())).json()).item;
  expect(summary).toMatchObject({ I: 1000000, R: 0, ADV: 300000, REC: 300000, WB: 1000000, INV_TTC: 1170000, OUT: 1170000 });
  expect(summary.invoices.map((row) => [row.number, row.kind])).toEqual([
    [advance.invoiceNumber, "advance"],
    [final.invoiceNumber, "final"],
  ]);

  // Issued project invoices are immutable.
  await expectStatus(await send(request, "PATCH", `/api/invoices/${final._id}`, admin(), { subject: "Changed" }), 409, "__i18n__:billing.immutable");
  // Client report 17/18 Dec 2026 (I8, R29): a numbered invoice is never deleted, and the refusal names the delete.
  await expectStatus(await send(request, "DELETE", `/api/invoices/${final._id}`, admin()), 409, "__i18n__:invoices.draft.issuedNotDeletable");

  // Credit note on the final invoice: by quantities (10 m²) → 201; over what is left → 409; bad lines → 400.
  await expectStatus(await send(request, "POST", `/api/invoices/${final._id}/credit-note`, admin(), { amountExclTax: 700001, reason: "Trop" }), 409, "__i18n__:creditNotes.exceedsInvoice");
  await expectValidationError(await send(request, "POST", `/api/invoices/${final._id}/credit-note`, admin(), { amountExclTax: 100 }), "reason");
  const workItemId = summary.perWorkItem[0].workItemId;
  await expectStatus(await send(request, "POST", `/api/invoices/${final._id}/credit-note`, admin(), { lines: [{ workItemId, quantity: 101 }], reason: "Trop" }), 400, "__i18n__:creditNotes.lineInvalid");
  const creditResponse = await send(request, "POST", `/api/invoices/${final._id}/credit-note`, admin(), { lines: [{ workItemId, quantity: 10 }], reason: "Surface remesurée" });
  expect(creditResponse.status(), await creditResponse.text()).toBe(201);
  const credit = creditSchema.parse(await creditResponse.json()).item;
  expect(credit).toMatchObject({ amountExclTax: 100000, totals: { totalExcludingTax: 100000, totalVat: 17000, totalIncludingTax: 117000 }, quantityReductions: [{ workItemId, quantity: 10 }] });
  await expectStatus(await send(request, "POST", `/api/invoices/${credit._id}/credit-note`, admin(), { amountExclTax: 100, reason: "x" }), 409, "__i18n__:creditNotes.notCreditable");
  await expectStatus(await send(request, "PATCH", `/api/invoices/${credit._id}`, admin(), { subject: "Changed" }), 409, "__i18n__:billing.immutable");
  const afterCredit = summarySchema.parse(await (await send(request, "GET", `${billing()}/summary`, admin())).json()).item;
  expect(afterCredit).toMatchObject({ I: 900000, R: 100000, WB: 900000, INV_TTC: 1053000 });
  expect(afterCredit.creditNotes).toEqual([expect.objectContaining({ id: credit._id, number: credit.invoiceNumber, originalInvoiceId: final._id, reason: "Surface remesurée" })]);
  // The credited 10 m² can be invoiced again (final invoice for the rest).
  const rebilled = issuedSchema.parse(await (await send(request, "POST", `${billing()}/issue`, admin(), { kind: "final", date: PAST_DAY, dueDate: FUTURE_DAY })).json()).item;
  expect(rebilled.totals.totalExcludingTax).toBe(100000);

  // Multi-recipient send: 3 recipients + cc land in the outbox with the PDF; the response lists them.
  const marker = `B5 multi ${randomUUID()}`;
  const recipients = ["one@roby-b5.test", "two@roby-b5.test", "three@roby-b5.test"];
  const sent = await send(request, "POST", `/api/invoices/${final._id}/send`, admin(), { to: recipients, cc: ["copy@roby-b5.test"], message: marker, locale: "fr" });
  expect(sent.status(), await sent.text()).toBe(200);
  expect(await sent.json()).toEqual({ success: true, message: "__i18n__:serverMessages.invoiceSentSuccessfully", recipients: { to: recipients, cc: ["copy@roby-b5.test"] } });
  const outbox = (await (await send(request, "GET", "/api/__test__/outbox")).json()) as { items: Array<{ to: string[]; cc: string[]; text: string | null; attachments: Array<{ filename?: string; contentType?: string; size?: number }> }> };
  const mails = outbox.items.filter((mail) => mail.text?.includes(marker));
  // Client spec 21 Dec 2026 §1.3 (G3): one e-mail per address (per-recipient "opened" in the send history).
  expect(mails.flatMap((mail) => [...mail.to, ...mail.cc]).sort()).toEqual([...recipients, "copy@roby-b5.test"].sort());
  expect(mails).toHaveLength(4);
  expect(mails[0].attachments[0]).toMatchObject({ filename: `${final.invoiceNumber}.pdf`, contentType: "application/pdf" });
  expect(mails[0].attachments[0].size ?? 0).toBeGreaterThan(1024);
  await expectValidationError(await send(request, "POST", `/api/invoices/${final._id}/send`, admin(), { to: Array.from({ length: 11 }, (_, i) => `x${i}@roby-b5.test`) }), "to");

  // The PDF of a project invoice downloads like any invoice.
  const pdf = await send(request, "GET", `/api/invoices/${final._id}/pdf?locale=fr`, admin());
  expect(pdf.status()).toBe(200);
  expect(pdf.headers()["content-type"]).toContain("application/pdf");
});
