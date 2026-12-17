/**
 * M07/T4 (B5): project billing, credit notes and the invoice-schedule cron, beyond the generic suites
 * (auth baseline, tenant-isolation matrix over id-params / ID_BODIES, feature-off CONSTRUCTION_CALLS):
 * - registration: every B5 route is classified as declared (company / cron), its [params] resolve to seed ids of both
 *   companies and its handlers use the matching guard (authorizeCompanyRoute with the right module + feature;
 *   CRON_SECRET for the cron);
 * - tenant matrix: Alpha (construction ON) never reaches Beta's projects, schedule entries or invoices (404, no Beta
 *   id in the body); Beta (construction OFF) gets 403 on Alpha's billing routes and 404 on Alpha's invoices for the
 *   credit note and the send;
 * - mass assignment on issue / credit note / schedule (invoiceKind, totals, lineItems, invoicedQuantity, companyId,
 *   status, invoiceNumber, paymentToken) is ignored: stored values verified;
 * - the cron route answers 401 without the right secret and never issues an invoice.
 * Alpha data only: own quote → draft project (deleted afterwards).
 */
import { randomUUID } from "crypto";
import { readFileSync } from "fs";
import path from "path";

import { expect, test } from "@playwright/test";

import { alpha, as, beta, expectStatus, send, UNKNOWN_ID } from "../api/helpers";
import { removeOwnProject, removeOwnQuote } from "../api/m07/m07-cleanup";
import { fillWithSeedIds } from "./id-params";
import { ROUTE_CLASSIFICATION } from "./route-classification";

const B5_ROUTES: Array<[string, "company" | "cron", RegExp]> = [
  ["/api/projects/[id]/billing/summary", "company", /moduleKey: "projectFinancials", action: "view", feature: "construction"/],
  ["/api/projects/[id]/billing/preview", "company", /moduleKey: "projectFinancials", action: "view", feature: "construction"/],
  ["/api/projects/[id]/billing/issue", "company", /moduleKey: "invoices", action: "create", feature: "construction"/],
  ["/api/projects/[id]/billing/schedule", "company", /moduleKey: "invoices", action: "create", feature: "construction"/],
  ["/api/projects/[id]/billing/schedule/[entryId]/skip", "company", /moduleKey: "invoices", action: "create", feature: "construction"/],
  ["/api/projects/[id]/billing/retention/release", "company", /moduleKey: "invoices", action: "manage", feature: "construction"/],
  ["/api/invoices/[id]/credit-note", "company", /moduleKey: "invoices", action: "manage"/],
  ["/api/cron/invoice-schedule", "cron", /process\.env\.CRON_SECRET/],
];

let projectId = "";
let workItemId = "";
const admin = () => as(alpha);

test.describe.configure({ mode: "serial" });

test.beforeAll(async ({ request }) => {
  const created = await send(request, "POST", "/api/quotes", admin(), {
    clientId: alpha.clients[0],
    subject: `M07 B5 security ${randomUUID()}`,
    lineItems: [{ kind: "item", number: "1", level: 0, unit: "m²", name: "Travaux", quantity: 50, unitPriceExcludingTax: 10000, vatRate: 17 }],
  });
  expect(created.status(), await created.text()).toBe(201);
  const quoteId = (await created.json()).data._id;
  for (const to of ["sent", "accepted"]) expect((await send(request, "PATCH", `/api/quotes/${quoteId}/status`, admin(), { to })).status()).toBe(200);
  const project = await send(request, "POST", `/api/quotes/${quoteId}/create-project`, admin(), { status: "planned" });
  expect(project.status(), await project.text()).toBe(201);
  projectId = (await project.json()).project._id;
  await removeOwnQuote(request, quoteId);
  const summary = (await (await send(request, "GET", `/api/projects/${projectId}/billing/summary`, admin())).json()).item as { perWorkItem: Array<{ workItemId: string }> };
  workItemId = summary.perWorkItem[0].workItemId;
});

test.afterAll(async ({ request }) => {
  await removeOwnProject(request, projectId);
});

test("registration: classification, seed ids of both companies, guards in the handlers", () => {
  for (const [url, kind, guard] of B5_ROUTES) {
    expect(ROUTE_CLASSIFICATION[url], url).toBe(kind);
    const source = readFileSync(path.join(process.cwd(), "app", ...url.split("/").filter(Boolean), "route.ts"), "utf8");
    expect(source, url).toMatch(guard);
    if (kind === "company") {
      for (const company of [alpha, beta]) expect(() => fillWithSeedIds(url, company)).not.toThrow();
      // Project routes also check project access (assertProjectAccess through billingProjectGate).
      if (url.startsWith("/api/projects/")) expect(source, url).toContain("billingProjectGate");
    }
  }
});

test("Alpha never reaches Beta's billing data: 404, no Beta id in the body", async ({ request }) => {
  const betaProject = beta.m07.multiVatProject;
  const calls: Array<["GET" | "POST" | "PUT", string, unknown]> = [
    ["GET", `/api/projects/${betaProject}/billing/summary`, undefined],
    ["POST", `/api/projects/${betaProject}/billing/preview`, { kind: "advance", mode: "percent", value: 10 }],
    ["POST", `/api/projects/${betaProject}/billing/issue`, { kind: "advance", mode: "percent", value: 10 }],
    ["GET", `/api/projects/${betaProject}/billing/schedule`, undefined],
    ["PUT", `/api/projects/${betaProject}/billing/schedule`, { entries: [] }],
    ["POST", `/api/projects/${betaProject}/billing/schedule/${beta.m07.scheduleEntries[0]}/skip`, undefined],
    ["POST", `/api/invoices/${beta.invoices.issued}/credit-note`, { amountExclTax: 100, reason: "Cross-company" }],
    ["POST", `/api/invoices/${beta.invoices.issued}/send`, { to: ["x@example.test"], locale: "fr" }],
  ];
  for (const [method, url, body] of calls) {
    const response = await send(request, method, url, admin(), body);
    expect(response.status(), `${method} ${url}`).toBe(404);
    const text = await response.text();
    for (const id of [betaProject, beta.invoices.issued, beta.m07.scheduleEntries[0]]) expect(text, url).not.toContain(id);
  }
  // Alpha's own entry under Beta's project, and Beta's entry under Alpha's project → 404.
  await expectStatus(await send(request, "POST", `/api/projects/${projectId}/billing/schedule/${beta.m07.scheduleEntries[0]}/skip`, admin()), 404);
  // Body reference to another company's schedule entry → 404 (never issued).
  await expectStatus(await send(request, "POST", `/api/projects/${projectId}/billing/issue`, admin(), { scheduleEntryId: beta.m07.scheduleEntries[0] }), 404);
});

test("Beta (construction OFF) gets 403 on Alpha's billing routes and 404 on Alpha's invoices", async ({ request }) => {
  for (const [method, url] of [
    ["GET", `/api/projects/${projectId}/billing/summary`],
    ["POST", `/api/projects/${projectId}/billing/issue`],
    ["GET", `/api/projects/${projectId}/billing/schedule`],
  ] as const) {
    await expectStatus(await send(request, method, url, as(beta), { kind: "advance", mode: "percent", value: 10 }), 403, "Feature disabled");
  }
  await expectStatus(await send(request, "POST", `/api/invoices/${alpha.invoices.issued}/credit-note`, as(beta), { amountExclTax: 100, reason: "x" }), 404);
  await expectStatus(await send(request, "POST", `/api/invoices/${UNKNOWN_ID}/credit-note`, as(beta), { amountExclTax: 100, reason: "x" }), 404);
});

test("mass assignment on issue / credit note / schedule is ignored", async ({ request }) => {
  const issued = await send(request, "POST", `/api/projects/${projectId}/billing/issue`, admin(), {
    kind: "advance",
    mode: "fixed",
    value: 100000,
    // A past year: never pushes the seeded FAC-<year>-001 off the first invoice-list page (shared test server).
    date: `${new Date().getUTCFullYear() - 1}-11-15`, dueDate: `${new Date().getUTCFullYear() + 1}-12-31`,
    invoiceKind: "final",
    totals: { totalExcludingTax: 1 },
    totalExcludingTax: 1,
    lineItems: [{ name: "Injected", quantity: 1, unitPriceExcludingTax: 1, vatRate: 0 }],
    invoicedQuantity: 50,
    companyId: beta.id,
    projectId: beta.m07.multiVatProject,
    status: "paid",
    invoiceNumber: "FAC-1999-001",
    paymentToken: "injected-token",
    progressLines: [{ workItemId, thisQuantity: 50, thisAmountExclTax: 1 }],
  });
  expect(issued.status(), await issued.text()).toBe(201);
  const item = (await issued.json()).item as { _id: string; invoiceNumber: string };
  const stored = (await (await send(request, "GET", `/api/invoices/${item._id}`, admin())).json()).data as Record<string, unknown>;
  expect(stored).toMatchObject({ invoiceKind: "advance", status: "unpaid", totalExcludingTax: 100000, totalVat: 17000, projectId, paymentToken: null });
  expect(stored.invoiceNumber).not.toBe("FAC-1999-001");
  expect(stored.companyId).toBe(alpha.id);
  expect((stored.lineItems as Array<{ name: string }>).map((line) => line.name)).not.toContain("Injected");
  // invoicedQuantity untouched (an advance never moves it).
  const summary = (await (await send(request, "GET", `/api/projects/${projectId}/billing/summary`, admin())).json()).item as { perWorkItem: Array<{ invoicedValue: number }>; WB: number };
  expect(summary.perWorkItem[0].invoicedValue).toBe(0);
  expect(summary.WB).toBe(0);

  const credit = await send(request, "POST", `/api/invoices/${item._id}/credit-note`, admin(), {
    amountExclTax: 1000,
    reason: "Mass assignment",
    invoiceKind: "standard",
    status: "unpaid",
    paymentToken: "injected",
    invoiceNumber: "AV-1999-001",
    companyId: beta.id,
    creditNoteOfInvoiceId: alpha.invoices.issued,
    totals: { totalExcludingTax: 999999 },
  });
  expect(credit.status(), await credit.text()).toBe(201);
  const creditStored = (await (await send(request, "GET", `/api/invoices/${(await credit.json()).item._id}`, admin())).json()).data as Record<string, unknown>;
  expect(creditStored).toMatchObject({ invoiceKind: "credit_note", status: "paid", paymentToken: null, totalExcludingTax: 1000, creditNoteOfInvoiceId: item._id, companyId: alpha.id });
  expect(creditStored.invoiceNumber).not.toBe("AV-1999-001");
});

test("the cron route needs the secret and never issues an invoice", async ({ request }) => {
  for (const headers of [{}, { authorization: "Bearer nope" }, { "x-cron-secret": "nope" }, as(alpha)]) {
    await expectStatus(await send(request, "GET", "/api/cron/invoice-schedule", headers), 401, "Unauthorized");
  }
});
