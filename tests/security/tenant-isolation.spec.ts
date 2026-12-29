/**
 * M01/B7: tenant-isolation matrix (01-TESTING-STRATEGY.md §4.4 items 2, 3, 7).
 *  1. Every company route with an id param × every method × every Beta role, called with Alpha's
 *     seed ids → 403/404 and no Alpha id or name in the body.
 *  2. Every list route (GET without params) as Beta's administrator → no Alpha id or name.
 *  3. Create routes with references: Alpha ids as Beta → 400/404 and nothing created.
 *  4. Mass assignment: companyId / user / userId / createdBy in the body are ignored.
 *  5. Suspended company (Gamma): every company / company-self route and method → 403.
 */
import { readFileSync } from "fs";
import path from "path";

import { expect, test, type APIRequestContext, type APIResponse } from "@playwright/test";

import type { SeedCompany, SeedIds } from "../../scripts/seed-test";
import { cookieFor } from "../setup/auth";
import { fillWithSeedIds, paramNames, unmappedParams } from "./id-params";
import { ROUTE_CLASSIFICATION, type RouteClass } from "./route-classification";
import { ROUTES, type HttpMethod } from "./route-manifest";

const seed = JSON.parse(readFileSync(path.join(process.cwd(), "tests", ".seed-ids.json"), "utf8")) as SeedIds;
const alpha = seed.companies.alpha;
const beta = seed.companies.beta;
const gamma = seed.companies.gamma;

const DUMMY_OBJECT_ID = "64b000000000000000000001";

/** Server-sent-event streams never end; they are only checked for the 403 on a suspended company. */
const STREAMING_ROUTES = new Set(["/api/activity/events", "/api/me/events"]);

/**
 * Reasoned exceptions to "suspended company → 403" (item 5). Key "<METHOD> <url>".
 */
export const SUSPENDED_EXCEPTIONS: Record<string, { expectedStatuses: number[]; reason: string }> = {
  "POST /api/logout": {
    expectedStatuses: [200],
    reason: "A user of a suspended company must still be able to end the session; logout only clears the cookie and returns no data.",
  },
  "GET /api/me": {
    expectedStatuses: [200],
    reason: "The app shell reads the caller's own profile to render the session (and later the suspension notice). It returns only the caller's own user record, no company data.",
  },
  "GET /api/workspaces": {
    expectedStatuses: [200],
    reason: "A member of a suspended company must still reach their other companies and invitations. It returns only the caller's own memberships and invitations, no data of the suspended company.",
  },
  "POST /api/workspaces/switch": {
    expectedStatuses: [400],
    reason: "Leaving a suspended company for another company of the same account must stay possible. The probe names no company (400); the target company is checked on its own (403 when suspended).",
  },
  "POST /api/workspaces/join": {
    expectedStatuses: [400],
    reason: "Joining another company that invited the caller's own email must stay possible. The probe names no invitation (400); the invited company is checked on its own (refused when suspended).",
  },
};

function cookieOf(company: SeedCompany, role: string): string {
  const user = company.users[role as keyof SeedCompany["users"]];
  if (!user) throw new Error(`No ${role} in ${company.key}`);
  return cookieFor({ id: user.id, name: user.name, email: user.email, role: user.role, companyId: company.id });
}

/** Every Alpha id in the seed file plus Alpha's names / email domain. */
function collectMarkers(company: SeedCompany): string[] {
  const markers = new Set<string>();
  const visit = (value: unknown) => {
    if (typeof value === "string" && /^[a-f0-9]{24}$/i.test(value)) markers.add(value);
    else if (Array.isArray(value)) value.forEach(visit);
    else if (value && typeof value === "object") Object.values(value).forEach(visit);
  };
  visit(company);
  markers.add(company.name);
  markers.add(`${company.key}.test`);
  return [...markers];
}

const ALPHA_MARKERS = collectMarkers(alpha);

async function expectNoAlphaData(response: APIResponse, label: string) {
  const text = await response.text().catch(() => "");
  const decoded = text.replace(/\\u([0-9a-f]{4})/gi, (_m, hex: string) => String.fromCharCode(parseInt(hex, 16)));
  const leaked = ALPHA_MARKERS.filter((marker) => decoded.includes(marker));
  expect(leaked, `${label} leaked Alpha data`).toEqual([]);
}

async function call(api: APIRequestContext, method: HttpMethod, url: string, cookie: string, data?: unknown) {
  return api.fetch(url, {
    method,
    headers: { cookie },
    data: method === "GET" ? undefined : (data ?? {}),
    maxRedirects: 0,
    failOnStatusCode: false,
    timeout: 30_000,
  });
}

function routesOf(...classes: RouteClass[]) {
  return ROUTES.filter((route) => classes.includes(ROUTE_CLASSIFICATION[route.url]));
}

const BETA_ROLES = Object.keys(beta.users);
const companyRoutes = routesOf("company", "company-self");
const idRoutes = companyRoutes.filter((route) => paramNames(route.url).length > 0);

/**
 * Valid bodies for mutating id routes that validate the body before looking the record up, so the
 * 403/404 proves the ownership check (an invalid body would only prove validation).
 * Key "<METHOD> <url template>". Any route not listed gets `{}`.
 */
const ID_BODIES: Record<string, Record<string, unknown>> = {
  // Client spec 21 Dec 2026: valid bodies, so the answer is about the foreign id (403 / 404), not the input (400).
  "PATCH /api/document-categories/[id]": { name: "Cross-company rename" },
  "POST /api/fleet/[id]/assignments": { target: "none" },
  "PATCH /api/settings/users/[id]/price-visibility": { canSeePrices: false },
  "POST /api/suppliers/[id]/catalogue": { name: "Cross-company item" },
  "POST /api/suppliers/[id]/catalogue/import": { rows: [{ row: 2, body: { name: "Cross-company item" } }], dryRun: true },
  "PATCH /api/catalogue/[id]": { name: "Cross-company rename" },
  "PATCH /api/custom-fields/[id]": { showInList: true },
  "PATCH /api/expenses/[id]": { notes: "Cross-company edit" },
  "PATCH /api/projects/[id]": { name: "Cross-company rename" },
  "POST /api/projects/[id]/status": { to: "planned" },
  "POST /api/projects/[id]/links": { type: "quote", id: alpha.quotes.accepted },
  "DELETE /api/projects/[id]/links": { type: "quote", id: alpha.quotes.accepted },
  "PATCH /api/calendar/[id]": { title: "Cross-company rename" },
  "PATCH /api/documents/[id]": { name: "Cross-company rename" },
  "POST /api/documents/[id]/versions": { storageKey: "companies/64b0000000000000000000ff/documents/2026/12/00000000-0000-4000-8000-000000000000-x.pdf" },
  "POST /api/projects/[id]/decisions": { title: "Cross-company decision", decision: "Cross-company text" },
  "PATCH /api/projects/[id]/decisions/[decisionId]": { title: "Cross-company rename" },
  // M04/B5: valid bodies, so the answer proves the feature/ownership check, not the validation.
  "PATCH /api/tenders/[id]/rows": { rows: [], baseUpdatedAt: "2026-01-01T00:00:00.000Z" },
  "POST /api/tenders/[id]/reset-row": { rowId: "00000000-0000-4000-8000-000000000000" },
  "POST /api/tenders/[id]/validate": { clientId: beta.clients[0], defaultVatRate: 17 },
  "POST /api/quotes/[id]/create-project": { name: "Cross-company project" },
  "PATCH /api/work-items/[id]": { status: "done" },
  // C4: manual work item, a valid body so the 403/404 proves the ownership check.
  "POST /api/projects/[id]/work-items": { description: "Cross-company work item", contractQuantity: 1 },
  // M05/B1: valid bodies (Beta roles are refused on the construction feature first, then on ownership).
  "POST /api/projects/[id]/assignments": { userId: beta.users.technician?.id ?? "", startDate: "2026-12-01", endDate: "2026-12-02" },
  "PATCH /api/projects/[id]/assignments/[assignmentId]": { instructions: "Cross-company edit" },
  "POST /api/absences/[id]/approve": { note: "Cross-company approval" },
  "POST /api/absences/[id]/reject": { note: "Cross-company refusal" },
  "POST /api/absences/[id]/cancel": { note: "Cross-company cancel" },
  "PATCH /api/checklists/templates/[id]": { name: "Cross-company rename" },
  "PATCH /api/checklists/[checklistId]/items/[itemId]": { confirmed: true, note: "Cross-company" },
  "POST /api/projects/[id]/checklists": { date: "2026-12-01" },
  // M05/B5: a valid override, so the answer proves the feature / ownership check.
  "PUT /api/projects/[id]/reminder-rules": { rules: [{ event: "assignment_start", offsetsMinutes: [60], channels: ["push"], recipients: "assignees", isActive: true }] },
  // M06/B3: valid bodies, so the answer proves the feature / ownership check, not the validation.
  "PATCH /api/materials/[id]": { name: "Cross-company rename" },
  "POST /api/materials/[id]/adjust": { quantity: 1, reason: "Cross-company" },
  "POST /api/materials/[id]/receive": { quantity: 1 },
  "POST /api/projects/[id]/material-requirements": { materialId: beta.materials.cement, requiredQty: 1 },
  "POST /api/projects/[id]/material-requirements/from-work-items": { workItemIds: [beta.quoteProject.workItems[1]], ratios: [{ materialId: beta.materials.cement, qtyPerUnit: 1 }] },
  "PATCH /api/projects/[id]/material-requirements/[reqId]": { notes: "Cross-company" },
  "POST /api/projects/[id]/material-requirements/[reqId]/reserve": { quantity: 1 },
  "POST /api/projects/[id]/material-requirements/[reqId]/release": { quantity: 1 },
  "POST /api/projects/[id]/material-requirements/[reqId]/consume": { quantity: 1 },
  // end M06/B3
  // M06/B4
  "PATCH /api/purchase-orders/[id]": { notes: "Cross-company edit" },
  "POST /api/purchase-orders/[id]/reject": { reason: "Cross-company" },
  "POST /api/purchase-orders/[id]/cancel": { reason: "Cross-company" },
  "POST /api/purchase-orders/[id]/send": { recipients: ["cross-company@example.test"] },
  "POST /api/purchase-orders/[id]/receipts": { lines: [{ lineId: alpha.purchaseOrders.sentLine, quantity: 1 }] },
  "POST /api/purchase-orders/[id]/close-short": { reason: "Cross-company" },
  // end M06/B4
  // M06/B5: valid bodies, so the answer proves the feature / ownership check, not the validation.
  "POST /api/projects/[id]/media/presign": { fileName: "site.jpg", mimeType: "image/jpeg", sizeBytes: 1024, kind: "photo" },
  "POST /api/projects/[id]/media": { kind: "comment", comment: "Cross-company comment" },
  "PATCH /api/projects/[id]/media/[mediaId]": { title: "Cross-company rename" },
  // end M06/B5
  // M06/B6: valid bodies, so the answer proves the feature / ownership check (Beta roles: construction OFF).
  "POST /api/projects/[id]/threads": { title: "Cross-company thread", visibility: "internal" },
  "PATCH /api/projects/[id]/threads/[threadId]": { title: "Cross-company rename" },
  "POST /api/projects/[id]/threads/[threadId]/messages": { body: "Cross-company message" },
  "PATCH /api/projects/[id]/threads/[threadId]/messages/[messageId]": { body: "Cross-company edit" },
  "POST /api/projects/[id]/threads/[threadId]/upload-presign": { fileName: "cross.pdf", mimeType: "application/pdf", size: 100 },
  "POST /api/projects/[id]/external-participants": { role: "customer", name: "Cross-company guest", email: "cross-company@example.test" },
  "PATCH /api/projects/[id]/external-participants/[participantId]": { permissions: { canPost: false } },
  // end M06/B6
  // M07/B3: valid bodies, so the answer proves the feature / ownership check (Beta roles: construction OFF).
  "POST /api/projects/[id]/work-items/[workItemId]/progress": { mode: "percent", value: 10 },
  "POST /api/projects/[id]/progress/batch": { entries: [{ workItemId: alpha.m07.multiVatItems[0], mode: "percent", value: 10 }] },
  // end M07/B3
  // M07/B4
  "POST /api/projects/[id]/amendments": { title: "Cross-company amendment" },
  "POST /api/projects/[id]/amendments/report": { title: "Cross-company report" },
  "PATCH /api/projects/[id]/amendments/[amendmentId]": { title: "Cross-company rename" },
  "POST /api/projects/[id]/amendments/[amendmentId]/send": { recipients: ["cross-company@example.test"] },
  // end M07/B4
  // M07/B5: valid bodies, so the answer proves the feature / ownership check, not the validation.
  "POST /api/projects/[id]/billing/preview": { kind: "advance", mode: "percent", value: 10 },
  "POST /api/projects/[id]/billing/issue": { kind: "advance", mode: "percent", value: 10 },
  "PUT /api/projects/[id]/billing/schedule": { entries: [] },
  "POST /api/invoices/[id]/credit-note": { amountExclTax: 100, reason: "Cross-company credit" },
  // end M07/B5
  // M07/F3: valid body, so the answer proves the ownership check.
  "POST /api/invoices/[id]/credit-note/preview": { amountExclTax: 100 },
  // end M07/F3
  // M07/B6: valid bodies, so the answer proves the feature / ownership check (Beta roles: construction OFF).
  "PATCH /api/projects/[id]/completion-reports/[reportId]": { summary: "Cross-company edit" },
  "POST /api/projects/[id]/completion-reports/[reportId]/sign-onsite": { signerName: "Cross-company", signatureDataUrl: "data:image/png;base64,iVBORw0KGgo=" },
  "POST /api/projects/[id]/completion-reports/[reportId]/send-remote": { recipients: ["cross-company@example.test"] },
  // end M07/B6
  "POST /api/share-links/[id]/email": { to: ["cross-company@example.test"], token: "A".repeat(43) },
  "PATCH /api/time-entries/[id]": { hours: 1 },
  "PATCH /api/settings/users/[id]/cost-rate": { hourlyCostRate: 1 },
  "PATCH /api/tasks/[id]": { title: "Cross-company rename" },
  "POST /api/tasks/[id]/status": { to: "done" },
  "POST /api/tasks/[id]/delegate": { toUserId: alpha.users.standard_user!.id },
  "POST /api/tasks/[id]/comments": { body: "Cross-company comment" },
  "PATCH /api/tasks/[id]/comments/[commentId]": { body: "Cross-company edit" },
  "PATCH /api/invoices/[id]": { subject: "Cross-company edit" },
  "PATCH /api/quotes/[id]": { subject: "Cross-company edit" },
  "PATCH /api/quotes/[id]/status": { to: "sent" },
  "PATCH /api/suppliers/[id]": { fullName: "Cross-company rename" },
  "PATCH /api/tickets/[id]/status": { status: "resolved" },
  "PATCH /api/vehicles/[id]": { notes: "Cross-company edit" },
  "POST /api/vehicles/[id]/reminders": { kind: "service", dueDate: "2027-03-01" },
  "PATCH /api/vehicles/[id]/reminders/[reminderId]": { action: "cancel" },
  "PATCH /api/workflows/[id]": { name: { en: "Cross-company rename", fr: "Renommage croisé" } },
  "POST /api/tickets/[id]/messages": { body: "Cross-company reply" },
  "POST /api/expenses/[id]/actions": { action: "archive" },
  // Fleet & equipment (spec 18 Dec 2026): valid bodies, so the answer comes from the resource lookup, not the validation.
  "POST /api/fleet/[id]/documents/upload-url": { fileName: "registration.pdf", mimeType: "application/pdf", size: 1024 },
  "POST /api/fleet/[id]/documents": { storageKey: `companies/${beta.id}/fleet/2026/12/00000000-0000-4000-8000-000000000000-registration.pdf`, fileName: "registration.pdf", mimeType: "application/pdf" },
  // Human resources (29 Dec 2026): valid bodies, so the answer comes from the employee lookup, not the validation.
  "PATCH /api/hr/employees/[id]": { jobTitle: "Cross-company edit" },
  "POST /api/hr/employees/[id]/absences": { type: "holiday", startDate: "2027-03-01", endDate: "2027-03-02" },
  "POST /api/hr/employees/[id]/credentials": { kind: "qualification", title: "Cross-company entry" },
  "PUT /api/hr/employees/[id]/credentials/[credentialId]": { kind: "qualification", title: "Cross-company entry" },
  "POST /api/hr/employees/[id]/visits": { kind: "periodic", visitDate: "2027-03-01" },
  "PUT /api/hr/employees/[id]/visits/[visitId]": { kind: "periodic", visitDate: "2027-03-01" },
  "POST /api/hr/employees/[id]/accidents": { occurredOn: "2026-12-01", description: "Cross-company entry" },
  "PUT /api/hr/employees/[id]/accidents/[accidentId]": { occurredOn: "2026-12-01", description: "Cross-company entry" },
  "PUT /api/hr/employees/[id]/admin": { taxClass: "1" },
  "PUT /api/hr/employees/[id]/schedule": { schedule: null },
  "PUT /api/hr/employees/[id]/cost-rate": { hourlyCostRate: 30 },
  "POST /api/hr/employees/[id]/departure": { action: "record", lastDay: "2027-03-31" },
  "PUT /api/hr/employees/[id]/leave": { year: 2027, days: 26, carryOver: 0 },
  "POST /api/hr/employees/[id]/pay": { kind: "salary", amount: 3000, period: "month", startsOn: "2027-01-01" },
  "PUT /api/hr/employees/[id]/pay/[payId]": { kind: "salary", amount: 3000, period: "month", startsOn: "2027-01-01" },
  "PUT /api/hr/time/[shiftId]": { employeeId: "0123456789abcdef01234567", date: "2026-12-01", start: "08:00", end: "12:00" },
  "POST /api/hr/employees/[id]/documents/upload-url": { fileName: "contract.pdf", mimeType: "application/pdf", size: 1024 },
  "POST /api/hr/employees/[id]/documents": { storageKey: `companies/${beta.id}/hr/2026/12/00000000-0000-4000-8000-000000000000-contract.pdf`, fileName: "contract.pdf", mimeType: "application/pdf" },
  "PATCH /api/hr/employees/[id]/documents/[documentId]": { name: "Cross-company rename" },
  "POST /api/expenses/[id]/attachments": {
    attachment: {
      originalName: "receipt.pdf",
      displayName: "receipt.pdf",
      mimeType: "application/pdf",
      extension: "pdf",
      sizeBytes: 1024,
      storageKey: `companies/${beta.id}/expenses/2026/12/00000000-0000-4000-8000-000000000000-receipt.pdf`,
      url: "https://private.invalid/receipt.pdf",
    },
  },
  "DELETE /api/expenses/[id]/attachments": { attachmentId: alpha.attachments.expense, reason: "wrong_document" },
  "POST /api/invoices/[id]/recurrence": { frequency: "monthly", nextOccurrenceAt: "2027-01-15" },
  "POST /api/invoices/[id]/reminders/legal-recovery/sent-to-court": { registeredMailNumber: "RR123456789LU", registeredMailDate: "2026-11-30" },
  "POST /api/invoices/[id]/reminders/send": { level: 1 },
  "POST /api/invoices/[id]/reminders/preview": { level: 1 },
  "POST /api/quotes/[id]/reject-reply": { message: "Cross-company reply", locale: "en" },
};

/** external_accountant is a portal-only role: every CRM route rejects its CRM session (401/403). */
const PORTAL_ONLY_ROLES = new Set(["external_accountant"]);

// ── 0. every dynamic company route is registered in id-params.ts ─────────────
test("every company route param is mapped in tests/security/id-params.ts", () => {
  const missing = idRoutes.flatMap((route) => unmappedParams(route.url).map((name) => `${route.url} [${name}]`));
  expect(missing).toEqual([]);
});

// ── 1. Alpha ids as every Beta role ──────────────────────────────────────────
test.describe("company routes refuse another company's ids", () => {
  for (const route of idRoutes) {
    for (const method of route.methods) {
      test(`${method} ${route.url} with Alpha ids → 403/404 for every Beta role`, async ({ request }) => {
        const url = fillWithSeedIds(route.url, alpha);
        for (const role of BETA_ROLES) {
          const response = await call(request, method, url, cookieOf(beta, role), ID_BODIES[`${method} ${route.url}`]);
          const label = `${role} ${method} ${url}`;
          if (PORTAL_ONLY_ROLES.has(role) && response.status() === 307) {
            // Browser download routes answer an unauthenticated session with a redirect to the login page.
            const location = new URL(response.headers()["location"] ?? "", "http://localhost");
            expect(location.pathname, `${label} redirected to ${location.href}`).toBe("/login");
            continue;
          }
          const allowed = PORTAL_ONLY_ROLES.has(role) ? [401, 403, 404] : [403, 404];
          expect(allowed, `${label} returned ${response.status()}`).toContain(response.status());
          await expectNoAlphaData(response, label);
        }
      });
    }
  }
});

// ── 2. list routes as Beta administrator ────────────────────────────────────
test.describe("list routes never return another company's data", () => {
  for (const route of companyRoutes.filter((r) => paramNames(r.url).length === 0 && r.methods.includes("GET"))) {
    if (STREAMING_ROUTES.has(route.url)) continue;
    test(`GET ${route.url} as Beta administrator has no Alpha data`, async ({ request }) => {
      const response = await call(request, "GET", route.url, cookieOf(beta, "administrator"));
      expect(response.status(), `GET ${route.url}`).toBeLessThan(500);
      await expectNoAlphaData(response, `GET ${route.url}`);
    });
  }
});

// ── 3. references to another company's records in create bodies ─────────────
type Refs = { clientId: string; supplierId: string; quoteId: string; invoiceId: string };
const ALPHA_REFS: Refs = { clientId: alpha.clients[0], supplierId: alpha.suppliers[0], quoteId: alpha.quotes.accepted, invoiceId: alpha.invoices.issued };
const BETA_REFS: Refs = { clientId: beta.clients[0], supplierId: beta.suppliers[0], quoteId: beta.quotes.accepted, invoiceId: beta.invoices.issued };

type ReferenceCase = {
  name: string;
  url: string;
  body: (refs: Refs, ctx: { categoryId: string }) => Record<string, unknown>;
  /** Beta list proving nothing was created (pagination.total before = after). */
  countUrl: string;
  /**
   * Control: the same body with Beta's own ids must succeed, proving the refusal comes from the
   * ownership check and not from an invalid body. False only where success has external side
   * effects the test server cannot perform (real Stripe API, emails to real clients).
   */
  control: boolean;
};

const LINE = { name: "Item", quantity: 1, unitPriceExcludingTax: 100, vatRate: 17 };

const REFERENCE_CASES: ReferenceCase[] = [
  {
    name: "quote for Alpha's client",
    url: "/api/quotes",
    body: (r) => ({ clientId: r.clientId, date: "2026-11-30", lineItems: [LINE] }),
    countUrl: "/api/quotes?limit=100",
    control: true,
  },
  {
    name: "invoice for Alpha's client",
    url: "/api/invoices",
    body: (r) => ({ clientId: r.clientId, subject: "Cross invoice", dueDate: "2026-12-30", lineItems: [LINE] }),
    countUrl: "/api/invoices?limit=100",
    control: true,
  },
  {
    name: "invoice from Alpha's quote",
    url: "/api/invoices",
    body: (r) => ({ quoteId: r.quoteId, dueDate: "2026-12-30" }),
    countUrl: "/api/invoices?limit=100",
    control: true,
  },
  {
    name: "note linked to Alpha's client",
    url: "/api/notes",
    body: (r) => ({ title: "Cross note", description: "x", linkedType: "client", linkedId: r.clientId, followUpDate: "2026-12-15" }),
    countUrl: "/api/notes?limit=100",
    control: true,
  },
  {
    name: "note linked to Alpha's supplier",
    url: "/api/notes",
    body: (r) => ({ title: "Cross note", description: "x", linkedType: "supplier", linkedId: r.supplierId, followUpDate: "2026-12-15" }),
    countUrl: "/api/notes?limit=100",
    control: true,
  },
  {
    name: "expense with Alpha's supplier",
    url: "/api/expenses",
    body: (r, ctx) => ({ status: "draft", amountExclVatCents: 100, vatRate: 17, expenseDate: "2026-11-30", categoryId: ctx.categoryId, supplierId: r.supplierId }),
    countUrl: "/api/expenses?limit=100",
    control: true,
  },
  {
    name: "expense linked to Alpha's client",
    url: "/api/expenses",
    body: (r, ctx) => ({ status: "draft", amountExclVatCents: 100, vatRate: 17, expenseDate: "2026-11-30", categoryId: ctx.categoryId, clientId: r.clientId }),
    countUrl: "/api/expenses?limit=100",
    control: true,
  },
  {
    name: "expense linked to Alpha's invoice",
    url: "/api/expenses",
    body: (r, ctx) => ({ status: "draft", amountExclVatCents: 100, vatRate: 17, expenseDate: "2026-11-30", categoryId: ctx.categoryId, invoiceId: r.invoiceId }),
    countUrl: "/api/expenses?limit=100",
    control: true,
  },
  {
    name: "smart action: invoice from Alpha's quote",
    url: "/api/dashboard/smart-actions",
    body: (r) => ({ action: "create-invoice-from-quote", quoteId: r.quoteId }),
    countUrl: "/api/invoices?limit=100",
    // Beta's only signed quote is already converted by the "invoice from Alpha's quote" control.
    // An unscoped lookup would answer 409/422/201 here, never 404, so the status check stays strict.
    control: false,
  },
  {
    name: "smart action: reminder for Alpha's invoice",
    url: "/api/dashboard/smart-actions",
    body: (r) => ({ action: "send-invoice-reminder", invoiceId: r.invoiceId }),
    countUrl: "/api/invoices?limit=100",
    control: false,
  },
  {
    name: "Stripe checkout for Alpha's invoice",
    url: "/api/stripe/checkout",
    body: (r) => ({ invoiceId: r.invoiceId, type: "full" }),
    countUrl: "/api/invoices?limit=100",
    control: false,
  },
];

async function totalOf(api: APIRequestContext, url: string, cookie: string): Promise<number> {
  const json = (await (await call(api, "GET", url, cookie)).json()) as { pagination?: { total?: number } };
  const total = Number(json.pagination?.total);
  expect(Number.isFinite(total), `${url} has no pagination.total`).toBe(true);
  return total;
}

async function betaCategoryId(api: APIRequestContext, cookie: string): Promise<string> {
  const json = (await (await call(api, "GET", "/api/expenses/categories", cookie)).json()) as { categories?: { _id?: string; id?: string }[] };
  const first = json.categories?.[0];
  return String(first?._id ?? first?.id ?? "");
}

test.describe("create routes refuse references to another company's records", () => {
  for (const testCase of REFERENCE_CASES) {
    test(`POST ${testCase.url}: ${testCase.name} → 400/404, nothing created`, async ({ request }) => {
      const cookie = cookieOf(beta, "administrator");
      const ctx = { categoryId: await betaCategoryId(request, cookie) };
      const before = await totalOf(request, testCase.countUrl, cookie);
      const response = await call(request, "POST", testCase.url, cookie, testCase.body(ALPHA_REFS, ctx));
      expect([400, 403, 404], `${testCase.name} returned ${response.status()}`).toContain(response.status());
      await expectNoAlphaData(response, testCase.name);
      expect(await totalOf(request, testCase.countUrl, cookie), `${testCase.name} created a record`).toBe(before);

      if (testCase.control) {
        const control = await call(request, "POST", testCase.url, cookie, testCase.body(BETA_REFS, ctx));
        expect(control.status(), `control with Beta's own ids: ${await control.text()}`).toBeLessThan(300);
      }
    });
  }
});

// ── 4. mass assignment ───────────────────────────────────────────────────────
const FORGED_OWNER = {
  companyId: alpha.id,
  user: alpha.ownerUserId,
  userId: alpha.ownerUserId,
  createdBy: alpha.ownerUserId,
};

type MassCase = { name: string; createUrl: string; body: Record<string, unknown>; readUrl: (id: string) => string; deleteUrl: (id: string) => string };

const MASS_CASES: MassCase[] = [
  {
    name: "client",
    createUrl: "/api/clients",
    body: { clientType: "company", companyName: "Mass Assignment Client", responsibleEmail: "mass@beta.test" },
    readUrl: (id) => `/api/clients/${id}`,
    deleteUrl: (id) => `/api/clients/${id}`,
  },
  {
    name: "supplier",
    createUrl: "/api/suppliers",
    body: { fullName: "Mass Assignment Supplier", email: "mass-supplier@beta.test" },
    readUrl: (id) => `/api/suppliers/${id}`,
    deleteUrl: (id) => `/api/suppliers/${id}`,
  },
  {
    name: "catalogue item",
    createUrl: "/api/catalogue",
    body: { name: "Mass Assignment Item", priceExcludingTax: 10, vatRate: 17, type: "product" },
    readUrl: (id) => `/api/catalogue/${id}`,
    deleteUrl: (id) => `/api/catalogue/${id}`,
  },
  {
    name: "note",
    createUrl: "/api/notes",
    body: { title: "Mass Assignment Note", description: "x", linkedType: "client", linkedId: beta.clients[0] },
    readUrl: (id) => `/api/notes/${id}`,
    deleteUrl: (id) => `/api/notes/${id}`,
  },
];

function createdId(json: Record<string, unknown>): string {
  const data = (json.data ?? json.item ?? json) as Record<string, unknown>;
  return String(data._id ?? data.id ?? "");
}

test.describe("mass assignment of owner fields is ignored", () => {
  for (const massCase of MASS_CASES) {
    test(`POST ${massCase.createUrl} with Alpha's companyId/user stays in Beta`, async ({ request }) => {
      const betaCookie = cookieOf(beta, "administrator");
      const alphaCookie = cookieOf(alpha, "administrator");
      const response = await call(request, "POST", massCase.createUrl, betaCookie, { ...massCase.body, ...FORGED_OWNER });
      if (response.status() >= 400) {
        // Rejected outright is acceptable, as long as nothing leaked.
        expect(response.status(), `${massCase.name} create`).toBeLessThan(500);
        return;
      }
      const id = createdId((await response.json()) as Record<string, unknown>);
      expect(id, `${massCase.name} create returned no id`).toMatch(/^[a-f0-9]{24}$/);
      try {
        const asBeta = await call(request, "GET", massCase.readUrl(id), betaCookie);
        expect(asBeta.status(), `${massCase.name} must be readable by Beta`).toBe(200);
        const body = JSON.stringify(await asBeta.json());
        expect(body, `${massCase.name} kept a forged owner`).not.toContain(alpha.id);
        expect(body, `${massCase.name} kept a forged owner`).not.toContain(alpha.ownerUserId);
        const asAlpha = await call(request, "GET", massCase.readUrl(id), alphaCookie);
        expect(asAlpha.status(), `${massCase.name} must not be visible to Alpha`).toBe(404);
      } finally {
        await call(request, "DELETE", massCase.deleteUrl(id), betaCookie);
      }
    });
  }

  test("PATCH /api/clients/[id] with Alpha's companyId keeps the client in Beta", async ({ request }) => {
    const betaCookie = cookieOf(beta, "administrator");
    const id = beta.clients[4];
    const patch = await call(request, "PATCH", `/api/clients/${id}`, betaCookie, { ...FORGED_OWNER });
    expect(patch.status(), "PATCH status").toBeLessThan(500);
    const asBeta = await call(request, "GET", `/api/clients/${id}`, betaCookie);
    expect(asBeta.status()).toBe(200);
    const asAlpha = await call(request, "GET", `/api/clients/${id}`, cookieOf(alpha, "administrator"));
    expect(asAlpha.status(), "Beta's client must not move to Alpha").toBe(404);
  });
});

// ── 5. suspended company ─────────────────────────────────────────────────────
function fillDummy(url: string): string {
  return url.replace(/\[(?:\.\.\.)?[^\]]+\]/g, DUMMY_OBJECT_ID);
}

test.describe("suspended company gets 403 on every company route", () => {
  for (const route of companyRoutes) {
    for (const method of route.methods) {
      const key = `${method} ${route.url}`;
      test(`${key} → 403 for suspended Gamma`, async ({ request }) => {
        const response = await call(request, method, fillDummy(route.url), cookieOf(gamma, "administrator"));
        const exception = SUSPENDED_EXCEPTIONS[key];
        const expected = exception ? exception.expectedStatuses : [403];
        expect(expected, `${key} returned ${response.status()}`).toContain(response.status());
        if (!exception) {
          const json = (await response.json().catch(() => ({}))) as { message?: string };
          expect(json.message, `${key} message`).toBe("Company suspended");
        }
      });
    }
  }
});
