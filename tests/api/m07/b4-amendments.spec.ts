/**
 * M07/B4 (T3): amendment API contract on Alpha, on the spec's OWN draft project (deleted afterwards; the seeded
 * amendments are only read): strict Zod shapes with / without money, 401 / 403 role / 404 unknown + Beta ids / 400
 * field paths / 409 transitions, the field report (status forced, prices ignored), PATCH mass assignment ignored,
 * send (number AVN-YYYY-NNN, email with the link + PDF, 409 twice), the public link (GET / accept → work items
 * applied, the original quote unchanged; refuse), cancel → 410, the PDF route (302 ≤ 300 s, signed version).
 * Feature off (Beta): m02-feature-flags.spec.ts. Token security: tests/security/m07-b4-security.spec.ts.
 */
import { expect, test } from "@playwright/test";
import { z } from "zod";

import { alpha, as, beta, expectStatus, expectValidationError, send, UNKNOWN_ID } from "../helpers";
import { amendmentTokenFor, createOwnProject, deleteOwnProject, keysOf, outboxMessageFor, signaturePng, uniqueEmail, type OwnProject } from "./b34-fixtures";

const iso = z.string().datetime();
const day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
const person = z.object({ _id: z.string(), name: z.string() }).strict().nullable();
const STATUS = z.enum(["reported", "draft", "sent", "accepted", "refused", "cancelled", "expired"]);
const lineBase = { _id: z.string(), action: z.enum(["add", "remove", "modify_quantity"]), workItemId: z.string().nullable(), number: z.string().nullable(), description: z.string(), unit: z.string().nullable(), quantityDelta: z.number(), originalQuantity: z.number().nullable(), quantityBefore: z.number().nullable(), quantityAfter: z.number().nullable() };
const lineMoney = { unitPriceExclTax: z.number().int(), vatRate: z.number(), totalExclTax: z.number().int(), vatAmount: z.number().int(), totalInclTax: z.number().int() };
const contract = z.object({ exclTax: z.number().int().nullable(), inclTax: z.number().int().nullable() }).strict();
const viewBase = {
  _id: z.string(),
  projectId: z.string(),
  parentType: z.literal("project"),
  number: z.string().regex(/^AVN-\d{4}-\d{3,}$/).nullable(),
  title: z.string(),
  description: z.string().nullable(),
  origin: z.enum(["field_report", "customer_request", "manager"]),
  status: STATUS,
  reportedBy: person,
  reportMediaIds: z.array(z.string()),
  suggestedLines: z.array(z.object({ description: z.string(), unit: z.string().nullable(), quantity: z.number().nullable(), catalogueItemId: z.string().nullable(), workItemId: z.string().nullable() }).strict()),
  validUntil: day.nullable(),
  sentAt: iso.nullable(),
  sentTo: z.array(z.string()),
  signing: z.object({ decision: z.enum(["accepted", "refused"]).nullable(), signerName: z.string().nullable(), signedAt: iso.nullable(), refusalReason: z.string().nullable(), tokenExpiresAt: iso.nullable() }).strict(),
  hasPdf: z.boolean(),
  hasSignedPdf: z.boolean(),
  pdfUrl: z.string().nullable(),
  signedPdfUrl: z.string().nullable(),
  appliedAt: iso.nullable(),
  cancelledAt: iso.nullable(),
  // Garage sector: the invoice of accepted additional work, once invoiced.
  invoiceId: z.string().nullable(),
  createdBy: person,
  createdAt: iso.nullable(),
  updatedAt: iso.nullable(),
  allowedActions: z.array(z.enum(["price", "edit", "delete", "send", "accept", "refuse", "expire", "cancel", "reopen"])),
};
const withMoney = z
  .object({
    ...viewBase,
    suggestedLines: z.array(z.object({ description: z.string(), unit: z.string().nullable(), quantity: z.number().nullable(), unitPriceExclTax: z.number().int().nullable(), catalogueItemId: z.string().nullable(), workItemId: z.string().nullable() }).strict()),
    lines: z.array(z.object({ ...lineBase, ...lineMoney }).strict()),
    totals: z.object({ netExclTax: z.number().int(), vat: z.number().int(), netInclTax: z.number().int() }).strict(),
    contractTotalsBefore: contract,
    contractTotalsAfter: contract,
  })
  .strict();
const withoutMoney = z.object({ ...viewBase, lines: z.array(z.object(lineBase).strict()) }).strict();
const one = z.object({ success: z.literal(true), item: withMoney }).strict();
const oneWithout = z.object({ success: z.literal(true), item: withoutMoney }).strict();
const publicSchema = z
  .object({
    success: z.literal(true),
    state: z.enum(["open", "accepted", "refused"]),
    // Garage sector: the page reads « travaux supplémentaires » wording.
    garage: z.boolean(),
    company: z.object({ name: z.string(), logoUrl: z.string().nullable(), rows: z.array(z.string()) }).strict(),
    project: z.object({ number: z.string().nullable(), name: z.string().nullable() }).strict(),
    amendment: z
      .object({
        number: z.string().nullable(),
        title: z.string(),
        description: z.string().nullable(),
        status: STATUS,
        validUntil: day.nullable(),
        sentAt: iso.nullable(),
        lines: z.array(z.object({ action: z.string(), number: z.string().nullable(), description: z.string(), unit: z.string().nullable(), quantityDelta: z.number(), originalQuantity: z.number().nullable(), quantityBefore: z.number().nullable(), quantityAfter: z.number().nullable(), ...lineMoney }).strict()),
        totals: z.object({ netExclTax: z.number(), vat: z.number(), netInclTax: z.number() }).strict(),
        contractTotalsBefore: contract,
        contractTotalsAfter: contract,
        decision: z.object({ decision: z.enum(["accepted", "refused"]).nullable(), signerName: z.string().nullable(), signedAt: iso.nullable() }).strict(),
      })
      .strict(),
    pdfUrl: z.string().nullable(),
    photoUrls: z.array(z.string()),
  })
  .strict();
const MONEY_KEYS = ["unitPriceExclTax", "vatRate", "totalExclTax", "vatAmount", "totalInclTax", "totals", "contractTotalsBefore", "contractTotalsAfter"];
const ADD = { action: "add", description: "Évacuation EP supplémentaire", unit: "u", quantityDelta: 12, unitPriceExclTax: 10000, vatRate: 17 };

let own: OwnProject | null = null;
const base = () => `/api/projects/${own!.projectId}/amendments`;

test.describe.configure({ mode: "serial" });

test.beforeAll(async ({ request }) => {
  own = await createOwnProject(request, "B4 amendments", { keepQuote: true });
});

test.afterAll(async ({ request }) => {
  await deleteOwnProject(request, own);
});

async function draft(request: Parameters<typeof send>[0], lines: Array<Record<string, unknown>> = [ADD], title = "Extra drainage") {
  const response = await send(request, "POST", base(), as(alpha, "manager"), { title, lines });
  expect(response.status(), await response.text()).toBe(201);
  return one.parse(await response.json()).item;
}

test("401 / 403 role / 404 unknown and Beta ids", async ({ request }) => {
  await expectStatus(await send(request, "GET", base()), 401);
  await expectStatus(await send(request, "POST", `${base()}/report`, {}, { title: "x" }), 401);
  // amendments: standard_user none; technician create only (no draft, edit, send, cancel); secretary view only.
  await expectStatus(await send(request, "GET", `/api/projects/${alpha.m07.multiVatProject}/amendments`, as(alpha, "standard_user")), 403);
  for (const role of ["technician", "secretary", "read_only"] as const) await expectStatus(await send(request, "POST", base(), as(alpha, role), { title: "x" }), 403);
  await expectStatus(await send(request, "POST", `${base()}/report`, as(alpha, "secretary"), { title: "x" }), 403);
  const seeded = `/api/projects/${alpha.m07.multiVatProject}/amendments/${alpha.m07.reportedAmendment}`;
  await expectStatus(await send(request, "PATCH", seeded, as(alpha, "technician"), { title: "x" }), 403);
  await expectStatus(await send(request, "DELETE", seeded, as(alpha, "secretary")), 403);
  await expectStatus(await send(request, "POST", `${seeded}/send`, as(alpha, "technician"), {}), 403);
  // 404: unknown / malformed amendment, Beta's amendment under an Alpha project, Beta's project.
  for (const id of [UNKNOWN_ID, "nope", beta.m07.sentAmendment, beta.m07.reportedAmendment]) {
    await expectStatus(await send(request, "GET", `/api/projects/${alpha.m07.multiVatProject}/amendments/${id}`, as(alpha)), 404, "__i18n__:amendments.notFound");
  }
  await expectStatus(await send(request, "GET", `/api/projects/${beta.m07.multiVatProject}/amendments`, as(alpha)), 404, "__i18n__:projects.notFound");
  await expectStatus(await send(request, "GET", `/api/projects/${alpha.projects.draft}/amendments`, as(alpha, "technician")), 404);
  // The seeded field report is only read (secretary: no projectFinancials → no money keys).
  const seededView = oneWithout.safeParse(await (await send(request, "GET", seeded, as(alpha, "secretary"))).json());
  expect(seededView.success, JSON.stringify(seededView.error?.issues)).toBe(true);
  expect(seededView.data!.item).toMatchObject({ status: "reported", origin: "field_report", number: null });
});

test("field report by the technician: status forced 'reported', prices and mass assignment ignored, no money in the answer", async ({ request }) => {
  const response = await send(request, "POST", `${base()}/report`, as(alpha, "technician"), {
    title: "Fissure en façade",
    description: "Sous la fenêtre",
    suggestedLines: [{ description: "Reprise", unit: "m", quantity: 2, unitPriceExclTax: 5000 }],
    status: "accepted",
    number: "AVN-HACK-1",
    lines: [ADD],
    totals: { netExclTax: 1 },
    companyId: beta.id,
  });
  expect(response.status(), await response.text()).toBe(201);
  const item = oneWithout.parse(await response.json()).item;
  expect(item).toMatchObject({ status: "reported", origin: "field_report", number: null, lines: [], reportedBy: { _id: alpha.users.technician!.id }, suggestedLines: [{ description: "Reprise", unit: "m", quantity: 2 }] });
  await expectValidationError(await send(request, "POST", `${base()}/report`, as(alpha, "technician"), { title: "" }), "title");
  await expectValidationError(await send(request, "POST", `${base()}/report`, as(alpha, "technician"), { title: "x", mediaIds: [alpha.media.before] }), "mediaIds");
  // The manager sees the report with money keys (zero) and can price it: reported → draft.
  const priced = await send(request, "PATCH", `${base()}/${item._id}`, as(alpha, "manager"), { lines: [ADD], status: "accepted", number: "AVN-2000-999", signing: { decision: "accepted" }, totals: { netExclTax: 5 } });
  expect(priced.status(), await priced.text()).toBe(200);
  expect(one.parse(await priced.json()).item).toMatchObject({ status: "draft", number: null, totals: { netExclTax: 120000, vat: 20400, netInclTax: 140400 }, signing: { decision: null } });
  // Cancel it (reported/draft → cancelled), then nothing else is possible.
  expect(one.parse(await (await send(request, "POST", `${base()}/${item._id}/cancel`, as(alpha, "manager"), {})).json()).item.status).toBe("cancelled");
  await expectStatus(await send(request, "PATCH", `${base()}/${item._id}`, as(alpha, "manager"), { title: "x" }), 409, "__i18n__:amendments.invalidTransition");
  await expectStatus(await send(request, "POST", `${base()}/${item._id}/send`, as(alpha, "manager"), {}), 409);
});

test("drafts: server-side pricing (remove at the work item's price), 400 / 409 on lines, list + filter, delete", async ({ request }) => {
  const created = await draft(request, [ADD, { action: "remove", workItemId: own!.wi2, quantityDelta: -2, unitPriceExclTax: 1 }]);
  expect(created.lines[1]).toMatchObject({ action: "remove", number: "1.2", unitPriceExclTax: 12000, vatRate: 8, totalExclTax: -24000, vatAmount: -1920 });
  expect(created.totals).toEqual({ netExclTax: 96000, vat: 18480, netInclTax: 114480 });
  expect(created.allowedActions).toEqual(["edit", "delete", "send", "cancel"]);
  const removal = await expectValidationError(await send(request, "POST", base(), as(alpha, "manager"), { title: "Too much", lines: [{ action: "remove", workItemId: own!.wi1, quantityDelta: -101 }] }), "lines.0.quantityDelta");
  expect(removal.message).toBe("__i18n__:amendments.quantityNegative");
  await expectValidationError(await send(request, "POST", base(), as(alpha, "manager"), { title: "x", lines: [{ action: "remove", workItemId: beta.m07.multiVatItems[0], quantityDelta: -1 }] }), "lines.0.workItemId");
  await expectValidationError(await send(request, "POST", base(), as(alpha, "manager"), { title: "x", lines: [{ action: "add", quantityDelta: 1 }] }), "lines.0.description");
  await expectValidationError(await send(request, "POST", base(), as(alpha, "manager"), { title: "x", lines: [{ action: "remove", workItemId: own!.wi1, quantityDelta: 3 }] }), "lines.0.quantityDelta");

  const list = z.object({ success: z.literal(true), items: z.array(withMoney), pagination: z.object({ page: z.number(), limit: z.number(), total: z.number(), totalPages: z.number() }).strict() }).strict();
  const drafts = list.parse(await (await send(request, "GET", `${base()}?status=draft`, as(alpha, "manager"))).json());
  expect(drafts.items.map((row) => row._id)).toContain(created._id);
  await expectValidationError(await send(request, "GET", `${base()}?status=done`, as(alpha)), "status");
  const technician = await send(request, "GET", base(), as(alpha, "technician"));
  expect(technician.status()).toBe(200);
  const keys = keysOf(await technician.json());
  for (const key of MONEY_KEYS) expect(keys.has(key), key).toBe(false);

  expect((await send(request, "DELETE", `${base()}/${created._id}`, as(alpha, "secretary"))).status()).toBe(403);
  expect((await send(request, "DELETE", `${base()}/${created._id}`, as(alpha, "manager"))).status()).toBe(200);
  await expectStatus(await send(request, "GET", `${base()}/${created._id}`, as(alpha)), 404);
});

test("send → public accept: number, email + PDF, work items applied (A<seq>.1), the original quote unchanged; 409 on a second send / delete", async ({ request }) => {
  const quoteBefore = (await (await send(request, "GET", `/api/quotes/${own!.quoteId}`, as(alpha))).json()).data;
  const created = await draft(request);
  const recipient = uniqueEmail("accept");
  const sent = await send(request, "POST", `${base()}/${created._id}/send`, as(alpha, "manager"), { recipients: [recipient], message: "Merci de valider" });
  expect(sent.status(), await sent.text()).toBe(200);
  const item = one.parse(await sent.json()).item;
  expect(item).toMatchObject({ status: "sent", sentTo: [recipient], hasPdf: true, totals: { netExclTax: 120000 }, contractTotalsBefore: { exclTax: 1_096_000 }, contractTotalsAfter: { exclTax: 1_216_000 } });
  expect(item.number).toMatch(/^AVN-\d{4}-\d{3,}$/);
  const message = (await outboxMessageFor(request, recipient))!;
  expect(message.subject).toContain(item.number!);
  expect(message.attachments).toEqual([expect.objectContaining({ filename: `${item.number}.pdf`, contentType: "application/pdf" })]);
  expect(message.attachments[0].size).toBeGreaterThan(1000);
  await expectStatus(await send(request, "POST", `${base()}/${created._id}/send`, as(alpha, "manager"), { recipients: [recipient] }), 409);
  await expectStatus(await send(request, "DELETE", `${base()}/${created._id}`, as(alpha)), 409);
  await expectStatus(await send(request, "POST", `${base()}/${created._id}/reopen`, as(alpha, "manager"), {}), 409);
  const pdf = await send(request, "GET", `${base()}/${created._id}/pdf`, as(alpha, "technician"));
  expect(pdf.status()).toBe(302);
  expect(pdf.headers()["location"]).not.toContain("tokenHash");

  const token = await amendmentTokenFor(request, recipient);
  const open = publicSchema.parse(await (await send(request, "GET", `/api/public/amendment/${token}`)).json());
  expect(open).toMatchObject({ state: "open", amendment: { number: item.number, status: "sent" } });
  const accepted = await send(request, "POST", `/api/public/amendment/${token}/accept`, {}, { signerName: "Marie Client", signatureDataUrl: await signaturePng() });
  expect(accepted.status(), await accepted.text()).toBe(200);
  expect(publicSchema.parse(await accepted.json())).toMatchObject({ state: "accepted", amendment: { decision: { decision: "accepted", signerName: "Marie Client" } } });

  const after = one.parse(await (await send(request, "GET", `${base()}/${created._id}`, as(alpha, "manager"))).json()).item;
  expect(after).toMatchObject({ status: "accepted", hasSignedPdf: true, allowedActions: [] });
  expect(after.appliedAt).not.toBeNull();
  const items = (await (await send(request, "GET", `/api/projects/${own!.projectId}/work-items`, as(alpha, "manager"))).json()).items as Array<{ number: string; contractQuantity: number; contractAmountExcludingTax: number }>;
  const sequence = Number(item.number!.split("-").pop());
  expect(items.find((row) => row.number === `A${sequence}.1`)).toMatchObject({ contractQuantity: 12, contractAmountExcludingTax: 120000 });
  const summary = (await (await send(request, "GET", `/api/projects/${own!.projectId}/progress/summary`, as(alpha, "manager"))).json()) as { totals: { CT: number } };
  expect(summary.totals.CT).toBe(1_216_000);
  const quoteAfter = (await (await send(request, "GET", `/api/quotes/${own!.quoteId}`, as(alpha))).json()).data;
  expect({ ...quoteAfter, ownerHasUnread: null, updatedAt: null }).toEqual({ ...quoteBefore, ownerHasUnread: null, updatedAt: null });
  expect((await send(request, "GET", `${base()}/${created._id}/pdf?version=signed`, as(alpha, "manager"))).status()).toBe(302);
  await expectStatus(await send(request, "POST", `${base()}/${created._id}/cancel`, as(alpha, "manager"), {}), 409);
});

test("refuse keeps the work items; cancel of a sent amendment → the link answers 410; 400 on bad send bodies", async ({ request }) => {
  const before = (await (await send(request, "GET", `/api/projects/${own!.projectId}/work-items`, as(alpha, "manager"))).json()).items;
  const refused = await draft(request, [{ action: "modify_quantity", workItemId: own!.wi1, quantityDelta: 5 }], "To refuse");
  await expectValidationError(await send(request, "POST", `${base()}/${refused._id}/send`, as(alpha, "manager"), { recipients: ["not-an-email"] }), "recipients.0");
  await expectValidationError(await send(request, "POST", `${base()}/${refused._id}/send`, as(alpha, "manager"), { recipients: ["a@b.test"], validUntil: "2020-01-01" }), "validUntil");
  const recipient = uniqueEmail("refuse");
  expect((await send(request, "POST", `${base()}/${refused._id}/send`, as(alpha, "manager"), { recipients: [recipient] })).status()).toBe(200);
  const token = await amendmentTokenFor(request, recipient);
  await expectValidationError(await send(request, "POST", `/api/public/amendment/${token}/refuse`, {}, { reason: " " }), "reason");
  const response = await send(request, "POST", `/api/public/amendment/${token}/refuse`, {}, { reason: "Hors budget" });
  expect(response.status(), await response.text()).toBe(200);
  expect(publicSchema.parse(await response.json()).state).toBe("refused");
  expect((await (await send(request, "GET", `/api/projects/${own!.projectId}/work-items`, as(alpha, "manager"))).json()).items).toEqual(before);
  expect(one.parse(await (await send(request, "GET", `${base()}/${refused._id}`, as(alpha, "manager"))).json()).item.signing).toMatchObject({ decision: "refused", refusalReason: "Hors budget" });

  const cancelled = await draft(request, [ADD], "To cancel");
  const cancelRecipient = uniqueEmail("cancel");
  expect((await send(request, "POST", `${base()}/${cancelled._id}/send`, as(alpha, "manager"), { recipients: [cancelRecipient] })).status()).toBe(200);
  const cancelToken = await amendmentTokenFor(request, cancelRecipient);
  expect((await send(request, "GET", `/api/public/amendment/${cancelToken}`)).status()).toBe(200);
  expect(one.parse(await (await send(request, "POST", `${base()}/${cancelled._id}/cancel`, as(alpha, "manager"), {})).json()).item.status).toBe("cancelled");
  const gone = await send(request, "GET", `/api/public/amendment/${cancelToken}`);
  expect(gone.status()).toBe(410);
  expect(await gone.json()).toMatchObject({ error: "cancelled", message: "__i18n__:amendments.public.cancelled" });
});
