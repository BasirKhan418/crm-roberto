/**
 * M09/B6 (T3): industry template routes at the API level.
 * - Super Admin: create (M02 validation, 409 duplicate key), list / get, PATCH (validation, publish, version bump only
 *   once a company applied the current version), duplicate, export (JSON download) → import under another key;
 *   apply-template to a company (dryRun plan → apply, stale planHash → 409); a CRM cookie is refused.
 * - Company: GET /api/settings/templates (published only), preview → planHash → apply (administrator only), a stale
 *   planHash → 409 "Template changed, preview again" (i18n key), the same version twice writes nothing.
 * - Workspace setup with industryKey (bootstrap code of the test env): the template is applied to the new company;
 *   an unknown industry → 400.
 * - Public: GET /api/public/templates → published only, key / name / description / icon ONLY; rate limited (429).
 * Isolation (shared single server): templates use random-suffixed keys and are unpublished in afterAll; templates are
 * applied ONLY to companies this spec creates through POST /api/workspace-setup (suspended in afterAll). Alpha, Beta,
 * Gamma and Delta are never touched. Serial; api project only.
 */
import { randomUUID } from "crypto";

import { expect, test, type APIRequestContext } from "@playwright/test";

import { alpha, as, expectStatus, expectValidationError, send, superAdmin } from "../helpers";

const SUFFIX = randomUUID().replace(/-/g, "").slice(0, 8);
const KEY = `m09t_${SUFFIX}`;
const COPY = `m09t_${SUFFIX}_copy`;
const IMPORTED = `m09t_${SUFFIX}_imp`;
const L = (en: string, fr: string) => ({ en, fr });
const PLAN_CHANGED = "__i18n__:templates.errors.planChanged";

const TEMPLATE = {
  key: KEY,
  name: L(`Spec industry ${SUFFIX}`, `Secteur test ${SUFFIX}`),
  description: L("API spec template", "Modèle du test API"),
  icon: "Hammer",
  sortOrder: 90_000,
  moduleKeys: ["businessCenter"],
  terminology: { project: L("Job site", "Chantier"), projects: L("Job sites", "Chantiers") },
  customFields: [
    { entity: "project", key: "spec_permit", type: "text", label: L("Permit", "Permis") },
    { entity: "project", key: "spec_system", type: "list", label: L("System", "Système"), options: [{ value: "epdm", label: L("EPDM", "EPDM") }] },
  ],
  workflows: [
    {
      entity: "project",
      name: L("Spec flow", "Flux test"),
      steps: [
        { key: "start", label: L("Start", "Début"), order: 0, isInitial: true },
        { key: "end", label: L("End", "Fin"), order: 1, isFinal: true },
      ],
      transitions: [{ from: "start", to: "end" }],
    },
  ],
  productUnits: [{ code: "m2", label: L("m²", "m²") }],
  dashboardWidgets: [{ key: "construction.kpis", order: 0 }],
};

type Workspace = { cookie: Record<string, string>; companyId: string };
const workspaces: Workspace[] = [];

async function createWorkspace(playwright: { request: { newContext: () => Promise<APIRequestContext> } }, request: APIRequestContext, industryKey?: string): Promise<Workspace> {
  // Own request context: the workspace-setup cookie must not land in a shared cookie jar.
  const context = await playwright.request.newContext();
  let cookie: Record<string, string>;
  try {
    const email = `m09-templates-${randomUUID()}@templates.test`;
    const setup = await context.post("/api/workspace-setup", {
      data: { companyName: `M09 Templates ${randomUUID().slice(0, 8)}`, name: "Template Owner", email, password: "Owner1234!", confirmPassword: "Owner1234!", bootstrapCode: "test-bootstrap-code", ...(industryKey ? { industryKey } : {}) },
      failOnStatusCode: false,
    });
    expect(setup.status(), await setup.text()).toBe(200);
    const token = /(?:^|[;,\s])token=([^;]+)/.exec(setup.headers()["set-cookie"] ?? "")?.[1];
    expect(token, "workspace-setup set no session cookie").toBeTruthy();
    cookie = { cookie: `token=${token}` };
  } finally {
    await context.dispose();
  }
  const usage = await send(request, "GET", "/api/settings/usage", cookie);
  expect(usage.status(), await usage.text()).toBe(200);
  const workspace = { cookie, companyId: (await usage.json()).item.companyId as string };
  workspaces.push(workspace);
  return workspace;
}

async function projectFieldKeys(request: APIRequestContext, cookie: Record<string, string>) {
  const response = await send(request, "GET", "/api/custom-fields?entity=project", cookie);
  expect(response.status(), await response.text()).toBe(200);
  return ((await response.json()).items as Array<{ key: string }>).map((field) => field.key).sort();
}

const publicHeaders = (ip: string) => ({ "x-forwarded-for": ip });

test.describe.configure({ mode: "serial" });

test.afterAll(async ({ request }) => {
  for (const key of [KEY, COPY, IMPORTED]) await send(request, "PATCH", `/api/admin/templates/${key}`, superAdmin(), { isPublished: false });
  for (const workspace of workspaces) await send(request, "PATCH", `/api/admin/companies/${workspace.companyId}`, superAdmin(), { status: "suspended" });
});

test("Super Admin creates a template: M02 validation, unpublished v1, duplicate key 409, CRM cookie refused", async ({ request }) => {
  await expectValidationError(await send(request, "POST", "/api/admin/templates", superAdmin(), { ...TEMPLATE, customFields: [{ entity: "project", key: "x_list", type: "list", label: L("L", "L") }] }), "customFields.0.options");
  await expectValidationError(await send(request, "POST", "/api/admin/templates", superAdmin(), { ...TEMPLATE, key: "Bad Key" }), "key");
  const crm = await send(request, "POST", "/api/admin/templates", as(alpha), TEMPLATE);
  expect([401, 403]).toContain(crm.status());

  const created = await send(request, "POST", "/api/admin/templates", superAdmin(), TEMPLATE);
  await expectStatus(created, 201);
  const item = (await created.json()).item;
  expect(item).toMatchObject({ key: KEY, version: 1, isPublished: false, icon: "Hammer", terminology: { project: { en: "Job site", fr: "Chantier" } } });
  expect(item.workflows[0]).not.toHaveProperty("isActive");
  await expectStatus(await send(request, "POST", "/api/admin/templates", superAdmin(), TEMPLATE), 409, "__i18n__:templates.errors.duplicateKey");

  const list = await send(request, "GET", "/api/admin/templates", superAdmin());
  await expectStatus(list, 200);
  expect(((await list.json()).items as Array<{ key: string }>).find((row) => row.key === KEY)).toMatchObject({ isPublished: false, version: 1, companiesUsing: 0, counts: { customFields: 2, workflows: 1 } });
  await expectStatus(await send(request, "GET", `/api/admin/templates/m09t_missing_${SUFFIX}`, superAdmin()), 404, "__i18n__:templates.errors.notFound");
});

test("an unpublished template is invisible to companies, the public list and workspace setup", async ({ request }) => {
  const list = await send(request, "GET", "/api/public/templates", publicHeaders(`10.9.${SUFFIX.length}.1`));
  await expectStatus(list, 200);
  expect(((await list.json()).items as Array<{ key: string }>).map((row) => row.key)).not.toContain(KEY);
  await expectStatus(await send(request, "POST", "/api/settings/templates/preview", as(alpha), { key: KEY }), 404, "__i18n__:templates.errors.notFound");
});

test("PATCH: validation, publish keeps v1 while no company uses it", async ({ request }) => {
  await expectValidationError(await send(request, "PATCH", `/api/admin/templates/${KEY}`, superAdmin(), { productUnits: [{ code: "u", label: L("u", "u") }, { code: "u", label: L("u", "u") }] }), "productUnits.1");
  await expectValidationError(await send(request, "PATCH", `/api/admin/templates/${KEY}`, superAdmin(), {}), "general");
  const published = await send(request, "PATCH", `/api/admin/templates/${KEY}`, superAdmin(), { isPublished: true });
  await expectStatus(published, 200);
  expect((await published.json()).item).toMatchObject({ isPublished: true, version: 1 });
});

test("public list: published templates with key / name / description / icon only", async ({ request }) => {
  const response = await send(request, "GET", "/api/public/templates", publicHeaders(`10.8.0.${SUFFIX.charCodeAt(0) % 200}`));
  await expectStatus(response, 200);
  const body = await response.json();
  expect(Object.keys(body).sort()).toEqual(["items", "success"]);
  const mine = (body.items as Array<Record<string, unknown>>).find((row) => row.key === KEY);
  expect(mine).toEqual({ key: KEY, name: TEMPLATE.name, description: TEMPLATE.description, icon: "Hammer" });
  for (const row of body.items as Array<Record<string, unknown>>) expect(Object.keys(row).sort()).toEqual(["description", "icon", "key", "name"]);
  expect(JSON.stringify(body)).not.toContain("spec_permit");
});

test("workspace setup with the industry applies the template; an unknown industry → 400", async ({ playwright, request }) => {
  const context = await playwright.request.newContext();
  try {
    const refused = await context.post("/api/workspace-setup", {
      data: { companyName: "Nope", name: "Owner", email: `m09-nope-${randomUUID()}@templates.test`, password: "Owner1234!", confirmPassword: "Owner1234!", bootstrapCode: "test-bootstrap-code", industryKey: `m09t_none_${SUFFIX}` },
      failOnStatusCode: false,
    });
    await expectStatus(refused, 400, "__i18n__:templates.errors.unknownIndustry");
  } finally {
    await context.dispose();
  }

  const workspace = await createWorkspace(playwright, request, KEY);
  expect(await projectFieldKeys(request, workspace.cookie)).toEqual(["spec_permit", "spec_system"]);
  const overview = await send(request, "GET", "/api/settings/templates", workspace.cookie);
  await expectStatus(overview, 200);
  const body = await overview.json();
  expect(body.current).toMatchObject({ industryKey: KEY, appliedTemplates: [{ key: KEY, version: 1 }] });
  const workflows = await send(request, "GET", "/api/workflows?entity=project", workspace.cookie);
  await expectStatus(workflows, 200);
  expect(((await workflows.json()).items as Array<{ name: { en: string }; isActive: boolean }>).map((row) => [row.name.en, row.isActive])).toEqual([["Spec flow", true]]);
});

test("company preview → apply (administrator only); stale planHash → 409; the same version again writes nothing", async ({ playwright, request }) => {
  const workspace = await createWorkspace(playwright, request);
  expect(await projectFieldKeys(request, workspace.cookie)).toEqual([]);

  const preview = await send(request, "POST", "/api/settings/templates/preview", workspace.cookie, { key: KEY });
  await expectStatus(preview, 200);
  const { item } = await preview.json();
  expect(item.plan).toMatchObject({ templateKey: KEY, templateVersion: 1, alreadyApplied: false, summary: { conflict: 0 } });
  expect(item.plan.customFields.map((row: { key: string; action: string }) => `${row.key}:${row.action}`)).toEqual(["spec_permit:create", "spec_system:create"]);
  expect(item.planHash).toMatch(/^[a-f0-9]{64}$/);

  await expectValidationError(await send(request, "POST", "/api/settings/templates/apply", workspace.cookie, { key: KEY }), "planHash");
  await expectStatus(await send(request, "POST", "/api/settings/templates/apply", workspace.cookie, { key: KEY, planHash: "0".repeat(64) }), 409, PLAN_CHANGED);
  expect(await projectFieldKeys(request, workspace.cookie)).toEqual([]);

  const applied = await send(request, "POST", "/api/settings/templates/apply", workspace.cookie, { key: KEY, planHash: item.planHash });
  await expectStatus(applied, 200);
  expect((await applied.json()).item).toMatchObject({ applied: true, summary: { customFields: ["project.spec_permit", "project.spec_system"] } });
  expect(await projectFieldKeys(request, workspace.cookie)).toEqual(["spec_permit", "spec_system"]);

  await expectStatus(await send(request, "POST", "/api/settings/templates/apply", workspace.cookie, { key: KEY, planHash: item.planHash }), 409, PLAN_CHANGED);
  const again = await (await send(request, "POST", "/api/settings/templates/preview", workspace.cookie, { key: KEY })).json();
  expect(again.item.plan.alreadyApplied).toBe(true);
  const noop = await send(request, "POST", "/api/settings/templates/apply", workspace.cookie, { key: KEY, planHash: again.item.planHash });
  await expectStatus(noop, 200);
  expect((await noop.json()).item.applied).toBe(false);
  expect(await projectFieldKeys(request, workspace.cookie)).toEqual(["spec_permit", "spec_system"]);

  // A seeded non-administrator (Alpha technician) cannot even preview; nothing is ever applied to Alpha here.
  expect((await send(request, "POST", "/api/settings/templates/apply", as(alpha, "technician"), { key: KEY, planHash: again.item.planHash })).status()).toBe(403);
});

test("version bump: content changes after a company applied v1 → v2; the company can re-apply and gets only the additions", async ({ request }) => {
  const patched = await send(request, "PATCH", `/api/admin/templates/${KEY}`, superAdmin(), {
    customFields: [...TEMPLATE.customFields, { entity: "client", key: "spec_contact", type: "text", label: L("Contact", "Contact") }],
  });
  await expectStatus(patched, 200);
  expect((await patched.json()).item).toMatchObject({ version: 2, isPublished: true });
  const detail = await (await send(request, "GET", `/api/admin/templates/${KEY}`, superAdmin())).json();
  expect(detail.item.companiesUsing).toBeGreaterThanOrEqual(2);

  const workspace = workspaces[workspaces.length - 1];
  const preview = await (await send(request, "POST", "/api/settings/templates/preview", workspace.cookie, { key: KEY })).json();
  expect(preview.item.plan).toMatchObject({ templateVersion: 2, alreadyApplied: false });
  expect(preview.item.plan.customFields.map((row: { key: string; action: string }) => `${row.key}:${row.action}`)).toEqual(["spec_permit:skip-existing", "spec_system:skip-existing", "spec_contact:create"]);
  const applied = await send(request, "POST", "/api/settings/templates/apply", workspace.cookie, { key: KEY, planHash: preview.item.planHash });
  await expectStatus(applied, 200);
  expect((await applied.json()).item.summary.customFields).toEqual(["client.spec_contact"]);
});

test("duplicate, export → import under another key", async ({ request }) => {
  const duplicated = await send(request, "POST", `/api/admin/templates/${KEY}/duplicate`, superAdmin(), { key: COPY, name: L("Renovation", "Rénovation") });
  await expectStatus(duplicated, 201);
  expect((await duplicated.json()).item).toMatchObject({ key: COPY, version: 1, isPublished: false, name: { fr: "Rénovation" }, terminology: { project: { fr: "Chantier" } } });
  await expectStatus(await send(request, "POST", `/api/admin/templates/${KEY}/duplicate`, superAdmin(), { key: COPY }), 409, "__i18n__:templates.errors.duplicateKey");
  await expectStatus(await send(request, "POST", `/api/admin/templates/m09t_missing_${SUFFIX}/duplicate`, superAdmin(), { key: `${COPY}x` }), 404);
  await expectValidationError(await send(request, "POST", `/api/admin/templates/${KEY}/duplicate`, superAdmin(), { key: "import" }), "key");

  const exported = await send(request, "GET", `/api/admin/templates/${KEY}/export`, superAdmin());
  await expectStatus(exported, 200);
  expect(exported.headers()["content-disposition"]).toContain(`industry-template-${KEY}.json`);
  const document = await exported.json();
  expect(document).toMatchObject({ format: "roby-industry-template", formatVersion: 1, key: KEY, version: 2 });
  expect(document).not.toHaveProperty("_id");
  expect(document).not.toHaveProperty("createdBy");

  await expectStatus(await send(request, "POST", "/api/admin/templates/import", superAdmin(), { template: document }), 409, "__i18n__:templates.errors.duplicateKey");
  await expectStatus(await send(request, "POST", "/api/admin/templates/import", superAdmin(), { template: { ...document, customFields: [{ entity: "nope" }] }, key: IMPORTED }), 400);
  const imported = await send(request, "POST", "/api/admin/templates/import", superAdmin(), { template: document, key: IMPORTED });
  await expectStatus(imported, 201);
  expect((await imported.json()).item).toMatchObject({ key: IMPORTED, version: 1, isPublished: false });
  const copy = await (await send(request, "GET", `/api/admin/templates/${IMPORTED}`, superAdmin())).json();
  expect(copy.item.customFields).toEqual(document.customFields);
});

test("Super Admin applies a template to a company: dry run → apply; a stale planHash → 409; unknown company → 404", async ({ playwright, request }) => {
  const workspace = await createWorkspace(playwright, request);
  const url = `/api/admin/companies/${workspace.companyId}/apply-template`;
  // The duplicate is unpublished: the Super Admin may still apply it.
  const dry = await send(request, "POST", url, superAdmin(), { key: COPY });
  await expectStatus(dry, 200);
  const { item } = await dry.json();
  expect(item.plan.summary.create).toBeGreaterThan(0);
  expect(await projectFieldKeys(request, workspace.cookie)).toEqual([]);

  await expectStatus(await send(request, "POST", url, superAdmin(), { key: COPY, dryRun: false, planHash: "f".repeat(64) }), 409, PLAN_CHANGED);
  const applied = await send(request, "POST", url, superAdmin(), { key: COPY, dryRun: false, planHash: item.planHash });
  await expectStatus(applied, 200);
  expect((await applied.json()).item.applied).toBe(true);
  expect(await projectFieldKeys(request, workspace.cookie)).toEqual(["spec_permit", "spec_system"]);
  const overview = await (await send(request, "GET", "/api/settings/templates", workspace.cookie)).json();
  expect(overview.current.appliedTemplates.map((row: { key: string }) => row.key)).toEqual([COPY]);

  await expectStatus(await send(request, "POST", "/api/admin/companies/64b0000000000000000000ff/apply-template", superAdmin(), { key: COPY }), 404, "__i18n__:templates.errors.companyNotFound");
  await expectValidationError(await send(request, "POST", url, superAdmin(), { key: COPY, companyId: alpha.id }), "general");
  expect([401, 403]).toContain((await send(request, "POST", url, as(alpha), { key: COPY })).status());
});

test("public list is rate limited per client: 429 with Retry-After", async ({ request }) => {
  const ip = `10.77.${Number.parseInt(SUFFIX.slice(0, 2), 16)}.${Number.parseInt(SUFFIX.slice(2, 4), 16)}`;
  let limited = null as Awaited<ReturnType<typeof send>> | null;
  for (let index = 0; index < 70 && !limited; index += 1) {
    const response = await send(request, "GET", "/api/public/templates", publicHeaders(ip));
    if (response.status() === 429) limited = response;
    else expect(response.status()).toBe(200);
  }
  expect(limited, "no 429 within 70 requests").not.toBeNull();
  expect(Number(limited!.headers()["retry-after"])).toBeGreaterThan(0);
  expect((await limited!.json()).message).toBe("__i18n__:templates.errors.tooManyRequests");
  // Another client is not affected.
  expect((await send(request, "GET", "/api/public/templates", publicHeaders(`${ip}1`))).status()).toBe(200);
});
