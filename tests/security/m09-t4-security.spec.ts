/**
 * M09/T4 (Wave 3): security of every M09 route (01-TESTING-STRATEGY §4.4), beyond the generic suites
 * (auth-baseline: admin routes × a standard_user cookie with dummy params; tenant-isolation: Gamma × empty bodies) and
 * the per-step specs (tests/api/m09/*).
 * - registration: the M09 routes on disk are exactly the declared ones, with the declared class (admin / company /
 *   public / cron) and methods; every admin handler opens with getAdminSession and never reads a CRM session; every
 *   company handler calls authorizeCompanyRoute({ moduleKey: "settings", action }) and takes the company only from
 *   the session (never from the body / query); the public route is rate limited and reads no session; the cron checks
 *   CRON_SECRET; every [param] of an M09 route is registered in id-params.ts and resolves for both seeded companies.
 * - CRM cookies on every /api/admin/* M09 route × method (Alpha administrator + manager, Beta administrator, an
 *   accountant-portal cookie, a CRM token placed in the admin-token cookie, no cookie) → 401/403, nothing changed.
 * - a company administrator cannot reach another company's licence (no company route takes a company id; a companyId
 *   in a body → 400; /api/admin/subscriptions/<other> → 403) nor apply a template to another company (admin route →
 *   403, the target company is unchanged; companyId in the company apply body → 400).
 * - /api/settings/modules (+ catalogue, request, /api/me) never shows a private module, nor a company_specific module
 *   to a company outside allowedCompanyIds; the allowed company discovers it.
 * - /api/public/templates: the same four published fields with or without any cookie, nothing else.
 * - suspended company: Gamma (suspended company) → 403 "Company suspended" on every M09 company route × method with a
 *   VALID body; a company suspended through its licence → its users get 401 auth.accountSuspended on the same routes.
 * - /api/cron/licences without the right CRON_SECRET (none, wrong bearer, wrong header, query string, CRM / admin
 *   cookies) → 401, the pass does not run.
 * Isolation: the only writes are on a company this spec creates (workspace setup with the test bootstrap code,
 * suspended at the end) and on two catalogue modules with a random suffix (retired at the end). Alpha / Beta / Gamma /
 * Delta licences, hidden modules, templates and terminology are only read. Serial.
 */
import { randomBytes, randomUUID } from "crypto";
import { readFileSync } from "fs";
import path from "path";

import { expect, test, type APIRequestContext } from "@playwright/test";

import { alpha, as, beta, expectStatus, expectValidationError, gamma, send, superAdmin, UNKNOWN_ID } from "../api/helpers";
import { accountantCookieFor, tokenFor } from "../setup/auth";
import { TEST_CRON_SECRET } from "../setup/test-env";
import { fillWithSeedIds, paramNames, unmappedParams } from "./id-params";
import { ROUTE_CLASSIFICATION } from "./route-classification";
import { ROUTES, type HttpMethod } from "./route-manifest";

type Declared =
  | { kind: "admin"; methods: HttpMethod[] }
  | { kind: "company"; handlers: Partial<Record<HttpMethod, "view" | "manage">> }
  | { kind: "public"; methods: HttpMethod[] }
  | { kind: "cron"; methods: HttpMethod[] };

const M09_ROUTES: Record<string, Declared> = {
  // B4 Super Admin commercial APIs + licence cron
  "/api/admin/modules": { kind: "admin", methods: ["GET", "POST"] },
  "/api/admin/modules/[key]": { kind: "admin", methods: ["GET", "PATCH"] },
  "/api/admin/plans": { kind: "admin", methods: ["GET", "POST"] },
  "/api/admin/plans/[key]": { kind: "admin", methods: ["GET", "PATCH", "DELETE"] },
  "/api/admin/subscriptions": { kind: "admin", methods: ["GET"] },
  "/api/admin/subscriptions/[companyId]": { kind: "admin", methods: ["GET", "PATCH"] },
  "/api/admin/subscriptions/[companyId]/preview": { kind: "admin", methods: ["POST"] },
  "/api/cron/licences": { kind: "cron", methods: ["GET", "POST"] },
  // B5 company module settings + module requests (M09-D13)
  "/api/settings/modules": { kind: "company", handlers: { GET: "view", PATCH: "manage" } },
  "/api/settings/modules/catalogue": { kind: "company", handlers: { GET: "view" } },
  "/api/settings/modules/request": { kind: "company", handlers: { POST: "manage" } },
  "/api/admin/module-requests": { kind: "admin", methods: ["GET"] },
  // B6 industry templates
  "/api/admin/templates": { kind: "admin", methods: ["GET", "POST"] },
  "/api/admin/templates/[key]": { kind: "admin", methods: ["GET", "PATCH"] },
  "/api/admin/templates/[key]/duplicate": { kind: "admin", methods: ["POST"] },
  "/api/admin/templates/[key]/export": { kind: "admin", methods: ["GET"] },
  "/api/admin/templates/import": { kind: "admin", methods: ["POST"] },
  "/api/admin/companies/[id]/apply-template": { kind: "admin", methods: ["POST"] },
  "/api/settings/templates": { kind: "company", handlers: { GET: "view" } },
  "/api/settings/templates/preview": { kind: "company", handlers: { POST: "view" } },
  "/api/settings/templates/apply": { kind: "company", handlers: { POST: "manage" } },
  "/api/public/templates": { kind: "public", methods: ["GET"] },
};

const IS_M09 = (url: string) =>
  /^\/api\/admin\/(modules|plans|subscriptions|templates|module-requests)(\/|$)/.test(url) ||
  url === "/api/admin/companies/[id]/apply-template" ||
  url === "/api/cron/licences" ||
  url === "/api/public/templates" ||
  /^\/api\/settings\/(modules|templates)(\/|$)/.test(url);

const m09Routes = ROUTES.filter((route) => IS_M09(route.url));
const SUFFIX = randomBytes(4).toString("hex");
const PRIVATE_MODULE = `m09t4priv_${SUFFIX}`;
const RESTRICTED_MODULE = `m09t4only_${SUFFIX}`;
const ABSENT = `m09t4absent_${SUFFIX}`;
const I18N = (key: string) => `__i18n__:${key}`;
const PLAN_HASH = "0".repeat(64);

/** Source of each exported handler (`export async function METHOD` or `export const METHOD = fn`). */
function handlerChunks(source: string): Map<HttpMethod, string> {
  const chunks = new Map<HttpMethod, string>();
  const marks = [...source.matchAll(/export\s+async\s+function\s+(GET|POST|PUT|PATCH|DELETE)\b/g)];
  marks.forEach((mark, index) => chunks.set(mark[1] as HttpMethod, source.slice(mark.index, marks[index + 1]?.index ?? source.length)));
  for (const alias of source.matchAll(/export\s+const\s+(GET|POST|PUT|PATCH|DELETE)\s*=\s*(\w+)/g)) {
    const fn = new RegExp(`async\\s+function\\s+${alias[2]}\\s*\\(`).exec(source);
    chunks.set(alias[1] as HttpMethod, fn ? source.slice(fn.index) : "");
  }
  return chunks;
}

let ownerCookie: Record<string, string> = {};
let ownCompanyId = "";

async function workspace(playwright: { request: { newContext: () => Promise<APIRequestContext> } }) {
  const context = await playwright.request.newContext();
  try {
    const setup = await context.post("/api/workspace-setup", {
      data: { companyName: `M09 T4 ${randomUUID().slice(0, 8)}`, name: "T4 Owner", email: `m09-t4-${randomUUID()}@security.test`, password: "Security1234!", confirmPassword: "Security1234!", bootstrapCode: "test-bootstrap-code" },
      failOnStatusCode: false,
    });
    expect(setup.status(), await setup.text()).toBe(200);
    const token = /(?:^|[;,\s])token=([^;]+)/.exec(setup.headers()["set-cookie"] ?? "")?.[1];
    expect(token, "workspace-setup set no session cookie").toBeTruthy();
    return { cookie: `token=${token}` };
  } finally {
    await context.dispose();
  }
}

/** Valid bodies for the company routes (a suspended company must be refused BEFORE validation would accept them). */
const COMPANY_CALLS: Array<[HttpMethod, string, unknown]> = [
  ["GET", "/api/settings/modules", undefined],
  ["PATCH", "/api/settings/modules", { hiddenModuleKeys: [] }],
  ["GET", "/api/settings/modules/catalogue", undefined],
  ["POST", "/api/settings/modules/request", { moduleKey: "tickets", message: "m09 t4" }],
  ["GET", "/api/settings/templates", undefined],
  ["POST", "/api/settings/templates/preview", { key: "construction" }],
  ["POST", "/api/settings/templates/apply", { key: "construction", planHash: PLAN_HASH }],
];

test.describe.configure({ mode: "serial" });

test.beforeAll(async ({ playwright, request }) => {
  ownerCookie = await workspace(playwright);
  const usage = await send(request, "GET", "/api/settings/usage", ownerCookie);
  expect(usage.status(), await usage.text()).toBe(200);
  ownCompanyId = (await usage.json()).item.companyId;
});

test.afterAll(async ({ request }) => {
  for (const key of [PRIVATE_MODULE, RESTRICTED_MODULE]) await send(request, "PATCH", `/api/admin/modules/${key}`, superAdmin(), { isActive: false, visibility: "private" });
  if (ownCompanyId) await send(request, "PATCH", `/api/admin/companies/${ownCompanyId}`, superAdmin(), { status: "suspended" });
});

test.describe("registration", () => {
  test("the M09 routes on disk are exactly the declared ones, with the declared class and methods", () => {
    expect(m09Routes.map((route) => route.url).sort()).toEqual(Object.keys(M09_ROUTES).sort());
    for (const route of m09Routes) {
      const declared = M09_ROUTES[route.url];
      expect(ROUTE_CLASSIFICATION[route.url], route.url).toBe(declared.kind);
      const methods = declared.kind === "company" ? Object.keys(declared.handlers) : declared.methods;
      expect([...route.methods].sort(), route.url).toEqual([...methods].sort());
    }
  });

  test("handlers: admin → getAdminSession first; company → authorizeCompanyRoute(settings) + session company; public → rate limit; cron → CRON_SECRET", () => {
    for (const route of m09Routes) {
      const source = readFileSync(path.join(process.cwd(), route.file), "utf8");
      const declared = M09_ROUTES[route.url];
      const chunks = handlerChunks(source);
      expect(source, `${route.url} reads a CRM session`).not.toMatch(/useMe|getMe\(|authorizeSelfRoute|cookies\(\)/);
      if (declared.kind === "admin") {
        for (const method of declared.methods) {
          const chunk = chunks.get(method) ?? "";
          const guard = chunk.indexOf("getAdminSession()");
          expect(guard, `${method} ${route.url} has no getAdminSession`).toBeGreaterThan(-1);
          // Nothing is parsed, loaded or written before the guard.
          const firstAwait = chunk.search(/await\s+(?!getAdminSession\(\))/);
          expect(firstAwait === -1 || firstAwait > guard, `${method} ${route.url} awaits before the admin guard`).toBe(true);
        }
      } else if (declared.kind === "company") {
        for (const [method, action] of Object.entries(declared.handlers)) {
          const chunk = chunks.get(method as HttpMethod) ?? "";
          expect(chunk, `${method} ${route.url}`).toContain(`authorizeCompanyRoute({ moduleKey: "settings", action: "${action}" })`);
          // The company comes from the session only.
          for (const use of chunk.matchAll(/companyId\s*:\s*([\w.]+)/g)) expect(use[1], `${method} ${route.url}`).toMatch(/^auth\.company(ObjectId|Id)$/);
          expect(chunk, `${method} ${route.url}`).not.toMatch(/searchParams\.get\(["']companyId|body\.companyId|data\.companyId/);
        }
      } else if (declared.kind === "public") {
        expect(source).toContain("consumeRateLimit(");
        expect(source).not.toMatch(/authorizeCompanyRoute|getAdminSession/);
      } else {
        expect(source).toMatch(/process\.env\.CRON_SECRET/);
        expect(source).toContain("readCronSecret(request.headers)");
      }
    }
  });

  test("every [param] of an M09 route is registered in id-params.ts and resolves for both seeded companies", () => {
    const withParams = m09Routes.filter((route) => paramNames(route.url).length > 0);
    expect(withParams.length).toBeGreaterThan(0);
    for (const route of withParams) {
      expect(unmappedParams(route.url), route.url).toEqual([]);
      for (const company of [alpha, beta]) expect(fillWithSeedIds(route.url, company), `${route.url} ${company.key}`).not.toMatch(/\[|\]/);
    }
    // No company route of the whole app takes a company id or a licence in its URL.
    // Exception: POST /api/settings/subscription-request (trial "subscribe" request) takes no id and no licence; it
    // only sends a request for the session's own company to the Super Admins (administrators only).
    const SUBSCRIPTION_REQUEST_URL = "/api/settings/subscription-request";
    const companyUrls = ROUTES.filter((route) => ["company", "company-self"].includes(ROUTE_CLASSIFICATION[route.url])).map((route) => route.url);
    expect(companyUrls).toContain(SUBSCRIPTION_REQUEST_URL);
    expect(
      companyUrls.filter((url) => url !== SUBSCRIPTION_REQUEST_URL && /subscription|\[companyId\]/i.test(url)),
    ).toEqual([]);
  });
});

test.describe("admin routes refuse CRM cookies", () => {
  test("every M09 /api/admin/* route × method: Alpha administrator / manager, Beta administrator, accountant cookie, CRM token as admin-token, no cookie → 401/403", async ({ request }) => {
    const alphaAdmin = alpha.users.administrator!;
    const accountant = alpha.users.external_accountant!;
    const crmAsAdmin = `admin-token=${tokenFor({ id: alphaAdmin.id, name: alphaAdmin.name, email: alphaAdmin.email, role: alphaAdmin.role, companyId: alpha.id })}`;
    const cookies: Array<[string, Record<string, string>]> = [
      ["alpha administrator", as(alpha, "administrator")],
      ["alpha manager", as(alpha, "manager")],
      ["beta administrator", as(beta, "administrator")],
      ["own company owner", ownerCookie],
      ["accountant portal", { cookie: accountantCookieFor({ id: accountant.id, name: accountant.name, email: accountant.email, role: accountant.role, companyId: alpha.id }) }],
      ["CRM token in admin-token", { cookie: crmAsAdmin }],
      ["no cookie", {}],
    ];
    const before = await Promise.all(["/api/admin/modules/construction", "/api/admin/plans/starter", "/api/admin/templates/construction", `/api/admin/subscriptions/${alpha.id}`].map(async (url) => (await send(request, "GET", url, superAdmin())).json()));

    // Reads use real seeded params; mutations use harmless targets (absent keys, an unknown company, empty bodies),
    // so even a broken guard could not change shared data: it would answer 400 / 404 instead of 403.
    const calls: Array<[HttpMethod, string, unknown]> = [];
    for (const route of m09Routes.filter((entry) => M09_ROUTES[entry.url].kind === "admin")) {
      for (const method of route.methods) {
        const read = method === "GET";
        const url = read
          ? fillWithSeedIds(route.url, alpha)
          : route.url.replace("[key]", ABSENT).replace("[companyId]", UNKNOWN_ID).replace("[id]", UNKNOWN_ID);
        calls.push([method, url, read ? undefined : {}]);
      }
    }
    expect(calls.length).toBe(22);
    for (const [method, url, body] of calls) {
      for (const [label, headers] of cookies) {
        const response = await send(request, method, url, headers, body);
        expect([401, 403], `${method} ${url} as ${label} → ${response.status()}`).toContain(response.status());
        expect(JSON.stringify(await response.json().catch(() => ({}))), `${method} ${url} as ${label}`).not.toMatch(/"items?"|"data"/);
      }
    }
    const after = await Promise.all(["/api/admin/modules/construction", "/api/admin/plans/starter", "/api/admin/templates/construction", `/api/admin/subscriptions/${alpha.id}`].map(async (url) => (await send(request, "GET", url, superAdmin())).json()));
    expect(after).toEqual(before);
  });
});

test.describe("a company administrator cannot reach another company's licence or templates", () => {
  test("companyId in a body / query is refused or ignored; the admin licence and apply-template routes answer 403", async ({ request }) => {
    const admin = as(alpha);
    const view = await send(request, "GET", `/api/settings/modules?companyId=${beta.id}`, admin);
    expect(view.status()).toBe(200);
    const viewText = await view.text();
    expect(JSON.parse(viewText).item.licence).toMatchObject({ planKey: "business" }); // Alpha's own licence (Beta: starter)
    expect(viewText).not.toContain(beta.id);
    const hidden = JSON.parse(viewText).item.hiddenModuleKeys as string[];
    await expectValidationError(await send(request, "PATCH", "/api/settings/modules", admin, { hiddenModuleKeys: hidden, companyId: beta.id }), "general");
    await expectValidationError(await send(request, "POST", "/api/settings/modules/request", admin, { moduleKey: "construction", companyId: beta.id }), "general");
    await expectValidationError(await send(request, "POST", "/api/settings/templates/preview", admin, { key: "construction", companyId: ownCompanyId }), "general");
    await expectValidationError(await send(request, "POST", "/api/settings/templates/apply", admin, { key: "construction", planHash: PLAN_HASH, companyId: ownCompanyId }), "general");

    for (const target of [beta.id, ownCompanyId]) {
      for (const [method, url, body] of [
        ["GET", `/api/admin/subscriptions/${target}`, undefined],
        ["PATCH", `/api/admin/subscriptions/${target}`, { planKey: "business" }],
        ["POST", `/api/admin/subscriptions/${target}/preview`, { planKey: "business" }],
        ["POST", `/api/admin/companies/${target}/apply-template`, { key: "construction", dryRun: false, planHash: PLAN_HASH }],
      ] as Array<[HttpMethod, string, unknown]>) {
        expect((await send(request, method, url, admin, body)).status(), `${method} ${url}`).toBe(403);
      }
    }
    // Nothing reached the target company: still legacy (no licence), no template applied, no custom field.
    const detail = await (await send(request, "GET", `/api/admin/subscriptions/${ownCompanyId}`, superAdmin())).json();
    expect(detail.item.subscription).toBeNull();
    const templates = await (await send(request, "GET", "/api/settings/templates", ownerCookie)).json();
    expect(templates.current.appliedTemplates).toEqual([]);
    const fields = await (await send(request, "GET", "/api/custom-fields?entity=project", ownerCookie)).json();
    expect(fields.items).toEqual([]);
  });
});

test.describe("/api/settings/modules never leaks restricted modules", () => {
  test("a private module and a module restricted to another company are invisible; the allowed company discovers its own", async ({ request }) => {
    const name = (label: string) => ({ en: `T4 ${label} ${SUFFIX}`, fr: `T4 ${label} ${SUFFIX}` });
    const privateModule = await send(request, "POST", "/api/admin/modules", superAdmin(), { key: PRIVATE_MODULE, name: name("private"), category: "addon", visibility: "private", prices: { monthlyCents: 990 } });
    expect(privateModule.status(), await privateModule.text()).toBe(201);
    const restricted = await send(request, "POST", "/api/admin/modules", superAdmin(), { key: RESTRICTED_MODULE, name: name("restricted"), category: "addon", visibility: "company_specific", allowedCompanyIds: [ownCompanyId], prices: { monthlyCents: 1990 } });
    expect(restricted.status(), await restricted.text()).toBe(201);

    for (const [label, headers] of [
      ["alpha administrator", as(alpha)],
      ["alpha standard_user", as(alpha, "standard_user")],
      ["beta administrator", as(beta)],
    ] as Array<[string, Record<string, string>]>) {
      for (const url of ["/api/settings/modules", "/api/settings/modules/catalogue", "/api/me"]) {
        const response = await send(request, "GET", url, headers);
        if (url !== "/api/me" && label.includes("standard_user")) {
          // standard_user has no settings:view by default: 403 is fine, 200 must still not leak.
          expect([200, 403]).toContain(response.status());
        } else {
          expect(response.status(), `${label} ${url}`).toBe(200);
        }
        const text = await response.text();
        expect(text, `${label} ${url}`).not.toContain(PRIVATE_MODULE);
        expect(text, `${label} ${url}`).not.toContain(RESTRICTED_MODULE);
        expect(text, `${label} ${url}`).not.toContain(`T4 restricted ${SUFFIX}`);
        expect(text, `${label} ${url}`).not.toContain(ownCompanyId);
      }
    }
    for (const key of [PRIVATE_MODULE, RESTRICTED_MODULE]) {
      for (const company of [alpha, beta]) {
        await expectStatus(await send(request, "POST", "/api/settings/modules/request", as(company), { moduleKey: key }), 404, I18N("settingsModules.errors.notAvailable"));
      }
    }

    // The allowed company sees its module (catalogue, with its price) — never the private one, never allowedCompanyIds.
    const own = await send(request, "GET", "/api/settings/modules/catalogue", ownerCookie);
    expect(own.status()).toBe(200);
    const ownText = await own.text();
    const items = JSON.parse(ownText).items as Array<{ key: string; prices: { monthlyCents: number | null } }>;
    expect(items.find((item) => item.key === RESTRICTED_MODULE)?.prices.monthlyCents).toBe(1990);
    expect(ownText).not.toContain(PRIVATE_MODULE);
    expect(ownText).not.toContain("allowedCompanyIds");
    const ownView = await (await send(request, "GET", "/api/settings/modules", ownerCookie)).text();
    expect(ownView).not.toContain(PRIVATE_MODULE);
    await expectStatus(await send(request, "POST", "/api/settings/modules/request", ownerCookie, { moduleKey: PRIVATE_MODULE }), 404, I18N("settingsModules.errors.notAvailable"));
    const asked = await send(request, "POST", "/api/settings/modules/request", ownerCookie, { moduleKey: RESTRICTED_MODULE, message: "t4" });
    expect(asked.status(), await asked.text()).toBe(201);
  });
});

test.describe("/api/public/templates", () => {
  test("the same four published fields with or without a CRM / admin cookie; nothing internal", async ({ request }) => {
    const ip = (n: number) => ({ "x-forwarded-for": `10.94.${Number.parseInt(SUFFIX.slice(0, 2), 16)}.${n}` });
    const bodies: string[] = [];
    for (const [index, headers] of [{}, as(alpha), superAdmin(), as(gamma)].entries()) {
      const response = await send(request, "GET", "/api/public/templates", { ...ip(index + 1), ...headers });
      expect(response.status()).toBe(200);
      const body = await response.json();
      expect(Object.keys(body).sort()).toEqual(["items", "success"]);
      for (const row of body.items as Array<Record<string, unknown>>) {
        expect(Object.keys(row).sort()).toEqual(["description", "icon", "key", "name"]);
        expect(Object.keys(row.name as object).sort()).toEqual(["en", "fr"]);
      }
      bodies.push(JSON.stringify(body));
    }
    expect(new Set(bodies).size).toBe(1);
    const admin = await (await send(request, "GET", "/api/admin/templates", superAdmin())).json();
    const published = (admin.items as Array<{ key: string; isPublished: boolean }>).filter((row) => row.isPublished).map((row) => row.key).sort();
    expect((JSON.parse(bodies[0]).items as Array<{ key: string }>).map((row) => row.key).sort()).toEqual(published);
    expect(bodies[0]).not.toMatch(/customFields|workflows|terminology|createdBy|_id|version|isPublished|productUnits/);
  });
});

test.describe("suspended companies", () => {
  test("Gamma (suspended) → 403 'Company suspended' on every M09 company route × method, valid bodies included", async ({ request }) => {
    for (const [method, url, body] of COMPANY_CALLS) {
      const response = await send(request, method, url, as(gamma), body);
      expect(response.status(), `${method} ${url}`).toBe(403);
      expect((await response.json()).message, `${method} ${url}`).toBe("Company suspended");
    }
    // A suspended company's administrator is still a CRM user: the admin routes refuse it too.
    expect((await send(request, "GET", `/api/admin/subscriptions/${gamma.id}`, as(gamma))).status()).toBe(403);
  });

  test("a company suspended through its licence: its users get 401 auth.accountSuspended on every M09 company route", async ({ request }) => {
    expect((await send(request, "GET", "/api/settings/modules", ownerCookie)).status()).toBe(200);
    const suspended = await send(request, "PATCH", `/api/admin/subscriptions/${ownCompanyId}`, superAdmin(), { planKey: "starter", status: "suspended", statusReason: "M09 T4: licence suspended" });
    expect(suspended.status(), await suspended.text()).toBe(200);
    for (const [method, url, body] of COMPANY_CALLS) {
      await expectStatus(await send(request, method, url, ownerCookie, body), 401, I18N("auth.accountSuspended"));
    }
  });
});

test.describe("/api/cron/licences", () => {
  test("without the right CRON_SECRET → 401 on GET and POST (no header, wrong bearer / header, query string, cookies)", async ({ request }) => {
    const variants: Array<[string, string, Record<string, string>]> = [
      ["no header", "", {}],
      ["wrong bearer", "", { authorization: `Bearer ${TEST_CRON_SECRET}x` }],
      ["wrong x-cron-secret", "", { "x-cron-secret": "nope" }],
      ["secret in the query string", `?secret=${TEST_CRON_SECRET}&cronSecret=${TEST_CRON_SECRET}&CRON_SECRET=${TEST_CRON_SECRET}`, {}],
      ["basic auth", "", { authorization: `Basic ${Buffer.from(`cron:${TEST_CRON_SECRET}`).toString("base64")}` }],
      ["CRM administrator cookie", "", as(alpha)],
      ["Super Admin cookie", "", superAdmin()],
    ];
    for (const method of ["GET", "POST"] as const) {
      for (const [label, query, headers] of variants) {
        const response = await send(request, method, `/api/cron/licences${query}`, headers, method === "POST" ? {} : undefined);
        expect(response.status(), `${method} ${label}`).toBe(401);
        expect(await response.json(), `${method} ${label}`).toEqual({ success: false, message: "Unauthorized" });
      }
    }
  });
});
