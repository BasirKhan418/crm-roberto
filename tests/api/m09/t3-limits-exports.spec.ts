/**
 * M09/T3 (Wave 3, agent A): the T3 lines no other M09 API spec covers, at the HTTP level.
 *  - user limit 409: the plan's maxUsers counts active users + pending invitations; the next invitation → 409
 *    entitlements.errors.userLimitReached {limit, used}; extraUsers raises the limit; accepting a pending invitation
 *    after the limit was lowered → 409 (nothing accepted), raised again → the same token is accepted.
 *  - storage limit: the effective upload limit is min(Company quota, plan storage) (M09-D11) — the company's own
 *    /api/settings/usage shows it; extra storage raises it (and the M06 quota with it). The 402 itself needs > 1 GB of
 *    stored bytes (the plan minimum), so it is proven on the real presign route in
 *    tests/integration/modules/m09-t3-storage-limit.test.ts.
 *  - disabled ≠ hidden: hiding expenses keeps /api/expenses at 200; an override that disables expenses → 403
 *    "Feature disabled" on its APIs while /api/exports/accounting-rows and /api/exports/vat-summary still return the
 *    historical expense; removing the override → 200 again with the data untouched.
 * Isolation (single shared server): everything runs on a company this spec creates itself (POST /api/workspace-setup
 * with the test bootstrap code; the seeded Alpha / Beta / Gamma / Delta are never touched). It is suspended through
 * its licence in afterAll. Serial; api project only.
 */
import { randomUUID } from "crypto";

import { expect, test, type APIRequestContext } from "@playwright/test";

import { expectStatus, send, superAdmin } from "../helpers";

const GB = 1024 * 1024 * 1024;
const LIMIT_MESSAGE = "__i18n__:entitlements.errors.userLimitReached";
const TAG = randomUUID().slice(0, 8);

let ownerCookie: Record<string, string> = {};
let companyId = "";

type Playwright = { request: { newContext: () => Promise<APIRequestContext> } };

async function patchLicence(request: APIRequestContext, body: unknown) {
  const response = await send(request, "PATCH", `/api/admin/subscriptions/${companyId}`, superAdmin(), body);
  const text = await response.text();
  expect(response.status(), text).toBe(200);
  return JSON.parse(text).item as { entitlements: { limits: { maxUsers: number | null; storageGb: number | null } } };
}

async function invite(request: APIRequestContext, label: string) {
  return send(request, "POST", "/api/settings/users", ownerCookie, { email: `m09-t3-${label}-${TAG}@seats.test`, role: "standard_user" });
}

async function seatsUsed(request: APIRequestContext): Promise<number> {
  const response = await send(request, "GET", "/api/settings/modules", ownerCookie);
  expect(response.status(), await response.text()).toBe(200);
  return (await response.json()).item.licence.usage.users as number;
}

/** Accepts an invitation in a throw-away context (a success sets a session cookie that must not leak). */
async function accept(playwright: Playwright, token: string) {
  const context = await playwright.request.newContext();
  try {
    const response = await context.post("/api/invitations/accept", {
      data: { token, name: "Seat User", password: "Seat1234!", confirmPassword: "Seat1234!" },
      failOnStatusCode: false,
    });
    return { status: response.status(), body: await response.json().catch(() => ({})) };
  } finally {
    await context.dispose();
  }
}

async function storageLimitBytes(request: APIRequestContext): Promise<number> {
  const response = await send(request, "GET", "/api/settings/usage", ownerCookie);
  expect(response.status(), await response.text()).toBe(200);
  return (await response.json()).item.limits.storageBytes as number;
}

async function exportCsv(request: APIRequestContext, path: string) {
  const response = await send(request, "GET", `${path}?type=purchase&format=csv&locale=en`, ownerCookie);
  const text = await response.text();
  expect(response.status(), `${path}: ${text.slice(0, 300)}`).toBe(200);
  expect(response.headers()["content-type"]).toContain("text/csv");
  return text;
}

test.describe.configure({ mode: "serial" });

test.beforeAll(async ({ playwright, request }) => {
  // Own request context: the workspace-setup cookie must not land in a shared cookie jar.
  const context = await playwright.request.newContext();
  try {
    const setup = await context.post("/api/workspace-setup", {
      data: { companyName: `M09 T3 limits ${TAG}`, name: "Limits Owner", email: `m09-t3-owner-${TAG}@limits.test`, password: "Limits1234!", confirmPassword: "Limits1234!", bootstrapCode: "test-bootstrap-code" },
      failOnStatusCode: false,
    });
    expect(setup.status(), await setup.text()).toBe(200);
    const token = /(?:^|[;,\s])token=([^;]+)/.exec(setup.headers()["set-cookie"] ?? "")?.[1];
    expect(token, "workspace-setup set no session cookie").toBeTruthy();
    ownerCookie = { cookie: `token=${token}` };
  } finally {
    await context.dispose();
  }
  const usage = await send(request, "GET", "/api/settings/usage", ownerCookie);
  expect(usage.status(), await usage.text()).toBe(200);
  companyId = (await usage.json()).item.companyId;
});

test.afterAll(async ({ request }) => {
  if (!companyId) return;
  await send(request, "PATCH", `/api/admin/subscriptions/${companyId}`, superAdmin(), { status: "suspended", statusReason: "m09 t3 spec cleanup" });
});

test("user limit: invitations up to maxUsers, then 409 {limit, used}; extraUsers raises it; accept re-checks the limit", async ({ playwright, request }) => {
  // A fresh workspace is legacy (no licence): no user limit.
  expect((await patchLicence(request, { planKey: "starter" })).entitlements.limits.maxUsers).toBe(3);
  expect(await seatsUsed(request)).toBe(1);

  const first = await invite(request, "first");
  expect(first.status(), await first.text()).toBe(200);
  const firstToken = new URL((await first.json()).data.invitationUrl).searchParams.get("invitationToken");
  expect(firstToken).toBeTruthy();
  const second = await invite(request, "second");
  expect(second.status(), await second.text()).toBe(200);
  expect(await seatsUsed(request)).toBe(3);

  const refused = await invite(request, "third");
  expect(refused.status()).toBe(409);
  expect(await refused.json()).toEqual({ success: false, message: LIMIT_MESSAGE, limit: 3, used: 3 });
  expect(await seatsUsed(request)).toBe(3);
  // Re-inviting an already counted (pending) member does not need a new seat.
  const again = await invite(request, "second");
  expect(again.status(), await again.text()).toBe(200);

  // Extra users raise the limit.
  expect((await patchLicence(request, { extraUsers: 1 })).entitlements.limits.maxUsers).toBe(4);
  const third = await invite(request, "third");
  expect(third.status(), await third.text()).toBe(200);
  expect(await seatsUsed(request)).toBe(4);

  // The limit is lowered while invitations are pending: accepting one → 409, nothing accepted.
  expect((await patchLicence(request, { extraUsers: 0 })).entitlements.limits.maxUsers).toBe(3);
  const blocked = await accept(playwright, firstToken!);
  expect(blocked.status).toBe(409);
  expect(blocked.body).toEqual({ success: false, message: LIMIT_MESSAGE, limit: 3, used: 3 });
  const lookup = await send(request, "GET", `/api/invitations/lookup?token=${encodeURIComponent(firstToken!)}`, {});
  expect(lookup.status(), await lookup.text()).toBe(200);

  // Raised again → the same token is accepted.
  await patchLicence(request, { extraUsers: 1 });
  const accepted = await accept(playwright, firstToken!);
  expect(accepted.status, JSON.stringify(accepted.body)).toBe(200);
  expect(await seatsUsed(request)).toBe(4);
});

test("storage limit: the upload limit is min(Company quota, plan storage); extra storage raises both", async ({ request }) => {
  // starter = 5 GB; the workspace's M06 quota is the default 10 GB → the plan limit wins.
  const starter = await patchLicence(request, { planKey: "starter", extraStorageGb: 0 });
  expect(starter.entitlements.limits.storageGb).toBe(5);
  const quotas = await (await send(request, "GET", `/api/admin/companies/${companyId}/quotas`, superAdmin())).json();
  expect(quotas.item.quotas.storageGb).toBe(10);
  expect(await storageLimitBytes(request)).toBe(5 * GB);

  // The Super Admin lowers the M06 quota below the plan → the quota wins.
  const lowered = await send(request, "PATCH", `/api/admin/companies/${companyId}/quotas`, superAdmin(), { quotas: { storageGb: 2 } });
  expect(lowered.status(), await lowered.text()).toBe(200);
  expect(await storageLimitBytes(request)).toBe(2 * GB);

  // Extra storage: plan 5 + 20 = 25 GB; M09-D11 raises the M06 quota to the new limit, so 25 GB is really usable.
  expect((await patchLicence(request, { extraStorageGb: 20 })).entitlements.limits.storageGb).toBe(25);
  const raised = await (await send(request, "GET", `/api/admin/companies/${companyId}/quotas`, superAdmin())).json();
  expect(raised.item.quotas.storageGb).toBe(25);
  expect(await storageLimitBytes(request)).toBe(25 * GB);
});

test("hidden ≠ disabled: a hidden module answers; a disabled one → 403 while /api/exports still returns its history", async ({ request }) => {
  await patchLicence(request, { planKey: "business" });
  const categories = await send(request, "GET", "/api/expenses/categories", ownerCookie);
  expect(categories.status(), await categories.text()).toBe(200);
  const categoryId = String((await categories.json()).categories[0]._id);
  const supplierRef = `M09-T3-${TAG}`;
  const created = await send(request, "POST", "/api/expenses", ownerCookie, { amountExclVatCents: 123.45, vatRate: 17, categoryId, supplierRef, expenseDate: "2026-01-15" });
  expect(created.status(), await created.text()).toBe(201);
  const expenseId = String((await created.json()).expense._id);

  // Hidden (company choice): menus only — the API and the exports keep answering.
  const hidden = await send(request, "PATCH", "/api/settings/modules", ownerCookie, { hiddenModuleKeys: ["expenses"] });
  expect(hidden.status(), await hidden.text()).toBe(200);
  expect((await send(request, "GET", "/api/expenses", ownerCookie)).status()).toBe(200);
  expect(await exportCsv(request, "/api/exports/accounting-rows")).toContain(supplierRef);
  expect((await send(request, "PATCH", "/api/settings/modules", ownerCookie, { hiddenModuleKeys: [] })).status()).toBe(200);

  // Disabled (not entitled): 403 "Feature disabled" on every expenses API, read or write.
  await patchLicence(request, { setOverrides: [{ moduleKey: "expenses", enabled: false, reason: "M09 T3: option not paid" }] });
  await expectStatus(await send(request, "GET", "/api/expenses", ownerCookie), 403, "Feature disabled");
  await expectStatus(await send(request, "GET", `/api/expenses/${expenseId}`, ownerCookie), 403, "Feature disabled");
  await expectStatus(await send(request, "GET", "/api/expenses/categories", ownerCookie), 403, "Feature disabled");
  await expectStatus(await send(request, "POST", "/api/expenses", ownerCookie, { amountExclVatCents: 1, categoryId, supplierRef: `${supplierRef}-new` }), 403, "Feature disabled");
  await expectStatus(await send(request, "PATCH", `/api/expenses/${expenseId}`, ownerCookie, { notes: "blocked" }), 403, "Feature disabled");
  const me = await (await send(request, "GET", "/api/me", ownerCookie)).json();
  expect(me.user.featureFlags.expenses).toBe(false);

  // …while the read-only exports still return the historical expense (the data is never deleted).
  const rows = await exportCsv(request, "/api/exports/accounting-rows");
  expect(rows).toContain(supplierRef);
  expect(rows).toContain("123.45");
  const vat = await exportCsv(request, "/api/exports/vat-summary");
  expect(vat.length).toBeGreaterThan(0);

  // Override removed → the same expense reads again, unchanged.
  await patchLicence(request, { removeOverrides: ["expenses"] });
  const back = await send(request, "GET", `/api/expenses/${expenseId}`, ownerCookie);
  expect(back.status(), await back.text()).toBe(200);
  expect(JSON.stringify(await back.json())).toContain(supplierRef);
  expect(await seatsUsed(request)).toBeGreaterThan(0);
});
