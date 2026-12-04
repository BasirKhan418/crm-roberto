/**
 * M09/B4 (T3): Super Admin commercial APIs — /api/admin/{modules,modules/[key],plans,plans/[key],subscriptions,
 * subscriptions/[companyId],subscriptions/[companyId]/preview}.
 *
 * Isolation (single shared test server): EVERY licence mutation runs on a company this spec creates itself (workspace
 * setup with the test bootstrap code, like tests/api/m06/t3-quotas-402.spec.ts); its owner's cookie checks the effects.
 * Alpha / Beta / Gamma / Delta licences are never touched. Modules and plans are created with a random suffix; the
 * only seeded catalogue rows touched are refused edits (core module) that write nothing. At the end the spec's own
 * plans and modules are retired (isActive false, private) and its company is suspended through its licence.
 *
 * - CRM cookies (Alpha administrator, the spec company's own owner) and no cookie → 403 on every route / method;
 * - validation 400s (keys, cents, trial / grace days, limits, company_specific, strict bodies, query keys, params);
 * - plan CRUD, price history, DELETE unused → inactive, DELETE in use → 409 with the count;
 * - module create, price change → priceHistory, core cannot be deactivated (409), dependsOn cycle (409);
 * - licence: assign a plan (storage quota raised, M09-D11), state machine valid moves + invalid → 409, preview returns
 *   the diff and saves nothing, overview row + CSV;
 * - suspend → the company is suspended and its users are blocked (/api/clients refused); reactivate → 200;
 * - override construction off → construction APIs 403 "Feature disabled" while the data stays (projects still read);
 *   override businessCenter off → /api/projects 403; overrides removed → the same project reads again.
 * Serial; api project only.
 */
import { randomBytes, randomUUID } from "crypto";

import { expect, test } from "@playwright/test";

import { alpha, as, expectStatus, expectValidationError, send, superAdmin, UNKNOWN_ID } from "../helpers";

const SUFFIX = randomBytes(4).toString("hex");
const PLAN_A = `plan_a_${SUFFIX}`;
const PLAN_B = `plan_b_${SUFFIX}`;
const MODULE_A = `fleet_${SUFFIX}`;
const MODULE_B = `fleetgps_${SUFFIX}`;
const I18N = (key: string) => `__i18n__:${key}`;

let ownerCookie: Record<string, string> = {};
let companyId = "";
let companyName = "";
let projectId = "";

const subscriptionUrl = () => `/api/admin/subscriptions/${companyId}`;

async function patchLicence(request: Parameters<typeof send>[0], body: unknown, status = 200) {
  const response = await send(request, "PATCH", subscriptionUrl(), superAdmin(), body);
  const text = await response.text();
  expect(response.status(), text).toBe(status);
  return JSON.parse(text) as { success: boolean; message?: string; item?: any }; // eslint-disable-line @typescript-eslint/no-explicit-any
}

test.describe.configure({ mode: "serial" });

test.beforeAll(async ({ playwright, request }) => {
  // Own request context: the workspace-setup cookie must not land in a shared cookie jar.
  const context = await playwright.request.newContext();
  try {
    companyName = `M09 Licence ${randomUUID().slice(0, 8)}`;
    const setup = await context.post("/api/workspace-setup", {
      data: { companyName, name: "Licence Owner", email: `m09-licence-${randomUUID()}@licence.test`, password: "Licence1234!", confirmPassword: "Licence1234!", bootstrapCode: "test-bootstrap-code" },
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
  // Retire what this spec created; the company leaves every shared list of active licences.
  if (companyId) {
    await send(request, "PATCH", subscriptionUrl(), superAdmin(), { planKey: "business" });
    await send(request, "PATCH", subscriptionUrl(), superAdmin(), { status: "suspended", statusReason: "m09 spec cleanup" });
  }
  for (const key of [PLAN_A, PLAN_B]) await send(request, "DELETE", `/api/admin/plans/${key}`, superAdmin());
  for (const key of [MODULE_B, MODULE_A]) await send(request, "PATCH", `/api/admin/modules/${key}`, superAdmin(), { isActive: false, visibility: "private" });
});

test("CRM cookies and no cookie → 403 on every commercial route and method", async ({ request }) => {
  const routes: Array<[method: "GET" | "POST" | "PATCH" | "DELETE", url: string]> = [
    ["GET", "/api/admin/modules"],
    ["POST", "/api/admin/modules"],
    ["GET", "/api/admin/modules/construction"],
    ["PATCH", "/api/admin/modules/construction"],
    ["GET", "/api/admin/plans"],
    ["POST", "/api/admin/plans"],
    ["GET", "/api/admin/plans/starter"],
    ["PATCH", "/api/admin/plans/starter"],
    ["DELETE", "/api/admin/plans/starter"],
    ["GET", "/api/admin/subscriptions"],
    ["GET", `/api/admin/subscriptions/${companyId}`],
    ["PATCH", `/api/admin/subscriptions/${companyId}`],
    ["POST", `/api/admin/subscriptions/${companyId}/preview`],
  ];
  for (const [method, url] of routes) {
    for (const headers of [as(alpha, "administrator"), ownerCookie, {}]) {
      const response = await send(request, method, url, headers, { planKey: "business", status: "active", isActive: false });
      expect(response.status(), `${method} ${url}`).toBe(403);
    }
  }
  // Nothing moved: the spec company still has no licence, the seeded catalogue rows are unchanged.
  const detail = await send(request, "GET", subscriptionUrl(), superAdmin());
  expect((await detail.json()).item.subscription).toBeNull();
  const starter = await (await send(request, "GET", "/api/admin/plans/starter", superAdmin())).json();
  expect(starter.item.isActive).toBe(true);
});

test("validation: 400 on keys, cents, days, limits, company_specific, strict bodies, query keys and params; 404 unknown", async ({ request }) => {
  const admin = superAdmin();
  const name = { en: "X", fr: "X" };
  await expectValidationError(await send(request, "POST", "/api/admin/plans", admin, { key: "Bad-Key", name }), "key");
  await expectValidationError(await send(request, "POST", "/api/admin/plans", admin, { key: PLAN_A, name, prices: { monthlyCents: 19.99 } }), "prices.monthlyCents");
  await expectValidationError(await send(request, "POST", "/api/admin/plans", admin, { key: PLAN_A, name, prices: { monthlyCents: 10_000_001 } }), "prices.monthlyCents");
  await expectValidationError(await send(request, "POST", "/api/admin/plans", admin, { key: PLAN_A, name, trialDays: 366 }), "trialDays");
  await expectValidationError(await send(request, "POST", "/api/admin/plans", admin, { key: PLAN_A, name, limits: { maxUsers: 0 } }), "limits.maxUsers");
  await expectValidationError(await send(request, "POST", "/api/admin/plans", admin, { key: PLAN_A, name, limits: { storageGb: 10_001 } }), "limits.storageGb");
  await expectValidationError(await send(request, "POST", "/api/admin/plans", admin, { key: PLAN_A, name, visibility: "company_specific" }), "allowedCompanyIds");
  await expectValidationError(await send(request, "POST", "/api/admin/plans", admin, { key: PLAN_A, name, priceHistory: [] }), "general");
  await expectValidationError(await send(request, "PATCH", "/api/admin/modules/construction", admin, { key: "construction2" }), "general");
  await expectValidationError(await send(request, "PATCH", "/api/admin/modules/construction", admin, {}), "general");
  await expectValidationError(await send(request, "PATCH", "/api/admin/modules/Bad-Key", admin, { trialDays: 1 }), "key");
  await expectValidationError(await send(request, "PATCH", subscriptionUrl(), admin, { graceDays: 91 }), "graceDays");
  await expectValidationError(await send(request, "PATCH", subscriptionUrl(), admin, { setOverrides: [{ moduleKey: "construction", enabled: false }] }), "setOverrides.0.reason");
  await expectValidationError(await send(request, "PATCH", subscriptionUrl(), admin, { companyId: alpha.id }), "general");
  await expectValidationError(await send(request, "POST", `${subscriptionUrl()}/preview`, admin, { status: "legacy" }), "status");
  await expectValidationError(await send(request, "PATCH", "/api/admin/subscriptions/not-an-id", admin, { planKey: "starter" }), "companyId");
  await expectValidationError(await send(request, "GET", "/api/admin/subscriptions?companyId=1", admin), "general");
  await expectValidationError(await send(request, "GET", "/api/admin/subscriptions?limit=500", admin), "limit");
  await expectStatus(await send(request, "PATCH", `/api/admin/subscriptions/${UNKNOWN_ID}`, admin, { planKey: "starter" }), 404, I18N("adminCommercial.errors.companyNotFound"));
  await expectStatus(await send(request, "GET", `/api/admin/plans/nothing_${SUFFIX}`, admin), 404, I18N("adminCommercial.errors.planNotFound"));
  await expectStatus(await send(request, "GET", `/api/admin/modules/nothing_${SUFFIX}`, admin), 404, I18N("adminCommercial.errors.moduleNotFound"));
  // Nothing was created by any refused call.
  await expectStatus(await send(request, "GET", `/api/admin/plans/${PLAN_A}`, admin), 404);
});

test("plans: create, read, price history, delete unused → inactive; in use → 409 with the count", async ({ request }) => {
  const admin = superAdmin();
  const created = await send(request, "POST", "/api/admin/plans", admin, {
    key: PLAN_A,
    name: { en: "Pro test", fr: "Pro test" },
    includedModuleKeys: ["expenses", "tickets", "businessCenter", "construction"],
    limits: { maxUsers: 5, storageGb: 50 },
    prices: { monthlyCents: 4900, yearlyCents: 49_000 },
    trialDays: 30,
  });
  expect(created.status(), await created.text()).toBe(201);
  expect((await created.json()).item).toMatchObject({ key: PLAN_A, isActive: true, companiesUsing: 0, prices: { monthlyCents: 4900, yearlyCents: 49_000, currency: "EUR" } });
  await expectStatus(await send(request, "POST", "/api/admin/plans", admin, { key: PLAN_A, name: { en: "Dup", fr: "Dup" } }), 409, I18N("adminCommercial.errors.planExists"));
  await expectStatus(await send(request, "POST", "/api/admin/plans", admin, { key: PLAN_B, name: { en: "B", fr: "B" }, includedModuleKeys: ["invoices"] }), 409, I18N("adminCommercial.errors.coreModuleNotSellable"));

  const patched = await send(request, "PATCH", `/api/admin/plans/${PLAN_A}`, admin, { prices: { monthlyCents: 5900 }, highlight: true });
  expect(patched.status(), await patched.text()).toBe(200);
  const plan = (await patched.json()).item;
  expect(plan).toMatchObject({ highlight: true, prices: { monthlyCents: 5900, yearlyCents: 49_000 } });
  expect(plan.priceHistory.map((entry: { monthlyCents: number }) => entry.monthlyCents)).toEqual([4900, 5900]);
  const list = await (await send(request, "GET", "/api/admin/plans", admin)).json();
  expect(list.items.map((item: { key: string }) => item.key)).toEqual(expect.arrayContaining(["starter", "pro", "business", PLAN_A]));

  const planB = await send(request, "POST", "/api/admin/plans", admin, { key: PLAN_B, name: { en: "Temp", fr: "Temp" }, includedModuleKeys: ["expenses"] });
  expect(planB.status()).toBe(201);
  const removed = await send(request, "DELETE", `/api/admin/plans/${PLAN_B}`, admin);
  expect(removed.status(), await removed.text()).toBe(200);
  expect((await removed.json()).item.isActive).toBe(false);
  // An inactive plan cannot be assigned.
  await expectStatus(await send(request, "PATCH", subscriptionUrl(), admin, { planKey: PLAN_B }), 409, I18N("adminCommercial.errors.planInactive"));

  // In use: the spec company on PLAN_A → DELETE 409 with the count; still active.
  await patchLicence(request, { planKey: PLAN_A });
  const inUse = await send(request, "DELETE", `/api/admin/plans/${PLAN_A}`, admin);
  expect(inUse.status()).toBe(409);
  expect(await inUse.json()).toEqual({ success: false, message: I18N("adminCommercial.errors.planInUse"), count: 1 });
  expect((await (await send(request, "GET", `/api/admin/plans/${PLAN_A}`, admin)).json()).item).toMatchObject({ isActive: true, companiesUsing: 1 });
});

test("modules: create, price change → priceHistory, core cannot be deactivated, dependsOn cycle → 409", async ({ request }) => {
  const admin = superAdmin();
  const created = await send(request, "POST", "/api/admin/modules", admin, { key: MODULE_A, name: { en: "Fleet", fr: "Flotte" }, category: "addon", visibility: "private" });
  expect(created.status(), await created.text()).toBe(201);
  expect((await created.json()).item).toMatchObject({ key: MODULE_A, category: "addon", persisted: true, priceHistory: [] });
  await expectStatus(await send(request, "POST", "/api/admin/modules", admin, { key: "expenses", name: { en: "E", fr: "D" }, category: "addon" }), 409, I18N("adminCommercial.errors.moduleExists"));

  for (const monthlyCents of [990, 1290]) {
    const response = await send(request, "PATCH", `/api/admin/modules/${MODULE_A}`, admin, { prices: { monthlyCents } });
    expect(response.status(), await response.text()).toBe(200);
  }
  const fleet = (await (await send(request, "GET", `/api/admin/modules/${MODULE_A}`, admin)).json()).item;
  expect(fleet.prices).toMatchObject({ monthlyCents: 1290, currency: "EUR" });
  expect(fleet.priceHistory.map((entry: { monthlyCents: number }) => entry.monthlyCents)).toEqual([990, 1290]);
  expect(fleet.priceHistory[1].changedBy).toBeTruthy();

  await expectStatus(await send(request, "PATCH", "/api/admin/modules/clients", admin, { isActive: false }), 409, I18N("adminCommercial.errors.coreModuleLocked"));
  await expectStatus(await send(request, "PATCH", "/api/admin/modules/quotes", admin, { category: "premium" }), 409, I18N("adminCommercial.errors.coreModuleLocked"));
  const clients = (await (await send(request, "GET", "/api/admin/modules/clients", admin)).json()).item;
  expect(clients).toMatchObject({ category: "core", isActive: true });

  const dependent = await send(request, "POST", "/api/admin/modules", admin, { key: MODULE_B, name: { en: "GPS", fr: "GPS" }, category: "premium", dependsOn: [MODULE_A], visibility: "private" });
  expect(dependent.status(), await dependent.text()).toBe(201);
  const cycle = await send(request, "PATCH", `/api/admin/modules/${MODULE_A}`, admin, { dependsOn: [MODULE_B] });
  expect(cycle.status()).toBe(409);
  expect(await cycle.json()).toMatchObject({ message: I18N("adminCommercial.errors.dependencyCycle"), cycle: expect.arrayContaining([MODULE_A, MODULE_B]) });
  await expectStatus(await send(request, "PATCH", `/api/admin/modules/${MODULE_A}`, admin, { dependsOn: [`ghost_${SUFFIX}`] }), 400, I18N("adminCommercial.errors.unknownDependency"));
  expect((await (await send(request, "GET", `/api/admin/modules/${MODULE_A}`, admin)).json()).item.dependsOn).toEqual([]);
  const list = await (await send(request, "GET", "/api/admin/modules", admin)).json();
  expect(list.items.filter((item: { category: string }) => item.category === "core")).toHaveLength(8);
});

test("licence: assign plan (storage quota raised), state machine valid / invalid, preview saves nothing", async ({ request }) => {
  const assigned = await patchLicence(request, { planKey: "business", billingCycle: "monthly" });
  expect(assigned.item.subscription).toMatchObject({ planKey: "business", billingCycle: "monthly", status: "active" });
  expect(assigned.item.entitlements).toMatchObject({ source: "subscription", limits: { maxUsers: 30, storageGb: 100 } });
  expect(assigned.item.entitlements.featureFlags.construction).toBe(true);
  expect(assigned.item.allowedTransitions).toEqual(["past_due", "cancelled", "suspended"]);
  const quotas = await (await send(request, "GET", `/api/admin/companies/${companyId}/quotas`, superAdmin())).json();
  expect(quotas.item.quotas.storageGb).toBe(100);

  expect((await patchLicence(request, { status: "past_due", statusReason: "invoice unpaid" })).item.subscription.status).toBe("past_due");
  for (const [to, from] of [["cancelled", "past_due"], ["trialing", "past_due"]] as const) {
    const refused = await send(request, "PATCH", subscriptionUrl(), superAdmin(), { status: to });
    expect(refused.status()).toBe(409);
    expect(await refused.json()).toEqual({ success: false, message: I18N("adminCommercial.errors.invalidTransition"), from, to, allowed: ["active", "grace", "suspended"] });
  }
  expect((await patchLicence(request, { status: "grace" })).item.subscription.status).toBe("grace");
  const back = await patchLicence(request, { status: "active" });
  expect(back.item.subscription.status).toBe("active");
  expect(back.item.subscription.history.map((entry: { action: string }) => entry.action)).toEqual(
    expect.arrayContaining(["created", "plan_changed", "status_changed"])
  );

  const before = (await (await send(request, "GET", subscriptionUrl(), superAdmin())).json()).item;
  const preview = await send(request, "POST", `${subscriptionUrl()}/preview`, superAdmin(), { planKey: "starter", extraUsers: 2 });
  expect(preview.status(), await preview.text()).toBe(200);
  const diff = (await preview.json()).item;
  expect(diff.saved).toBe(false);
  expect(diff.diff.lost).toEqual(expect.arrayContaining(["construction", "businessCenter"]));
  expect(diff.diff.limits).toEqual({ maxUsers: { from: 30, to: 5 }, storageGb: { from: 100, to: 5 } });
  await expectStatus(await send(request, "POST", `${subscriptionUrl()}/preview`, superAdmin(), { status: "grace" }), 409, I18N("adminCommercial.errors.invalidTransition"));
  const after = (await (await send(request, "GET", subscriptionUrl(), superAdmin())).json()).item;
  expect(after.subscription).toEqual(before.subscription);
  expect(after.entitlements).toEqual(before.entitlements);
});

test("overview: the spec company's row and the CSV export", async ({ request }) => {
  const search = encodeURIComponent(companyName);
  const response = await send(request, "GET", `/api/admin/subscriptions?search=${search}&status=active&planKey=business`, superAdmin());
  expect(response.status(), await response.text()).toBe(200);
  const body = await response.json();
  expect(body.pagination).toMatchObject({ total: 1 });
  expect(body.items[0]).toMatchObject({ companyId, source: "subscription", planKey: "business", status: "active", billingCycle: "monthly", users: { used: 1, limit: 30 }, storage: { limitGb: 100 } });
  expect((await (await send(request, "GET", `/api/admin/subscriptions?search=${search}&status=legacy`, superAdmin())).json()).items).toEqual([]);
  const csv = await send(request, "GET", `/api/admin/subscriptions?search=${search}&format=csv&locale=en`, superAdmin());
  expect(csv.status()).toBe(200);
  expect(csv.headers()["content-type"]).toContain("text/csv");
  const text = await csv.text();
  expect(text.split("\n")[0]).toContain("Licence status");
  expect(text).toContain(companyName);
});

test("suspend → company suspended, its users blocked; reactivate → 200 again", async ({ request }) => {
  expect((await send(request, "GET", "/api/clients", ownerCookie)).status()).toBe(200);
  const suspended = await patchLicence(request, { status: "suspended", statusReason: "M09 spec: licence ended" });
  expect(suspended.item.company.status).toBe("suspended");
  expect(suspended.item.entitlements.suspended).toBe(true);
  // updateCompanyStatus suspends the company AND its members' accounts: the session is refused before any data.
  const blocked = await send(request, "GET", "/api/clients", ownerCookie);
  // (checkMe refuses a suspended account with 401 auth.accountSuspended before the authorizer's 403 "Company suspended".)
  await expectStatus(blocked, 401, I18N("auth.accountSuspended"));
  const company = await (await send(request, "GET", `/api/admin/companies/${companyId}`, superAdmin())).json();
  expect(company.data.company.status).toBe("suspended");

  const reactivated = await patchLicence(request, { status: "active" });
  expect(reactivated.item.company.status).toBe("active");
  const clients = await send(request, "GET", "/api/clients", ownerCookie);
  expect(clients.status(), await clients.text()).toBe(200);
});

test("override construction off → construction APIs 403 while the data stays; businessCenter off → /api/projects 403", async ({ request }) => {
  const client = await send(request, "POST", "/api/clients", ownerCookie, { clientType: "company", companyName: "Licence Client", responsibleEmail: `client-${randomUUID()}@licence.test` });
  expect(client.status(), await client.text()).toBeLessThan(300);
  const clientJson = await client.json();
  const clientId = String((clientJson.data ?? clientJson.item ?? clientJson)._id);
  const project = await send(request, "POST", "/api/projects", ownerCookie, { name: "Licence site", clientId });
  expect(project.status(), await project.text()).toBe(201);
  projectId = (await project.json()).item._id;
  expect((await send(request, "GET", "/api/tenders", ownerCookie)).status()).toBe(200);

  await patchLicence(request, { setOverrides: [{ moduleKey: "construction", enabled: false, reason: "M09 spec: option not paid" }] });
  await expectStatus(await send(request, "GET", "/api/tenders", ownerCookie), 403, "Feature disabled");
  await expectStatus(await send(request, "GET", "/api/construction/dashboard", ownerCookie), 403, "Feature disabled");
  // Data preserved: the project (Business Center) still reads.
  await expectStatus(await send(request, "GET", `/api/projects/${projectId}`, ownerCookie), 200);

  await patchLicence(request, { setOverrides: [{ moduleKey: "businessCenter", enabled: false, reason: "M09 spec: downgrade" }] });
  await expectStatus(await send(request, "GET", "/api/projects", ownerCookie), 403, "Feature disabled");
  await expectStatus(await send(request, "GET", `/api/projects/${projectId}`, ownerCookie), 403, "Feature disabled");

  const restored = await patchLicence(request, { removeOverrides: ["construction", "businessCenter"] });
  expect(restored.item.entitlements.featureFlags).toMatchObject({ construction: true, businessCenter: true });
  const again = await send(request, "GET", `/api/projects/${projectId}`, ownerCookie);
  expect(again.status(), await again.text()).toBe(200);
  expect((await again.json()).item.name).toBe("Licence site");
  expect((await send(request, "GET", "/api/tenders", ownerCookie)).status()).toBe(200);
});
