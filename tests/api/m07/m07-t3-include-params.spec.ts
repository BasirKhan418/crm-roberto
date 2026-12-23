/**
 * M07/T3 (Wave 3): the Wave 2 opt-in query parameters, on the spec's OWN draft project (accepted quote →
 * project, WI 1.1 100 m² × 100.00 € at 17 %, WI 1.2 8 u × 120.00 € at 8 %; deleted afterwards):
 * - GET /api/projects/[id]/progress/summary?include=settings → + settings { allowProgressOverrun } for every role
 *   that may read the summary; the money keys stay ABSENT for the technician; any other include value or none → the
 *   unchanged default shape (strict schemas); 401 / 404 Beta with the parameter too.
 * - GET / PATCH /api/projects/[id]/amendments/[amendmentId]?include=contractPreview → + contractPreview
 *   { before, after } (cents, server-computed) for projectFinancials:view holders on a reported / draft amendment,
 *   null once sent; NO contractPreview key (and no money) for roles without projectFinancials:view; default shape
 *   unchanged without the parameter.
 */
import { expect, test } from "@playwright/test";
import { z } from "zod";

import { alpha, as, beta, expectStatus, send } from "../helpers";
import { createOwnProject, deleteOwnProject, keysOf, type OwnProject } from "./b34-fixtures";
import { ADD_LINE, amendmentOne, amendmentOneWithout, amendmentWithMoney, amendmentWithoutMoney, contractSchema, draftAmendment, sentAmendment } from "./m07-t3-helpers";

const iso = z.string().datetime();
const summaryItem = {
  _id: z.string(),
  kind: z.enum(["item", "section", "note"]),
  number: z.string().nullable(),
  description: z.string(),
  unit: z.string().nullable(),
  level: z.number(),
  parentId: z.string().nullable(),
  order: z.number(),
  source: z.enum(["quote", "amendment"]),
  status: z.string(),
  contractQuantity: z.number(),
  originalQuantity: z.number(), // client list 23 Dec 2026 §4
  completedQuantity: z.number(),
  completedPercent: z.number(),
  invoicedQuantity: z.number(),
  lastProgressAt: iso.nullable(),
};
const money = { contractValue: z.number().int(), completedValue: z.number().int(), invoicedValue: z.number().int(), notInvoicedValue: z.number().int() };
const settingsSchema = z.object({ allowProgressOverrun: z.boolean() }).strict();
const withMoneyShape = {
  success: z.literal(true),
  items: z.array(z.object({ ...summaryItem, ...money }).partial({ contractValue: true, completedValue: true, invoicedValue: true, notInvoicedValue: true }).strict()),
  totals: z.object({ percentComplete: z.number(), itemCount: z.number(), W: z.number().int(), CT: z.number().int() }).strict(),
};
const withoutMoneyShape = { success: z.literal(true), items: z.array(z.object(summaryItem).strict()), totals: z.object({ percentComplete: z.number(), itemCount: z.number() }).strict() };
const summaryWithMoney = z.object(withMoneyShape).strict();
const summaryWithoutMoney = z.object(withoutMoneyShape).strict();
const summaryWithMoneyAndSettings = z.object({ ...withMoneyShape, settings: settingsSchema }).strict();
const summaryWithoutMoneyAndSettings = z.object({ ...withoutMoneyShape, settings: settingsSchema }).strict();
const SUMMARY_MONEY_KEYS = ["contractValue", "completedValue", "invoicedValue", "notInvoicedValue", "W", "CT", "unitPriceExcludingTax", "unitPriceExclTax"];
const AMENDMENT_MONEY_KEYS = ["unitPriceExclTax", "vatRate", "totalExclTax", "vatAmount", "totalInclTax", "totals", "contractTotalsBefore", "contractTotalsAfter", "contractPreview"];

const previewSchema = z.object({ before: contractSchema, after: contractSchema }).strict();
const oneWithPreview = z.object({ success: z.literal(true), item: amendmentWithMoney, contractPreview: previewSchema.nullable() }).strict();

/** Contract of the own project: 100 × 100.00 @ 17 % + 8 × 120.00 @ 8 % (cents). */
const CONTRACT = { exclTax: 1_096_000, inclTax: 1_170_000 + 103_680 };

let own: OwnProject | null = null;
const summaryUrl = (query = "") => `/api/projects/${own!.projectId}/progress/summary${query}`;
const amendmentUrl = (id: string, query = "") => `/api/projects/${own!.projectId}/amendments/${id}${query}`;

test.describe.configure({ mode: "serial" });

test.beforeAll(async ({ request }) => {
  own = await createOwnProject(request, "T3 include params");
});

test.afterAll(async ({ request }) => {
  await deleteOwnProject(request, own);
});

test("progress summary ?include=settings: settings for every reader, money still absent for the technician; default shape unchanged", async ({ request }) => {
  await expectStatus(await send(request, "GET", summaryUrl("?include=settings")), 401);
  await expectStatus(await send(request, "GET", `/api/projects/${beta.m07.multiVatProject}/progress/summary?include=settings`, as(alpha)), 404, "__i18n__:projects.notFound");

  const manager = summaryWithMoneyAndSettings.parse(await (await send(request, "GET", summaryUrl("?include=settings"), as(alpha, "manager"))).json());
  expect(manager.totals).toMatchObject({ itemCount: 2, CT: CONTRACT.exclTax, W: 0 });

  const technicianText = await (await send(request, "GET", summaryUrl("?include=settings"), as(alpha, "technician"))).text();
  const technician = summaryWithoutMoneyAndSettings.parse(JSON.parse(technicianText));
  const keys = keysOf(technician);
  for (const key of SUMMARY_MONEY_KEYS) expect(keys.has(key), key).toBe(false);
  expect(technicianText).not.toContain(String(CONTRACT.exclTax));
  // The setting is the company's, whoever asks.
  expect(technician.settings).toEqual(manager.settings);
  for (const role of ["secretary", "read_only", "standard_user"] as const) {
    const response = await send(request, "GET", summaryUrl("?include=settings"), as(alpha, role));
    if (role === "standard_user") {
      // Not on the project's team → the project does not exist for them.
      await expectStatus(response, 404);
      continue;
    }
    expect(response.status(), role).toBe(200);
    expect((await response.json()).settings, role).toEqual(manager.settings);
  }

  // Without the parameter, or with another value: the default shape (no settings key).
  for (const query of ["", "?include=everything", "?include=settings,x"]) {
    summaryWithMoney.parse(await (await send(request, "GET", summaryUrl(query), as(alpha, "manager"))).json());
    summaryWithoutMoney.parse(await (await send(request, "GET", summaryUrl(query), as(alpha, "technician"))).json());
  }
});

test("amendment ?include=contractPreview on GET: before / after in cents for projectFinancials holders; absent otherwise; default shape unchanged", async ({ request }) => {
  const created = await draftAmendment(request, own!.projectId, [ADD_LINE], "T3 contract preview");
  const response = await send(request, "GET", amendmentUrl(created._id, "?include=contractPreview"), as(alpha, "manager"));
  expect(response.status(), await response.text()).toBe(200);
  const body = oneWithPreview.parse(await response.json());
  expect(body.contractPreview).toEqual({ before: CONTRACT, after: { exclTax: CONTRACT.exclTax + 120_000, inclTax: CONTRACT.inclTax + 140_400 } });
  // The draft's own totals agree with the preview.
  expect(body.item.totals).toEqual({ netExclTax: 120_000, vat: 20_400, netInclTax: 140_400 });

  // Default (or another value): exactly the pre-F2 shape.
  for (const query of ["", "?include=contract", "?include=settings"]) amendmentOne.parse(await (await send(request, "GET", amendmentUrl(created._id, query), as(alpha, "manager"))).json());

  // No projectFinancials:view → no preview, no money (strict schema without money keys).
  for (const role of ["technician", "secretary"] as const) {
    const text = await (await send(request, "GET", amendmentUrl(created._id, "?include=contractPreview"), as(alpha, role))).text();
    amendmentOneWithout.parse(JSON.parse(text));
    const keys = keysOf(JSON.parse(text));
    for (const key of AMENDMENT_MONEY_KEYS) expect(keys.has(key), `${role} ${key}`).toBe(false);
    expect(text, role).not.toContain(String(CONTRACT.exclTax + 120_000));
  }

  // 404 for Beta's amendment / unknown ids, with the parameter too.
  for (const id of [beta.m07.sentAmendment, beta.m07.reportedAmendment]) {
    await expectStatus(await send(request, "GET", amendmentUrl(id, "?include=contractPreview"), as(alpha)), 404, "__i18n__:amendments.notFound");
  }
});

test("amendment ?include=contractPreview on PATCH: the preview follows the saved lines (removal at the work item's price); a field report previews no change", async ({ request }) => {
  const created = await draftAmendment(request, own!.projectId, [ADD_LINE], "T3 contract preview PATCH");
  const patched = await send(request, "PATCH", amendmentUrl(created._id, "?include=contractPreview"), as(alpha, "manager"), {
    lines: [ADD_LINE, { action: "remove", workItemId: own!.wi2, quantityDelta: -2, unitPriceExclTax: 1 }],
  });
  expect(patched.status(), await patched.text()).toBe(200);
  const body = oneWithPreview.parse(await patched.json());
  // + 120 000 / 140 400 for the addition, − 2 × 120.00 at 8 % = − 24 000 / − 25 920 for the removal.
  expect(body.contractPreview).toEqual({ before: CONTRACT, after: { exclTax: CONTRACT.exclTax + 120_000 - 24_000, inclTax: CONTRACT.inclTax + 140_400 - 25_920 } });
  expect(body.item.totals).toEqual({ netExclTax: 96_000, vat: 18_480, netInclTax: 114_480 });
  // PATCH without the parameter: the default shape.
  amendmentOne.parse(await (await send(request, "PATCH", amendmentUrl(created._id), as(alpha, "manager"), { title: "Renamed" })).json());

  // A field report (no lines yet): before = after.
  const report = await send(request, "POST", `/api/projects/${own!.projectId}/amendments/report`, as(alpha, "technician"), { title: "T3 report preview" });
  expect(report.status(), await report.text()).toBe(201);
  const reportId = amendmentOneWithout.parse(await report.json()).item._id;
  const reportPreview = oneWithPreview.parse(await (await send(request, "GET", amendmentUrl(reportId, "?include=contractPreview"), as(alpha, "manager"))).json());
  expect(reportPreview.item.status).toBe("reported");
  expect(reportPreview.contractPreview).toEqual({ before: CONTRACT, after: CONTRACT });
  // The technician reading its own report with the parameter: still no money.
  const technician = await send(request, "GET", amendmentUrl(reportId, "?include=contractPreview"), as(alpha, "technician"));
  amendmentOneWithout.parse(await technician.json());
});

test("amendment ?include=contractPreview once sent → null (the frozen contractTotalsBefore / After are the reference); cancelled → null", async ({ request }) => {
  const { id } = await sentAmendment(request, own!.projectId, [ADD_LINE], "T3 preview sent");
  const sent = oneWithPreview.parse(await (await send(request, "GET", amendmentUrl(id, "?include=contractPreview"), as(alpha, "manager"))).json());
  expect(sent.item).toMatchObject({ status: "sent", contractTotalsBefore: { exclTax: CONTRACT.exclTax }, contractTotalsAfter: { exclTax: CONTRACT.exclTax + 120_000 } });
  expect(sent.contractPreview).toBeNull();
  expect((await send(request, "POST", `${amendmentUrl(id)}/cancel`, as(alpha, "manager"), {})).status()).toBe(200);
  const cancelled = oneWithPreview.parse(await (await send(request, "GET", amendmentUrl(id, "?include=contractPreview"), as(alpha, "manager"))).json());
  expect(cancelled.item.status).toBe("cancelled");
  expect(cancelled.contractPreview).toBeNull();
  // A PATCH of a cancelled amendment stays 409 with the parameter.
  await expectStatus(await send(request, "PATCH", amendmentUrl(id, "?include=contractPreview"), as(alpha, "manager"), { title: "x" }), 409, "__i18n__:amendments.invalidTransition");
  // The list ignores the parameter: the technician's rows keep the no-money shape.
  amendmentWithoutMoney.array().parse((await (await send(request, "GET", `/api/projects/${own!.projectId}/amendments?include=contractPreview`, as(alpha, "technician"))).json()).items);
});
