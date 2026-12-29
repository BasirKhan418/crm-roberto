/**
 * M07/T4 (Wave 3): registration and tenant isolation of EVERY M07 route (01-TESTING-STRATEGY §4.4), beyond
 * the generic suites and the per-step m07-b4/b5/b6 specs:
 * - registration: the set of M07 routes discovered on disk equals the declared list (a new M07 route fails here until
 *   it is classified); each one has the declared class (company / public-token / cron); each company HANDLER calls
 *   authorizeCompanyRoute with the declared module + action (+ feature "construction", except the credit-note routes,
 *   M07-D16) and, on project routes, the project gate; public-token handlers read no session and go through the
 *   per-token rate limit; the cron checks CRON_SECRET; nothing reads companyId from the request; every [param] of a
 *   company route (workItemId, amendmentId, reportId, reservationId, entryId) resolves to seed ids of both companies,
 *   and [token] appears only on public-token routes.
 * - tenant matrix, Alpha (construction ON) → Beta: the generic tenant-isolation matrix calls Alpha's ids as Beta's
 *   roles, but Beta has construction OFF, so every M07 route answers 403 there before any lookup. Here Alpha's
 *   administrator calls every M07 company route × method with BETA's ids (and with Alpha's project + Beta's child
 *   ids): 404, and no Beta id or name in the body.
 * - body references: ids of Beta's records inside Alpha's bodies (media, work items) → 400 / 404, nothing written.
 */
import { readFileSync } from "fs";
import path from "path";

import { expect, test, type APIResponse } from "@playwright/test";

import { SIGNATURE_DATA_URL } from "../fixtures/signatures/signature";
import { alpha, as, beta, expectStatus, expectValidationError, send } from "../api/helpers";
import { createOwnProject, deleteOwnProject, type OwnProject } from "../api/m07/b34-fixtures";
import { expectNoneOf } from "../api/m07/m07-t3-helpers";
import { fillWithSeedIds, ID_PARAMS, paramNames, unmappedParams } from "./id-params";
import { ROUTE_CLASSIFICATION } from "./route-classification";
import { ROUTES, type HttpMethod } from "./route-manifest";

type Guard = { module: string; action: "view" | "create" | "edit" | "delete" | "manage"; feature: boolean };
type Declared =
  | { kind: "company"; gate: "constructionProjectGate" | "billingProjectGate" | "completionGate" | null; handlers: Partial<Record<HttpMethod, Guard>> }
  | { kind: "public-token"; limiter: "amendmentTokenRateLimited" | "completionPublicGuard"; methods: HttpMethod[] }
  | { kind: "cron"; methods: HttpMethod[] };

const g = (module: string, action: Guard["action"], feature = true): Guard => ({ module, action, feature });
const AMEND = "constructionProjectGate" as const;

const M07_ROUTES: Record<string, Declared> = {
  // B3 progress
  "/api/projects/[id]/work-items/[workItemId]/progress": { kind: "company", gate: AMEND, handlers: { GET: g("progress", "view"), POST: g("progress", "create") } },
  "/api/projects/[id]/progress/batch": { kind: "company", gate: AMEND, handlers: { POST: g("progress", "create") } },
  "/api/projects/[id]/progress/summary": { kind: "company", gate: AMEND, handlers: { GET: g("progress", "view") } },
  // B4 amendments
  "/api/projects/[id]/amendments": { kind: "company", gate: AMEND, handlers: { GET: g("amendments", "view"), POST: g("amendments", "manage") } },
  "/api/projects/[id]/amendments/report": { kind: "company", gate: AMEND, handlers: { POST: g("amendments", "create") } },
  "/api/projects/[id]/amendments/[amendmentId]": { kind: "company", gate: AMEND, handlers: { GET: g("amendments", "view"), PATCH: g("amendments", "edit"), DELETE: g("amendments", "delete") } },
  "/api/projects/[id]/amendments/[amendmentId]/send": { kind: "company", gate: AMEND, handlers: { POST: g("amendments", "manage") } },
  "/api/projects/[id]/amendments/[amendmentId]/cancel": { kind: "company", gate: AMEND, handlers: { POST: g("amendments", "manage") } },
  "/api/projects/[id]/amendments/[amendmentId]/reopen": { kind: "company", gate: AMEND, handlers: { POST: g("amendments", "manage") } },
  // Garage sector §8: the invoice of an accepted additional-work amendment (invoices:create, no feature, project gate).
  "/api/projects/[id]/amendments/[amendmentId]/invoice": { kind: "company", gate: AMEND, handlers: { POST: g("invoices", "create", false) } },
  "/api/projects/[id]/amendments/[amendmentId]/pdf": { kind: "company", gate: AMEND, handlers: { GET: g("amendments", "view") } },
  "/api/public/amendment/[token]": { kind: "public-token", limiter: "amendmentTokenRateLimited", methods: ["GET"] },
  "/api/public/amendment/[token]/pdf": { kind: "public-token", limiter: "amendmentTokenRateLimited", methods: ["GET"] },
  "/api/public/amendment/[token]/accept": { kind: "public-token", limiter: "amendmentTokenRateLimited", methods: ["POST"] },
  "/api/public/amendment/[token]/refuse": { kind: "public-token", limiter: "amendmentTokenRateLimited", methods: ["POST"] },
  // B5 billing + F3 credit-note preview
  "/api/projects/[id]/billing/summary": { kind: "company", gate: "billingProjectGate", handlers: { GET: g("projectFinancials", "view") } },
  "/api/projects/[id]/billing/preview": { kind: "company", gate: "billingProjectGate", handlers: { POST: g("projectFinancials", "view") } },
  "/api/projects/[id]/billing/issue": { kind: "company", gate: "billingProjectGate", handlers: { POST: g("invoices", "create") } },
  "/api/projects/[id]/billing/schedule": { kind: "company", gate: "billingProjectGate", handlers: { GET: g("projectFinancials", "view"), PUT: g("invoices", "create") } },
  "/api/projects/[id]/billing/schedule/[entryId]/skip": { kind: "company", gate: "billingProjectGate", handlers: { POST: g("invoices", "create") } },
  // Test report C6: release of the retenue de garantie.
  "/api/projects/[id]/billing/retention/release": { kind: "company", gate: "billingProjectGate", handlers: { POST: g("invoices", "manage") } },
  // Client spec 21 Dec 2026 §4.1: « Demander la libération » (the prepared e-mail to the client).
  "/api/projects/[id]/billing/retention/request-release": { kind: "company", gate: "billingProjectGate", handlers: { POST: g("invoices", "manage") } },
  "/api/invoices/[id]/credit-note": { kind: "company", gate: null, handlers: { POST: g("invoices", "manage", false) } },
  "/api/invoices/[id]/credit-note/preview": { kind: "company", gate: null, handlers: { GET: g("invoices", "manage", false), POST: g("invoices", "manage", false) } },
  "/api/cron/invoice-schedule": { kind: "cron", methods: ["GET", "POST"] },
  // B6 completion
  "/api/projects/[id]/completion-reports": { kind: "company", gate: "completionGate", handlers: { GET: g("completion", "view"), POST: g("completion", "create") } },
  "/api/projects/[id]/completion-reports/[reportId]": { kind: "company", gate: "completionGate", handlers: { GET: g("completion", "view"), PATCH: g("completion", "edit") } },
  "/api/projects/[id]/completion-reports/[reportId]/sign-onsite": { kind: "company", gate: "completionGate", handlers: { POST: g("completion", "edit") } },
  "/api/projects/[id]/completion-reports/[reportId]/send-remote": { kind: "company", gate: "completionGate", handlers: { POST: g("completion", "manage") } },
  "/api/projects/[id]/completion-reports/[reportId]/new-version": { kind: "company", gate: "completionGate", handlers: { POST: g("completion", "manage") } },
  "/api/projects/[id]/completion-reports/[reportId]/pdf": { kind: "company", gate: "completionGate", handlers: { GET: g("completion", "view") } },
  "/api/projects/[id]/completion-reports/[reportId]/reservations/[reservationId]/resolve": { kind: "company", gate: "completionGate", handlers: { PATCH: g("completion", "manage"), DELETE: g("completion", "manage") } },
  "/api/public/completion/[token]": { kind: "public-token", limiter: "completionPublicGuard", methods: ["GET"] },
  "/api/public/completion/[token]/preview": { kind: "public-token", limiter: "completionPublicGuard", methods: ["GET"] },
  "/api/public/completion/[token]/sign": { kind: "public-token", limiter: "completionPublicGuard", methods: ["POST"] },
  "/api/public/completion/[token]/refuse": { kind: "public-token", limiter: "completionPublicGuard", methods: ["POST"] },
};

const IS_M07 = (url: string) =>
  /^\/api\/projects\/\[id\]\/(progress|amendments|billing|completion-reports)(\/|$)/.test(url) ||
  url === "/api/projects/[id]/work-items/[workItemId]/progress" ||
  url.startsWith("/api/invoices/[id]/credit-note") ||
  url.startsWith("/api/public/amendment/") ||
  url.startsWith("/api/public/completion/") ||
  url === "/api/cron/invoice-schedule";

const m07Routes = ROUTES.filter((route) => IS_M07(route.url));
const companyRoutes = m07Routes.filter((route) => M07_ROUTES[route.url]?.kind === "company");

/** Source of each exported handler: from its `export async function METHOD` to the next one. */
function handlerChunks(source: string): Map<HttpMethod, string> {
  const marks = [...source.matchAll(/export\s+async\s+function\s+(GET|POST|PUT|PATCH|DELETE)\b/g)];
  const chunks = new Map<HttpMethod, string>();
  marks.forEach((mark, index) => chunks.set(mark[1] as HttpMethod, source.slice(mark.index, marks[index + 1]?.index ?? source.length)));
  return chunks;
}

/** Module-local (non-exported) async functions that call authorizeCompanyRoute: name → source. */
function localGuardHelpers(source: string): Map<string, string> {
  const helpers = new Map<string, string>();
  const marks = [...source.matchAll(/^(export\s+)?async\s+function\s+(\w+)\s*\(/gm)];
  marks.forEach((mark, index) => {
    if (mark[1]) return;
    const body = source.slice(mark.index, marks[index + 1]?.index ?? source.length);
    if (body.includes("authorizeCompanyRoute(")) helpers.set(mark[2], body);
  });
  return helpers;
}

test.describe("registration", () => {
  test("the M07 routes on disk are exactly the declared ones, with the declared class and methods", () => {
    expect(m07Routes.map((route) => route.url).sort()).toEqual(Object.keys(M07_ROUTES).sort());
    for (const route of m07Routes) {
      const declared = M07_ROUTES[route.url];
      expect(ROUTE_CLASSIFICATION[route.url], route.url).toBe(declared.kind);
      const methods = declared.kind === "company" ? Object.keys(declared.handlers) : declared.methods;
      expect([...route.methods].sort(), route.url).toEqual([...methods].sort());
    }
  });

  test("company handlers: authorizeCompanyRoute with the declared module / action / feature, then the project gate; never companyId from the request", () => {
    for (const route of companyRoutes) {
      const declared = M07_ROUTES[route.url] as Extract<Declared, { kind: "company" }>;
      const source = readFileSync(path.join(process.cwd(), route.file), "utf8");
      expect(source, route.url).not.toMatch(/companyId:\s*(body|parsed\.data|input|request|searchParams|params)\b/);
      const chunks = handlerChunks(source);
      const helpers = localGuardHelpers(source);
      for (const [method, guard] of Object.entries(declared.handlers) as Array<[HttpMethod, Guard]>) {
        const chunk = chunks.get(method) ?? "";
        const label = `${method} ${route.url}`;
        // Direct calls, or a module-local (non-exported) helper that wraps the call (e.g. credit-note/preview `gate(id)`).
        const guarded = [chunk, ...[...helpers].filter(([name]) => new RegExp(`await ${name}\\(`).test(chunk)).map(([, body]) => body)].join("\n");
        const calls = [...guarded.matchAll(/authorizeCompanyRoute\(\{([^}]*)\}\)/g)].map((match) => match[1]);
        expect(calls, label).toHaveLength(1);
        const moduleKey = /moduleKey:\s*(?:"(\w+)"|(COMPLETION_MODULE))/.exec(calls[0])!;
        expect(moduleKey[1] ?? (moduleKey[2] ? "completion" : null), label).toBe(guard.module);
        expect(calls[0], label).toContain(`action: "${guard.action}"`);
        if (guard.feature) expect(calls[0], label).toContain('feature: "construction"');
        else expect(calls[0], label).not.toContain("feature:");
        if (declared.gate) {
          // Client report 18 Dec 2026 (I4): write handlers pass options (`{ write: true }`) after the project id.
          expect(chunk, label).toMatch(new RegExp(`${declared.gate}\\(auth, id[,)]`));
          // The gate runs before the handler touches the body.
          const gateAt = chunk.search(new RegExp(`${declared.gate}\\(auth, id[,)]`));
          const bodyAt = chunk.search(/readJson\(request\)|request\.json\(\)/);
          if (bodyAt >= 0) expect(gateAt, `${label}: gate before body`).toBeLessThan(bodyAt);
        }
      }
    }
  });

  test("public-token handlers read no session and rate-limit per token first; the cron checks CRON_SECRET", () => {
    for (const route of m07Routes) {
      const declared = M07_ROUTES[route.url];
      const source = readFileSync(path.join(process.cwd(), route.file), "utf8");
      if (declared.kind === "public-token") {
        expect(source, route.url).not.toMatch(/authorizeCompanyRoute|useMe|getMe|cookies\(|getServerSession/);
        for (const [method, chunk] of handlerChunks(source)) {
          const limitedAt = chunk.indexOf(`${declared.limiter}(`);
          expect(limitedAt, `${method} ${route.url}`).toBeGreaterThan(0);
          const repositoryAt = chunk.search(/await (getPublic|acceptPublic|refusePublic|resolveCompletionToken|signCompletion|refuseCompletion|publicCompletion)/);
          if (repositoryAt >= 0) expect(limitedAt, `${method} ${route.url}: limit before lookup`).toBeLessThan(repositoryAt);
        }
      } else if (declared.kind === "cron") {
        expect(source, route.url).toMatch(/process\.env\.CRON_SECRET/);
        expect(source, route.url).not.toContain("authorizeCompanyRoute");
      }
    }
  });

  test("id-params: every M07 company [param] resolves to seed ids of both companies; [token] only on public-token routes", () => {
    const params = new Set<string>();
    for (const route of companyRoutes) {
      expect(unmappedParams(route.url), route.url).toEqual([]);
      for (const company of [alpha, beta]) expect(() => fillWithSeedIds(route.url, company), `${route.url} ${company.key}`).not.toThrow();
      paramNames(route.url).forEach((name) => params.add(name));
      expect(paramNames(route.url), route.url).not.toContain("token");
    }
    expect([...params].sort()).toEqual(["amendmentId", "entryId", "id", "reportId", "reservationId", "workItemId"]);
    for (const route of m07Routes.filter((r) => M07_ROUTES[r.url].kind === "public-token")) {
      expect(paramNames(route.url), route.url).toEqual(["token"]);
      expect(ID_PARAMS[route.url], route.url).toBeUndefined();
    }
  });
});

// ── tenant matrix: Alpha's administrator with Beta's ids ─────────────────────
const BETA_MARKERS = [
  beta.id,
  beta.name,
  beta.m07.multiVatProject,
  ...beta.m07.multiVatItems,
  beta.m07.reportedAmendment,
  beta.m07.sentAmendment,
  beta.m07.completionReport,
  beta.m07.completionReservation,
  ...beta.m07.scheduleEntries,
  beta.invoices.issued,
  beta.projects.inProgress,
];

/** Valid bodies, so a 404 proves the ownership check (not the validation). */
const BODIES: Record<string, unknown> = {
  "POST /api/projects/[id]/work-items/[workItemId]/progress": { mode: "percent", value: 10 },
  "POST /api/projects/[id]/progress/batch": { entries: [{ workItemId: beta.m07.multiVatItems[0], mode: "percent", value: 10 }] },
  "POST /api/projects/[id]/amendments": { title: "Cross-company" },
  "POST /api/projects/[id]/amendments/report": { title: "Cross-company report" },
  "PATCH /api/projects/[id]/amendments/[amendmentId]": { title: "Cross-company rename" },
  "POST /api/projects/[id]/amendments/[amendmentId]/send": { recipients: ["cross-company@example.test"] },
  "POST /api/projects/[id]/billing/preview": { kind: "advance", mode: "percent", value: 10 },
  "POST /api/projects/[id]/billing/issue": { kind: "advance", mode: "percent", value: 10 },
  "PUT /api/projects/[id]/billing/schedule": { entries: [] },
  "POST /api/invoices/[id]/credit-note": { amountExclTax: 100, reason: "Cross-company credit" },
  "POST /api/invoices/[id]/credit-note/preview": { amountExclTax: 100 },
  "POST /api/projects/[id]/completion-reports": { summary: "Cross-company" },
  "PATCH /api/projects/[id]/completion-reports/[reportId]": { summary: "Cross-company edit" },
  "POST /api/projects/[id]/completion-reports/[reportId]/sign-onsite": { signerName: "Cross-company", signatureDataUrl: SIGNATURE_DATA_URL },
  "POST /api/projects/[id]/completion-reports/[reportId]/send-remote": { recipients: ["cross-company@example.test"] },
};

async function expectNoBetaData(response: APIResponse, label: string) {
  const text = (await response.text()).replace(/\\u([0-9a-f]{4})/gi, (_m, hex: string) => String.fromCharCode(parseInt(hex, 16)));
  expectNoneOf(text, BETA_MARKERS, label);
}

test.describe("tenant matrix: Alpha (construction ON) never reaches Beta's M07 records", () => {
  for (const route of companyRoutes) {
    for (const method of route.methods) {
      test(`${method} ${route.url} with Beta's ids → 404 for Alpha`, async ({ request }) => {
        const url = fillWithSeedIds(route.url, beta);
        const response = await send(request, method, url, as(alpha), BODIES[`${method} ${route.url}`]);
        expect(response.status(), `${method} ${url}: ${await response.text()}`).toBe(404);
        await expectNoBetaData(response, `${method} ${url}`);
      });
    }
  }

  // Alpha's (seeded, read-only here) project with Beta's child ids: the child lookup is scoped by company + project.
  const childRoutes = companyRoutes.filter((route) => route.url.startsWith("/api/projects/[id]/") && paramNames(route.url).length > 1);
  for (const route of childRoutes) {
    for (const method of route.methods) {
      test(`${method} ${route.url}: Alpha's project + Beta's child ids → 404`, async ({ request }) => {
        const url = route.url.replace(/\[([^\]]+)\]/g, (_whole, name: string) => (name === "id" ? alpha.m07.multiVatProject : ID_PARAMS[route.url][name](beta)));
        const response = await send(request, method, url, as(alpha), BODIES[`${method} ${route.url}`]);
        // Client report 18 Dec 2026 (I4): Alpha's seeded project is completed, so a write is refused on Alpha's OWN
        // project (409 project_read_only) before any child lookup; reads still answer 404. Neither reaches Beta.
        const body = await response.text();
        if (response.status() === 409) expect(JSON.parse(body).code, `${method} ${url}: ${body}`).toBe("project_read_only");
        else expect(response.status(), `${method} ${url}: ${body}`).toBe(404);
        await expectNoBetaData(response, `${method} ${url}`);
      });
    }
  }
});

test.describe("body references to Beta's records", () => {
  test.describe.configure({ mode: "serial" });
  let own: OwnProject | null = null;

  test.beforeAll(async ({ request }) => {
    own = await createOwnProject(request, "T4 body references");
  });

  test.afterAll(async ({ request }) => {
    await deleteOwnProject(request, own);
  });

  test("media, work items and schedule entries of Beta inside Alpha's bodies → 400 / 404, nothing written", async ({ request }) => {
    const project = own!.projectId;
    const historyTotal = async () => (await (await send(request, "GET", `/api/projects/${project}/work-items/${own!.wi1}/progress`, as(alpha))).json()).pagination.total as number;
    const before = await historyTotal();
    const progress = await expectValidationError(await send(request, "POST", `/api/projects/${project}/work-items/${own!.wi1}/progress`, as(alpha, "technician"), { mode: "percent", value: 10, mediaIds: [beta.media.before] }), "mediaIds");
    expect(progress.message).toBe("__i18n__:progress.validation.invalidMedia");
    await expectValidationError(
      await send(request, "POST", `/api/projects/${project}/progress/batch`, as(alpha, "technician"), { entries: [{ workItemId: beta.m07.multiVatItems[1], mode: "percent", value: 10 }] }),
      "entries.0.workItemId"
    );
    expect(await historyTotal()).toBe(before);

    const listTotal = async () => (await (await send(request, "GET", `/api/projects/${project}/amendments`, as(alpha))).json()).pagination.total as number;
    const amendmentsBefore = await listTotal();
    await expectValidationError(await send(request, "POST", `/api/projects/${project}/amendments/report`, as(alpha, "technician"), { title: "Beta photo", mediaIds: [beta.media.before] }), "mediaIds");
    await expectValidationError(
      await send(request, "POST", `/api/projects/${project}/amendments`, as(alpha, "manager"), { title: "Beta item", lines: [{ action: "modify_quantity", workItemId: beta.m07.multiVatItems[0], quantityDelta: 1 }] }),
      "lines.0.workItemId"
    );
    expect(await listTotal()).toBe(amendmentsBefore);

    // Billing: Beta's schedule entry as the source of an issue, Beta's work item in a credit note → 404 / 400.
    await expectStatus(await send(request, "POST", `/api/projects/${project}/billing/issue`, as(alpha), { scheduleEntryId: beta.m07.scheduleEntries[1] }), 404);
    const issued = await send(request, "POST", `/api/projects/${project}/billing/issue`, as(alpha), { kind: "full", date: `${new Date().getUTCFullYear() - 1}-11-15`, dueDate: `${new Date().getUTCFullYear() + 1}-12-31` });
    expect(issued.status(), await issued.text()).toBe(201);
    const invoiceId = (await issued.json()).item._id as string;
    await expectStatus(await send(request, "POST", `/api/invoices/${invoiceId}/credit-note`, as(alpha), { lines: [{ workItemId: beta.m07.multiVatItems[0], quantity: 1 }], reason: "Beta item" }), 400, "__i18n__:creditNotes.lineInvalid");
    await expectStatus(await send(request, "POST", `/api/invoices/${invoiceId}/credit-note/preview`, as(alpha), { lines: [{ workItemId: beta.m07.multiVatItems[0], quantity: 1 }] }), 400, "__i18n__:creditNotes.lineInvalid");
    const summary = (await (await send(request, "GET", `/api/projects/${project}/billing/summary`, as(alpha))).json()).item as { creditNotes: unknown[] };
    expect(summary.creditNotes).toEqual([]);

    // Completion: Beta's media on Alpha's draft report → 400; the report keeps its photos.
    const report = await send(request, "POST", `/api/projects/${project}/completion-reports`, as(alpha, "manager"), {});
    expect(report.status(), await report.text()).toBe(201);
    const reportId = (await report.json()).item._id as string;
    await expectStatus(await send(request, "PATCH", `/api/projects/${project}/completion-reports/${reportId}`, as(alpha, "manager"), { mediaIds: [beta.media.before] }), 400, "__i18n__:completion.validation.invalidMedia");
    await expectStatus(
      await send(request, "PATCH", `/api/projects/${project}/completion-reports/${reportId}`, as(alpha, "manager"), { reservations: [{ description: "Beta photo", mediaIds: [beta.media.defect] }] }),
      400
    );
    const after = (await (await send(request, "GET", `/api/projects/${project}/completion-reports/${reportId}`, as(alpha))).json()).item as { mediaIds: string[]; reservations: unknown[] };
    expectNoneOf(JSON.stringify(after), [beta.media.before, beta.media.defect], "completion report");
  });
});
