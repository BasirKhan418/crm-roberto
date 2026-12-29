/**
 * M06/T4: materials, purchase orders, project media, timeline, usage / quotas security checks not already covered by
 * the generic suites (auth baseline, tenant-isolation matrix over id-params / ID_BODIES with Beta roles, suspended
 * company, findById scan) or by m06-chat-security.spec.ts (B6: chat + external portal):
 * - registration: every M06 route is classified as declared (company + feature construction, company settings:view,
 *   cron, admin, public-token) and its handlers use the matching guard; every M06 [param] resolves to seed ids of
 *   both companies; every M06 company route + method has a feature-off row (CONSTRUCTION_CALLS) and every
 *   body-validated mutating id route an ID_BODIES row; findbyid-allowlist.json did not grow and the M06 libraries /
 *   worker (outside the generic scan) never call findById; every M06 company route is in the suspended-company
 *   matrix (class company);
 * - Alpha (construction ON) never reaches Beta's materials, requirements, purchase orders or media: 404 and no Beta
 *   id / name in the body or a redirect; Alpha's lists and filters never widen to Beta;
 * - body references to Beta (supplierId, catalogueItemId, materialId, workItemId, mediaId, requirementId, projectId,
 *   memberUserIds, externalParticipantIds, clientId) → 400 with the field, nothing created;
 * - storage keys: another company, another project / thread, another area, traversal, absolute → 400 (media, chat);
 *   documents refuse media / chat keys; presign answers always land in the caller's company and project / thread;
 * - every presigned URL (uploads and 302 downloads: media, chat, external, purchase-order PDF) expires within 300 s;
 * - public tokens: 43-char base64url (32 bytes), never in any response (raw, SHA-256 hex or base64url), only the hash
 *   is stored (model + token library); the hash itself, a one-character change, a truncated / extended token → 404;
 * - mass assignment on M06 POST / PATCH (companyId, _id, deletedAt, createdBy / requestedBy / approvedBy / uploadedBy /
 *   receivedBy, status, stock caches, requirement quantities, totals, number, processingStatus, readBy, transcript,
 *   tokenHash, token dates): ignored (stored values verified by GET) or 400 (strict admin quotas body);
 * - injection: Mongo operators in query params → 400 (typed params) or a literal match (search), never a wider list;
 * - /api/admin/companies/[id]/quotas: no cookie, every CRM role of both companies and the accountant → 403.
 * Alpha only for created data (own draft projects, materials with price 0, own orders), cleaned afterwards.
 */
import { createHash, randomBytes, randomUUID } from "crypto";
import { readdirSync, readFileSync, statSync } from "fs";
import path from "path";

import { expect, test, type APIRequestContext, type APIResponse } from "@playwright/test";

import { cookieFor } from "../setup/auth";
import { alpha, as, beta, expectStatus, expectValidationError, send, superAdmin, UNKNOWN_ID, type Role } from "../api/helpers";
import { fillWithSeedIds, paramNames } from "./id-params";
import { ROUTE_CLASSIFICATION } from "./route-classification";
import { ROUTES, type HttpMethod } from "./route-manifest";

// ── registration ─────────────────────────────────────────────────────────────

type M06Class = "company" | "cron" | "admin" | "public-token";
const M06_ROUTES: Record<string, M06Class> = {
  "/api/materials": "company",
  "/api/materials/[id]": "company",
  "/api/materials/[id]/movements": "company",
  "/api/materials/[id]/adjust": "company",
  "/api/materials/[id]/receive": "company",
  "/api/projects/[id]/material-requirements": "company",
  "/api/projects/[id]/material-requirements/from-work-items": "company",
  "/api/projects/[id]/material-requirements/[reqId]": "company",
  "/api/projects/[id]/material-requirements/[reqId]/reserve": "company",
  "/api/projects/[id]/material-requirements/[reqId]/release": "company",
  "/api/projects/[id]/material-requirements/[reqId]/consume": "company",
  "/api/projects/[id]/materials/overview": "company",
  "/api/purchase-orders": "company",
  "/api/purchase-orders/from-shortages": "company",
  "/api/purchase-orders/[id]": "company",
  "/api/purchase-orders/[id]/submit": "company",
  "/api/purchase-orders/[id]/approve": "company",
  "/api/purchase-orders/[id]/reject": "company",
  "/api/purchase-orders/[id]/cancel": "company",
  "/api/purchase-orders/[id]/send": "company",
  "/api/purchase-orders/[id]/pdf": "company",
  "/api/purchase-orders/[id]/receipts": "company",
  "/api/purchase-orders/[id]/supplier-invoices": "company",
  "/api/purchase-orders/[id]/close-short": "company",
  // Client spec 21 Dec 2026 §5.5: goods receipt (office or the site lead on their own site).
  "/api/purchase-orders/[id]/goods-receipt": "company",
  "/api/purchase-orders/[id]/receipts/[receiptId]/photo": "company",
  "/api/purchase-orders/[id]/receipts/[receiptId]/signature": "company",
  "/api/purchase-orders/open-for-receipt": "company",
  "/api/purchase-orders/delivery-preview": "company",
  "/api/cron/delivery-risks": "cron",
  "/api/projects/[id]/media": "company",
  "/api/projects/[id]/media/presign": "company",
  "/api/projects/[id]/media/[mediaId]": "company",
  "/api/projects/[id]/media/[mediaId]/file": "company",
  "/api/projects/[id]/media/[mediaId]/reprocess": "company",
  "/api/projects/[id]/timeline": "company",
  "/api/projects/[id]/threads": "company",
  "/api/projects/[id]/threads/[threadId]": "company",
  "/api/projects/[id]/threads/[threadId]/messages": "company",
  "/api/projects/[id]/threads/[threadId]/messages/[messageId]": "company",
  "/api/projects/[id]/threads/[threadId]/messages/[messageId]/attachments/[index]": "company",
  "/api/projects/[id]/threads/[threadId]/read": "company",
  "/api/projects/[id]/threads/[threadId]/upload-presign": "company",
  "/api/projects/[id]/external-participants": "company",
  "/api/projects/[id]/external-participants/[participantId]": "company",
  "/api/projects/[id]/external-participants/[participantId]/revoke": "company",
  "/api/projects/[id]/external-participants/[participantId]/renew": "company",
  "/api/external/[token]": "public-token",
  "/api/external/[token]/threads/[threadId]/messages": "public-token",
  "/api/external/[token]/threads/[threadId]/upload-presign": "public-token",
  "/api/external/[token]/files/[messageId]/[index]": "public-token",
  "/api/external/[token]/media/[mediaId]": "public-token",
  "/api/admin/companies/[id]/quotas": "admin",
  "/api/settings/usage": "company",
};
const M06_PREFIXES = ["/api/materials", "/api/purchase-orders", "/api/cron/delivery-risks", "/api/external", "/api/admin/companies/[id]/quotas", "/api/settings/usage"];
const M06_PROJECT_SUBROUTES = /^\/api\/projects\/\[id\]\/(material-requirements|materials|media|timeline|threads|external-participants)(\/|$)/;
/** Company routes without the construction feature (company settings, every plan). */
const NO_FEATURE = new Set(["/api/settings/usage"]);
/** Garage sector §19: the supplier invoices scanned from an order are expenses, guarded by the Expenses authorizer (any sector). */
const EXPENSE_GUARDED = new Set(["/api/purchase-orders/[id]/supplier-invoices"]);
/** §5.5: the goods-receipt routes share authorizeGoodsReceipt (lib/purchasing/receipt-access.ts): authorizeCompanyRoute
 * purchaseOrders:edit, or materials:view for a field role limited to its own sites — both with the construction feature. */
const RECEIPT_GUARDED = new Set(["/api/purchase-orders/[id]/goods-receipt", "/api/purchase-orders/[id]/receipts/[receiptId]/photo", "/api/purchase-orders/[id]/receipts/[receiptId]/signature", "/api/purchase-orders/open-for-receipt"]);

const read = (file: string) => readFileSync(path.join(process.cwd(), file), "utf8");
const m06Routes = () => ROUTES.filter((route) => M06_PREFIXES.some((prefix) => route.url === prefix || route.url.startsWith(`${prefix}/`)) || M06_PROJECT_SUBROUTES.test(route.url));

test.describe("registration", () => {
  test("every M06 route is classified as declared and its handlers use the matching guard", () => {
    const discovered = m06Routes();
    expect(discovered.map((route) => route.url).sort()).toEqual(Object.keys(M06_ROUTES).sort());
    for (const route of discovered) {
      const expected = M06_ROUTES[route.url];
      expect(ROUTE_CLASSIFICATION[route.url], route.url).toBe(expected);
      expect(route.methods.length, `${route.url} exports no handler`).toBeGreaterThan(0);
      const source = read(route.file);
      expect(source, `${route.url} must never read the company from the request`).not.toMatch(/companyId:\s*(body|parsed\.data|input|request|searchParams)/);
      if (expected === "company" && EXPENSE_GUARDED.has(route.url)) {
        expect((source.match(/authorizeExpenseRoute\("view"\)/g) ?? []).length, `${route.url}: one authorizeExpenseRoute per handler`).toBe(route.methods.length);
        expect(source, route.url).toMatch(/PurchaseOrder\.exists\(\{ _id: id, companyId/);
        expect(source, route.url).not.toContain("getAdminSession");
      } else if (expected === "company" && RECEIPT_GUARDED.has(route.url)) {
        expect((source.match(/authorizeGoodsReceipt\(\)/g) ?? []).length, `${route.url}: one authorizeGoodsReceipt per handler`).toBe(route.methods.length);
        const guard = read("lib/purchasing/receipt-access.ts");
        const calls = [...guard.matchAll(/authorizeCompanyRoute\(([^)]*)\)/g)];
        expect(calls.length, "authorizeGoodsReceipt").toBe(2);
        for (const call of calls) expect(call[1], "authorizeGoodsReceipt").toContain('feature: "construction"');
        expect(guard, "a field role only on its own sites").toContain("isFieldStaffRole");
        expect(source, route.url).not.toContain("getAdminSession");
      } else if (expected === "company") {
        const guards = [...source.matchAll(/authorizeCompanyRoute\(([^)]*)\)/g)];
        expect(guards.length, `${route.url}: one authorizeCompanyRoute per handler`).toBe(route.methods.length);
        for (const guard of guards) {
          if (NO_FEATURE.has(route.url)) expect(guard[1], route.url).toContain('moduleKey: "settings"');
          else expect(guard[1], `${route.url}: ${guard[0]}`).toContain('feature: "construction"');
        }
        expect(source, route.url).not.toContain("authorizeSelfRoute");
        expect(source, route.url).not.toContain("getAdminSession");
      } else if (expected === "admin") {
        expect((source.match(/getAdminSession\(\)/g) ?? []).length, `${route.url}: one getAdminSession per handler`).toBe(route.methods.length);
        expect(source, route.url).not.toContain("authorizeCompanyRoute");
      } else if (expected === "cron") {
        expect(source, route.url).toContain("process.env.CRON_SECRET");
        expect(source, route.url).not.toContain("authorizeCompanyRoute");
      } else {
        expect((source.match(/externalGuard\(request, token/g) ?? []).length, `${route.url}: one externalGuard per handler`).toBe(route.methods.length);
        for (const forbidden of ["getMe", "useMe", "authorizeCompanyRoute", "authorizeSelfRoute", "cookies("]) expect(source, `${route.url} must not read a session`).not.toContain(forbidden);
      }
    }
  });

  test("every M06 id route resolves to Alpha's seed ids (the tenant matrix calls them as Beta); every company route is in the suspended-company matrix", () => {
    for (const route of m06Routes().filter((entry) => M06_ROUTES[entry.url] === "company")) {
      // tests/security/tenant-isolation.spec.ts runs "suspended company → 403" over every route classified company.
      expect(ROUTE_CLASSIFICATION[route.url], route.url).toBe("company");
      if (paramNames(route.url).length === 0) continue;
      // Beta's seed has one record per M06 type only (no partial requirement, no pending / sent order): Alpha's ids are
      // the ones tenant-isolation.spec.ts sends as every Beta role.
      expect(fillWithSeedIds(route.url, alpha), route.url).not.toMatch(/\[|\]/);
    }
  });

  test("every M06 construction route + method has a feature-off row; every body-validated mutating id route has an ID_BODIES row", () => {
    const flags = read("tests/api/m02-feature-flags.spec.ts");
    const block = flags.slice(flags.indexOf("const CONSTRUCTION_CALLS"), flags.indexOf('test.describe("construction feature off (Beta)"'));
    const featureOff = [...block.matchAll(/\["(GET|POST|PUT|PATCH|DELETE)",\s*[`"]([^`"]+)[`"]\]/g)].map((match) => ({ method: match[1], url: match[2].split("?")[0].replace(/\$\{[^}]+\}/g, "X") }));
    const hasFeatureOffRow = (method: string, url: string) => {
      const pattern = new RegExp(`^${url.replace(/\[[^\]]+\]/g, "[^/]+")}$`);
      return featureOff.some((row) => row.method === method && pattern.test(row.url));
    };
    const isolation = read("tests/security/tenant-isolation.spec.ts");
    const bodies = isolation.slice(isolation.indexOf("const ID_BODIES"), isolation.indexOf("const PORTAL_ONLY_ROLES"));
    const idBodies = new Set([...bodies.matchAll(/"(GET|POST|PUT|PATCH|DELETE) (\/api\/[^"]+)":/g)].map((match) => `${match[1]} ${match[2]}`));
    const missingFeatureOff: string[] = [];
    const missingBodies: string[] = [];
    for (const route of m06Routes().filter((entry) => M06_ROUTES[entry.url] === "company" && !NO_FEATURE.has(entry.url) && !EXPENSE_GUARDED.has(entry.url))) {
      const source = read(route.file);
      for (const method of route.methods) {
        if (!hasFeatureOffRow(method, route.url)) missingFeatureOff.push(`${method} ${route.url}`);
        const handler = handlerSource(source, method);
        const readsBody = /readJson\(request\)|request\.json\(\)/.test(handler);
        if (paramNames(route.url).length > 0 && method !== "GET" && method !== "DELETE" && readsBody && !idBodies.has(`${method} ${route.url}`)) missingBodies.push(`${method} ${route.url}`);
      }
    }
    expect(missingFeatureOff, "add rows to CONSTRUCTION_CALLS in tests/api/m02-feature-flags.spec.ts").toEqual([]);
    expect(missingBodies, "add rows to ID_BODIES in tests/security/tenant-isolation.spec.ts").toEqual([]);
  });

  test("findbyid-allowlist.json did not grow and the M06 libraries / worker never call findById", () => {
    const allowlist = JSON.parse(read("tests/security/findbyid-allowlist.json")) as Record<string, Record<string, number>>;
    const total = Object.values(allowlist).reduce((sum, counts) => sum + Object.values(counts).reduce((a, b) => a + b, 0), 0);
    // Baseline at the start of M06 (c811523): 16 files, 23 calls. It may only shrink.
    expect(Object.keys(allowlist).length).toBeLessThanOrEqual(16);
    expect(total).toBeLessThanOrEqual(23);
    const m06File = /material|purchase-order|project-media|project-thread|project-message|external-participant|company-usage|usage|chat|timeline|delivery-risk/;
    expect(Object.keys(allowlist).filter((file) => m06File.test(file))).toEqual([]);
    const files = [
      ...["lib/chat", "lib/media", "lib/materials", "lib/usage"].flatMap((dir) => listFiles(dir)),
      "lib/projects/access.ts",
      "lib/projects/financial-mask.ts",
      "lib/projects/timeline.ts",
      "lib/cron/delivery-risk-pass.ts",
      "lib/numbering/purchase-order.ts",
      "workers/project-media-worker.ts",
    ];
    const offenders = files.filter((file) => /\.(findById|findByIdAndUpdate|findByIdAndDelete)\s*\(/.test(read(file)));
    expect(offenders).toEqual([]);
  });
});

/** The source of one exported handler (from its export to the next export). */
function handlerSource(source: string, method: HttpMethod): string {
  const start = source.search(new RegExp(`export\\s+(async\\s+function|const)\\s+${method}\\b`));
  if (start < 0) return source;
  const next = source.slice(start + 1).search(/\nexport\s+(async\s+function|const)\s+(GET|POST|PUT|PATCH|DELETE)\b/);
  return next < 0 ? source.slice(start) : source.slice(start, start + 1 + next);
}

function listFiles(dir: string): string[] {
  const out: string[] = [];
  for (const name of readdirSync(path.join(process.cwd(), dir))) {
    const relative = `${dir}/${name}`;
    if (statSync(path.join(process.cwd(), relative)).isDirectory()) out.push(...listFiles(relative));
    else if (/\.(ts|tsx)$/.test(name)) out.push(relative);
  }
  return out;
}

// ── cross-company access with the feature on (Alpha → Beta) ─────────────────

const BETA_MARKERS = [
  beta.id,
  beta.name,
  "beta.test",
  ...beta.materials.all,
  beta.requirements.stocked,
  beta.purchaseOrders.draft,
  ...beta.media.all,
  beta.projects.inProgress,
  `companies/${beta.id}`,
];

async function expectNoBetaData(response: APIResponse, label: string) {
  expect(response.headers()["location"], `${label} redirected`).toBeUndefined();
  const text = await response.text();
  const leaked = BETA_MARKERS.filter((marker) => marker && text.includes(marker));
  expect(leaked, `${label} leaked Beta data: ${text}`).toEqual([]);
}

test.describe("cross-company access with the feature on (Alpha → Beta ids)", () => {
  test("every B3 / B4 / B5 id route answers 404 for Beta's records without Beta data", async ({ request }) => {
    const bProject = beta.projects.inProgress;
    const aProject = alpha.projects.inProgress;
    const material = beta.materials.cement;
    const requirement = beta.requirements.stocked;
    const order = beta.purchaseOrders.draft;
    const media = beta.media.before;
    const calls: Array<[method: "GET" | "POST" | "PATCH" | "DELETE", url: string, body?: unknown]> = [
      ["GET", `/api/materials/${material}`],
      ["PATCH", `/api/materials/${material}`, { name: "Cross-company rename" }],
      ["DELETE", `/api/materials/${material}`],
      ["GET", `/api/materials/${material}/movements`],
      ["POST", `/api/materials/${material}/adjust`, { quantity: 1, reason: "Cross-company" }],
      ["POST", `/api/materials/${material}/receive`, { quantity: 1 }],
      ["GET", `/api/projects/${bProject}/material-requirements`],
      ["POST", `/api/projects/${bProject}/material-requirements`, { materialId: alpha.materials.cement, requiredQty: 1 }],
      ["POST", `/api/projects/${bProject}/material-requirements/from-work-items`, { workItemIds: [beta.quoteProject.workItems[1]], ratios: [{ materialId: alpha.materials.cement, qtyPerUnit: 1 }] }],
      ["GET", `/api/projects/${bProject}/materials/overview`],
      ["GET", `/api/projects/${bProject}/media`],
      ["POST", `/api/projects/${bProject}/media`, { kind: "comment", comment: "Cross-company" }],
      ["POST", `/api/projects/${bProject}/media/presign`, { fileName: "a.jpg", mimeType: "image/jpeg", sizeBytes: 10, kind: "photo" }],
      ["GET", `/api/projects/${bProject}/timeline`],
      ["GET", `/api/purchase-orders/${order}`],
      ["PATCH", `/api/purchase-orders/${order}`, { notes: "Cross-company" }],
      ["DELETE", `/api/purchase-orders/${order}`],
      ["POST", `/api/purchase-orders/${order}/submit`],
      ["POST", `/api/purchase-orders/${order}/approve`],
      ["POST", `/api/purchase-orders/${order}/reject`, { reason: "Cross-company" }],
      ["POST", `/api/purchase-orders/${order}/cancel`, { reason: "Cross-company" }],
      ["POST", `/api/purchase-orders/${order}/send`, { recipients: ["cross@example.test"] }],
      ["GET", `/api/purchase-orders/${order}/pdf`],
      ["POST", `/api/purchase-orders/${order}/receipts`, { lines: [{ lineId: UNKNOWN_ID, quantity: 1 }] }],
      ["POST", `/api/purchase-orders/${order}/close-short`, { reason: "Cross-company" }],
    ];
    // Beta's requirement / media under Beta's project, then under Alpha's own project.
    for (const project of [bProject, aProject]) {
      calls.push(
        ["PATCH", `/api/projects/${project}/material-requirements/${requirement}`, { notes: "Cross-company" }],
        ["DELETE", `/api/projects/${project}/material-requirements/${requirement}`],
        ["POST", `/api/projects/${project}/material-requirements/${requirement}/reserve`, {}],
        ["POST", `/api/projects/${project}/material-requirements/${requirement}/release`, { quantity: 1 }],
        ["POST", `/api/projects/${project}/material-requirements/${requirement}/consume`, { quantity: 1 }],
        ["GET", `/api/projects/${project}/media/${media}`],
        ["PATCH", `/api/projects/${project}/media/${media}`, { title: "Cross-company" }],
        ["DELETE", `/api/projects/${project}/media/${media}`],
        ["GET", `/api/projects/${project}/media/${media}/file?variant=original`],
        ["POST", `/api/projects/${project}/media/${media}/reprocess`]
      );
    }
    for (const role of ["administrator", "manager", "technician"] as const) {
      for (const [method, url, body] of calls) {
        const response = await send(request, method, url, as(alpha, role), body);
        const label = `${role} ${method} ${url}`;
        // The technician lacks some rights on Alpha (purchase orders, materials:create…): 403 before any lookup.
        expect(role === "technician" ? [403, 404] : [404], `${label} → ${response.status()}`).toContain(response.status());
        await expectNoBetaData(response, label);
      }
    }
  });

  test("lists and filters never widen to Beta", async ({ request }) => {
    const urls = [
      "/api/materials?limit=100",
      `/api/materials?supplierId=${beta.suppliers[0]}&limit=100`,
      "/api/purchase-orders?limit=100",
      `/api/purchase-orders?supplierId=${beta.suppliers[0]}`,
      `/api/purchase-orders?projectId=${beta.projects.inProgress}`,
      `/api/projects/${alpha.projects.inProgress}/material-requirements?limit=100`,
      `/api/projects/${alpha.projects.inProgress}/materials/overview`,
      `/api/projects/${alpha.projects.inProgress}/media?limit=100`,
      `/api/projects/${alpha.projects.inProgress}/media?workItemId=${beta.quoteProject.workItems[1]}`,
      `/api/projects/${alpha.projects.inProgress}/timeline?limit=100`,
      "/api/settings/usage",
      "/api/sidebar/badges",
    ];
    for (const url of urls) {
      const response = await send(request, "GET", url, as(alpha));
      expect(response.status(), url).toBe(200);
      await expectNoBetaData(response, url);
    }
    for (const url of [`/api/materials?supplierId=${beta.suppliers[0]}`, `/api/purchase-orders?supplierId=${beta.suppliers[0]}`, `/api/projects/${alpha.projects.inProgress}/media?workItemId=${beta.quoteProject.workItems[1]}`]) {
      expect((await (await send(request, "GET", url, as(alpha))).json()).items, url).toEqual([]);
    }
    const usage = await (await send(request, "GET", `/api/settings/usage?companyId=${beta.id}`, as(alpha))).json();
    expect(usage.item.companyId).toBe(alpha.id);
  });
});

// ── own draft project: references, storage keys, presigned URLs, tokens, mass assignment ──

const ttlOf = (url: string) => {
  const parsed = new URL(url, "http://localhost");
  const amz = parsed.searchParams.get("X-Amz-Expires");
  if (amz !== null) return Number(amz);
  return Number(parsed.searchParams.get("expires")) - Math.floor(Date.now() / 1000);
};

function expectShortLived(url: string, label: string) {
  const ttl = ttlOf(url);
  expect(ttl, `${label}: ${url}`).toBeGreaterThan(0);
  expect(ttl, `${label}: ${url}`).toBeLessThanOrEqual(300);
}

async function expectShortRedirect(response: APIResponse, label: string) {
  expect(response.status(), `${label}: ${await response.text()}`).toBe(302);
  expectShortLived(response.headers()["location"] ?? "", label);
}

test.describe("own draft project", () => {
  test.describe.configure({ mode: "serial" });
  const admin = () => as(alpha);
  const manager = () => as(alpha, "manager");
  const technician = () => as(alpha, "technician");
  let projectId = "";
  let otherProjectId = "";
  let materialId = "";
  let threadId = "";
  let otherThreadId = "";
  const fixture = readFileSync(path.join(process.cwd(), "tests", "fixtures", "images", "sample.jpg"));

  async function total(request: APIRequestContext, url: string, headers = admin()): Promise<number> {
    const response = await send(request, "GET", url, headers);
    expect(response.status(), url).toBe(200);
    const body = await response.json();
    return body.pagination?.total ?? body.items.length;
  }

  async function uploadMedia(request: APIRequestContext, project = projectId) {
    const signed = await send(request, "POST", `/api/projects/${project}/media/presign`, manager(), { fileName: "site.jpg", mimeType: "image/jpeg", sizeBytes: fixture.length, kind: "photo" });
    expect(signed.status(), await signed.text()).toBe(200);
    const item = (await signed.json()).item as { uploadUrl: string; storageKey: string; mediaDraftToken: string; expiresIn: number };
    expect((await request.put(item.uploadUrl, { data: fixture, headers: { "content-type": "image/jpeg" } })).status()).toBeLessThan(300);
    return item;
  }

  async function uploadChat(request: APIRequestContext, thread = threadId) {
    const signed = await send(request, "POST", `/api/projects/${projectId}/threads/${thread}/upload-presign`, manager(), { fileName: "plan.pdf", mimeType: "application/pdf", size: 24 });
    expect(signed.status(), await signed.text()).toBe(200);
    const item = (await signed.json()).item as { uploadUrl: string; storageKey: string; expiresIn: number };
    expect((await request.put(item.uploadUrl, { data: Buffer.from("%PDF-1.4\n% T4 m06\n%%EOF\n"), headers: { "content-type": "application/pdf" } })).status()).toBeLessThan(300);
    return item;
  }

  test.beforeAll(async ({ request }) => {
    for (const target of ["main", "other"] as const) {
      const response = await send(request, "POST", "/api/projects", admin(), { name: `T4 m06 ${target} ${randomUUID()}`, clientId: alpha.clients[0], teamUserIds: [alpha.users.technician!.id] });
      expect(response.status(), await response.text()).toBe(201);
      if (target === "main") projectId = (await response.json()).item._id;
      else otherProjectId = (await response.json()).item._id;
    }
    const material = await send(request, "POST", "/api/materials", admin(), { name: `T4 m06 ${randomUUID()}`, unit: "u", purchasePriceExclTax: 0 });
    expect(material.status()).toBe(201);
    materialId = (await material.json()).item._id;
    expect((await send(request, "POST", `/api/materials/${materialId}/receive`, admin(), { quantity: 10 })).status()).toBe(201);
    for (const slot of ["main", "other"] as const) {
      const thread = await send(request, "POST", `/api/projects/${projectId}/threads`, manager(), { title: `T4 ${slot}`, visibility: "internal" });
      expect(thread.status(), await thread.text()).toBe(201);
      if (slot === "main") threadId = (await thread.json()).item._id;
      else otherThreadId = (await thread.json()).item._id;
    }
  });

  test.afterAll(async ({ request }) => {
    for (const project of [projectId, otherProjectId]) {
      const listed = await (await send(request, "GET", `/api/projects/${project}/material-requirements?limit=100`, admin())).json();
      for (const row of listed.items ?? []) await send(request, "DELETE", `/api/projects/${project}/material-requirements/${row._id}`, admin());
    }
    const current = await (await send(request, "GET", `/api/materials/${materialId}`, admin())).json();
    if (current.item?.stockOnHand) await send(request, "POST", `/api/materials/${materialId}/adjust`, admin(), { quantity: -current.item.stockOnHand, reason: "T4 cleanup" });
    expect((await send(request, "DELETE", `/api/materials/${materialId}`, admin())).status()).toBe(200);
    for (const project of [projectId, otherProjectId]) expect((await send(request, "DELETE", `/api/projects/${project}`, admin())).status()).toBe(200);
  });

  test("body references to Beta's records → 400 with the field, nothing created", async ({ request }) => {
    const name = `T4 ref ${randomUUID()}`;
    for (const [body, field] of [
      [{ name, unit: "u", defaultSupplierId: beta.suppliers[0] }, "defaultSupplierId"],
      [{ name, unit: "u", catalogueItemId: beta.catalogueItems[0] }, "catalogueItemId"],
    ] as const) {
      await expectValidationError(await send(request, "POST", "/api/materials", admin(), body), field);
      await expectValidationError(await send(request, "PATCH", `/api/materials/${materialId}`, admin(), { [field]: body[field] }), field);
    }
    expect(await total(request, `/api/materials?search=${encodeURIComponent(name)}`)).toBe(0);

    const requirements = `/api/projects/${projectId}/material-requirements`;
    const before = await total(request, requirements);
    await expectValidationError(await send(request, "POST", requirements, admin(), { materialId: beta.materials.cement, requiredQty: 1 }), "materialId");
    await expectValidationError(await send(request, "POST", requirements, admin(), { materialId, requiredQty: 1, workItemId: beta.quoteProject.workItems[1] }), "workItemId");
    await expectValidationError(await send(request, "POST", `${requirements}/from-work-items`, admin(), { workItemIds: [beta.quoteProject.workItems[1]], ratios: [{ materialId, qtyPerUnit: 1 }] }), "workItemIds.0");
    expect(await total(request, requirements)).toBe(before);

    const requirement = await send(request, "POST", requirements, admin(), { materialId, requiredQty: 2 });
    expect(requirement.status()).toBe(201);
    const requirementId = (await requirement.json()).item._id as string;
    await expectValidationError(await send(request, "PATCH", `${requirements}/${requirementId}`, admin(), { workItemId: beta.quoteProject.workItems[1] }), "workItemId");
    const movements = await total(request, `/api/materials/${materialId}/movements`);
    await expectValidationError(await send(request, "POST", `${requirements}/${requirementId}/consume`, technician(), { quantity: 1, mediaId: beta.media.before }), "mediaId");
    expect(await total(request, `/api/materials/${materialId}/movements`)).toBe(movements);

    const orders = `/api/purchase-orders?projectId=${projectId}`;
    const ordersBefore = await total(request, orders);
    const line = { materialId, quantity: 1 };
    for (const [body, field] of [
      [{ supplierId: beta.suppliers[0], projectId, lines: [line] }, "supplierId"],
      [{ supplierId: alpha.suppliers[0], projectId: beta.projects.inProgress, lines: [line] }, "projectId"],
      [{ supplierId: alpha.suppliers[0], projectId, lines: [{ materialId: beta.materials.cement, quantity: 1 }] }, "lines.0.materialId"],
      [{ supplierId: alpha.suppliers[0], projectId, lines: [{ ...line, requirementId: beta.requirements.stocked }] }, "lines.0.requirementId"],
    ] as const) {
      await expectValidationError(await send(request, "POST", "/api/purchase-orders", manager(), body), field);
    }
    await expectValidationError(await send(request, "POST", "/api/purchase-orders/from-shortages", manager(), { projectId, requirementIds: [beta.requirements.stocked] }), "requirementIds.0");
    await expectValidationError(await send(request, "POST", "/api/purchase-orders/from-shortages", manager(), { projectId: beta.projects.inProgress }), "projectId");
    expect(await total(request, orders)).toBe(ordersBefore);
    // The seeded sent order is only read: a Beta delivery note is refused before anything is recorded.
    const sentBefore = (await (await send(request, "GET", `/api/purchase-orders/${alpha.purchaseOrders.sent}`, admin())).json()).item;
    await expectValidationError(
      await send(request, "POST", `/api/purchase-orders/${alpha.purchaseOrders.sent}/receipts`, admin(), { lines: [{ lineId: alpha.purchaseOrders.sentLine, quantity: 1 }], deliveryNoteMediaId: beta.media.before }),
      "deliveryNoteMediaId"
    );
    const sentAfter = (await (await send(request, "GET", `/api/purchase-orders/${alpha.purchaseOrders.sent}`, admin())).json()).item;
    expect({ status: sentAfter.status, receipts: sentAfter.receipts.length, lines: sentAfter.lines }).toEqual({ status: sentBefore.status, receipts: sentBefore.receipts.length, lines: sentBefore.lines });

    const mediaBefore = await total(request, `/api/projects/${projectId}/media`);
    await expectValidationError(await send(request, "POST", `/api/projects/${projectId}/media`, manager(), { kind: "comment", comment: "x", workItemId: beta.quoteProject.workItems[1] }), "workItemId");
    expect(await total(request, `/api/projects/${projectId}/media`)).toBe(mediaBefore);

    const threads = `/api/projects/${projectId}/threads?limit=100&includeArchived=1`;
    const threadsBefore = await total(request, threads);
    await expectValidationError(await send(request, "POST", `/api/projects/${projectId}/threads`, manager(), { title: "x", visibility: "internal", memberUserIds: [beta.users.manager!.id] }), "memberUserIds");
    await expectValidationError(await send(request, "POST", `/api/projects/${projectId}/threads`, manager(), { title: "x", visibility: "external", externalParticipantIds: [beta.chat.participant] }), "externalParticipantIds");
    await expectValidationError(await send(request, "PATCH", `/api/projects/${projectId}/threads/${threadId}`, manager(), { memberUserIds: [beta.users.manager!.id] }), "memberUserIds");
    expect(await total(request, threads)).toBe(threadsBefore);
    const messages = `/api/projects/${projectId}/threads/${threadId}/messages?limit=100`;
    const messagesBefore = (await (await send(request, "GET", messages, manager())).json()).items.length;
    await expectValidationError(await send(request, "POST", `/api/projects/${projectId}/threads/${threadId}/messages`, manager(), { body: "x", mediaIds: [beta.media.before] }), "mediaIds");
    expect((await (await send(request, "GET", messages, manager())).json()).items.length).toBe(messagesBefore);

    const participants = `/api/projects/${projectId}/external-participants`;
    const participantsBefore = await total(request, participants);
    await expectValidationError(await send(request, "POST", participants, manager(), { role: "customer", name: "x", email: "x@example.test", clientId: beta.clients[0] }), "clientId");
    await expectValidationError(await send(request, "POST", participants, manager(), { role: "supplier", name: "x", email: "x@example.test", supplierId: beta.suppliers[0] }), "supplierId");
    expect(await total(request, participants)).toBe(participantsBefore);
  });

  test("storage keys of another company, project, thread or area are refused; documents refuse M06 keys; presign stays in the caller's scope", async ({ request }) => {
    const signed = await uploadMedia(request);
    const uuid = randomUUID();
    const mediaKeys = [
      `companies/${beta.id}/media/${beta.projects.inProgress}/${uuid}/original.jpg`,
      `companies/${alpha.id}/media/${otherProjectId}/${uuid}/original.jpg`,
      `companies/${alpha.id}/chat/${threadId}/${uuid}-plan.pdf`,
      `companies/${alpha.id}/documents/2026/11/${uuid}-plan.pdf`,
      `companies/${alpha.id}/media/${projectId}/../../../${beta.id}/media/${beta.projects.inProgress}/${uuid}/original.jpg`,
      `/companies/${alpha.id}/media/${projectId}/${uuid}/original.jpg`,
      `companies/${alpha.id}/media/${projectId}/${uuid}/display.jpg`,
    ];
    for (const storageKey of mediaKeys) {
      await expectValidationError(await send(request, "POST", `/api/projects/${projectId}/media`, manager(), { kind: "photo", storageKey, mediaDraftToken: signed.mediaDraftToken }), "storageKey");
    }
    // The draft token is bound to its project: the right key under another project → 404 / 400, never attached there.
    const elsewhere = await send(request, "POST", `/api/projects/${otherProjectId}/media`, manager(), { kind: "photo", storageKey: signed.storageKey, mediaDraftToken: signed.mediaDraftToken });
    await expectValidationError(elsewhere, "storageKey");

    const chat = await uploadChat(request);
    const chatKeys = [
      `companies/${beta.id}/chat/${threadId}/${uuid}-plan.pdf`,
      chat.storageKey.replace(threadId, otherThreadId),
      `companies/${alpha.id}/chat/${otherThreadId}/${uuid}-plan.pdf`,
      signed.storageKey,
      `companies/${alpha.id}/chat/${threadId}/../${otherThreadId}/${uuid}-plan.pdf`,
      `/${chat.storageKey}`,
    ];
    for (const storageKey of chatKeys) {
      const response = await send(request, "POST", `/api/projects/${projectId}/threads/${threadId}/messages`, manager(), { kind: "file", body: "", attachments: [{ storageKey, originalName: "plan.pdf", mimeType: "application/pdf" }] });
      await expectValidationError(response, "attachments.0.storageKey");
    }
    // The chat key of thread A cannot be attached in thread B.
    await expectValidationError(
      await send(request, "POST", `/api/projects/${projectId}/threads/${otherThreadId}/messages`, manager(), { kind: "file", body: "", attachments: [{ storageKey: chat.storageKey, originalName: "plan.pdf", mimeType: "application/pdf" }] }),
      "attachments.0.storageKey"
    );

    // Documents keep their own area: real M06 objects are refused there.
    for (const storageKey of [signed.storageKey, chat.storageKey]) {
      expect((await send(request, "POST", "/api/documents", admin(), { storageKey, name: "M06 key in documents" })).status(), storageKey).toBe(400);
      expect((await send(request, "POST", `/api/documents/${alpha.documents.sitePlan}/versions`, admin(), { storageKey })).status(), storageKey).toBe(400);
    }

    // Forged scope in presign bodies is ignored.
    const forged = { companyId: beta.id, projectId: beta.projects.inProgress, threadId: beta.chat.internalThread, storageKey: `companies/${beta.id}/x` };
    const media = await send(request, "POST", `/api/projects/${projectId}/media/presign`, manager(), { fileName: "a.jpg", mimeType: "image/jpeg", sizeBytes: 10, kind: "photo", ...forged });
    expect((await media.json()).item.storageKey.startsWith(`companies/${alpha.id}/media/${projectId}/`)).toBe(true);
    const chatSigned = await send(request, "POST", `/api/projects/${projectId}/threads/${threadId}/upload-presign`, manager(), { fileName: "a.pdf", mimeType: "application/pdf", size: 10, ...forged });
    expect((await chatSigned.json()).item.storageKey.startsWith(`companies/${alpha.id}/chat/${threadId}/`)).toBe(true);
  });

  test("every presigned URL (upload and 302 download) expires within 300 s", async ({ request }) => {
    const signed = await uploadMedia(request);
    expect(signed.expiresIn).toBeLessThanOrEqual(300);
    expectShortLived(signed.uploadUrl, "media upload");
    for (const variant of ["original", "display", "thumb"]) {
      await expectShortRedirect(await send(request, "GET", `/api/projects/${alpha.projects.inProgress}/media/${alpha.media.before}/file?variant=${variant}`, as(alpha, "read_only")), `media ${variant}`);
    }
    await expectShortRedirect(await send(request, "GET", `/api/purchase-orders/${alpha.purchaseOrders.sent}/pdf`, as(alpha, "secretary")), "purchase-order pdf");

    const chat = await uploadChat(request);
    expect(chat.expiresIn).toBeLessThanOrEqual(300);
    expectShortLived(chat.uploadUrl, "chat upload");
    const posted = await send(request, "POST", `/api/projects/${projectId}/threads/${threadId}/messages`, manager(), { kind: "file", body: "", attachments: [{ storageKey: chat.storageKey, originalName: "plan.pdf", mimeType: "application/pdf" }] });
    expect(posted.status(), await posted.text()).toBe(201);
    const message = (await posted.json()).item as { _id: string; attachments: Array<{ url: string }> };
    await expectShortRedirect(await send(request, "GET", message.attachments[0].url, technician()), "chat attachment");

    const guest = await send(request, "POST", `/api/projects/${projectId}/external-participants`, manager(), { role: "customer", name: "T4 URL guest", email: `t4-url-${randomUUID()}@guest.test` });
    expect(guest.status()).toBe(201);
    const guestBody = await guest.json();
    const token = String(guestBody.inviteUrl).split("/external/")[1];
    const external = await send(request, "POST", `/api/projects/${projectId}/threads`, manager(), { title: "T4 external", visibility: "external", externalParticipantIds: [guestBody.item._id] });
    const externalThread = (await external.json()).item._id as string;
    const extSigned = await send(request, "POST", `/api/external/${token}/threads/${externalThread}/upload-presign`, {}, { fileName: "x.pdf", mimeType: "application/pdf", size: 10 });
    expect(extSigned.status()).toBe(200);
    const ext = (await extSigned.json()).item as { uploadUrl: string; storageKey: string; expiresIn: number };
    expect(ext.expiresIn).toBeLessThanOrEqual(300);
    expectShortLived(ext.uploadUrl, "external upload");
    expect((await request.put(ext.uploadUrl, { data: Buffer.from("%PDF-1.4\n%%EOF\n"), headers: { "content-type": "application/pdf" } })).status()).toBeLessThan(300);
    const extPost = await send(request, "POST", `/api/external/${token}/threads/${externalThread}/messages`, { "x-forwarded-for": `198.18.77.${1 + (Date.now() % 250)}` }, { kind: "file", body: "", attachments: [{ storageKey: ext.storageKey, originalName: "x.pdf", mimeType: "application/pdf" }] });
    expect(extPost.status(), await extPost.text()).toBe(201);
    await expectShortRedirect(await send(request, "GET", `/api/external/${token}/files/${(await extPost.json()).item._id}/0`), "external file");
    await expectShortRedirect(await send(request, "GET", `/api/external/${alpha.chat.participantToken}/media/${alpha.media.shared}`), "external shared media");
  });

  test("public tokens: 32 random bytes, never echoed (raw or hashed), only the SHA-256 stored; near-miss tokens → 404", async ({ request }) => {
    const created = await send(request, "POST", `/api/projects/${projectId}/external-participants`, manager(), { role: "architect", name: "T4 token guest", email: `t4-token-${randomUUID()}@guest.test` });
    expect(created.status()).toBe(201);
    const body = await created.json();
    const participantId = body.item._id as string;
    const token = String(body.inviteUrl).split("/external/")[1];
    expect(token).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(Buffer.from(token, "base64url")).toHaveLength(32);
    const hashHex = createHash("sha256").update(token, "utf8").digest("hex");
    const hashB64 = createHash("sha256").update(token, "utf8").digest("base64url");
    // Only the invite (create / renew) carries the raw token, inside inviteUrl; nothing ever carries its hash.
    expect(JSON.stringify(body.item)).not.toContain(token);
    const thread = await send(request, "POST", `/api/projects/${projectId}/threads`, manager(), { title: "T4 tokens", visibility: "external", externalParticipantIds: [participantId] });
    const threadIdOfGuest = (await thread.json()).item._id as string;
    const responses = [
      await created.text(),
      await (await send(request, "GET", `/api/projects/${projectId}/external-participants?limit=100`, manager())).text(),
      await (await send(request, "PATCH", `/api/projects/${projectId}/external-participants/${participantId}`, manager(), { permissions: { canUpload: false } })).text(),
      await (await send(request, "GET", `/api/projects/${projectId}/threads/${threadIdOfGuest}`, manager())).text(),
      await (await send(request, "GET", `/api/external/${token}`)).text(),
      await (await send(request, "GET", `/api/projects/${projectId}/timeline?limit=100`, manager())).text(),
    ];
    for (const [index, text] of responses.entries()) {
      for (const secret of [hashHex, hashB64, "tokenHash"]) expect(text, `response ${index} leaked ${secret}`).not.toContain(secret);
      if (index > 0) expect(text, `response ${index} leaked the raw token`).not.toContain(token);
    }

    const flip = (value: string, at: number) => value.slice(0, at) + (value[at] === "A" ? "B" : "A") + value.slice(at + 1);
    for (const wrong of [hashHex, hashB64, flip(token, 0), flip(token, 42), token.slice(0, 42), `${token}A`, token.toUpperCase() === token ? token.toLowerCase() : token.toUpperCase(), randomBytes(32).toString("base64url")]) {
      for (const url of [`/api/external/${wrong}`, `/api/external/${wrong}/threads/${threadIdOfGuest}/messages`]) {
        const response = await send(request, "GET", url);
        expect(response.status(), url).toBe(404);
        expect((await response.json()).message).toBe("__i18n__:external.linkInvalid");
      }
    }
    expect((await send(request, "GET", `/api/external/${token}`)).status()).toBe(200);

    // Storage: the model has the hash and no raw token field; the token library hashes with SHA-256 over 32 random bytes.
    const model = read("db/models/ExternalParticipant.ts");
    expect(model).toMatch(/tokenHash:\s*\{\s*type:\s*String,\s*required:\s*true/);
    expect(model).not.toMatch(/^\s*token:\s*\{/m);
    const library = read("lib/chat/token.ts");
    expect(library).toContain("randomBytes(EXTERNAL_TOKEN_BYTES)");
    expect(library).toContain("EXTERNAL_TOKEN_BYTES = 32");
    expect(library).toContain('createHash("sha256")');
  });

  test("mass assignment: materials, requirements and purchase orders ignore owner / status / cache / total fields", async ({ request }) => {
    const forgedOwner = { companyId: beta.id, _id: UNKNOWN_ID, deletedAt: "2026-01-01T00:00:00.000Z", createdBy: beta.users.manager!.id, updatedBy: beta.users.manager!.id };
    const name = `T4 mass ${randomUUID()}`;
    const created = await send(request, "POST", "/api/materials", admin(), { name, unit: "u", purchasePriceExclTax: 0, stockOnHand: 99, stockReserved: 9, available: 90, lowStock: false, ...forgedOwner });
    expect(created.status(), await created.text()).toBe(201);
    const material = (await created.json()).item;
    expect(material._id).not.toBe(UNKNOWN_ID);
    const patched = await send(request, "PATCH", `/api/materials/${material._id}`, admin(), { description: "ok", stockOnHand: 50, stockReserved: 5, ...forgedOwner });
    await expectStatus(patched, 200);
    const stored = (await (await send(request, "GET", `/api/materials/${material._id}`, admin())).json()).item;
    expect(stored).toMatchObject({ _id: material._id, name, description: "ok", stockOnHand: 0, stockReserved: 0, available: 0 });
    expect(await total(request, `/api/materials?search=${encodeURIComponent(name)}`)).toBe(1);
    await expectStatus(await send(request, "DELETE", `/api/materials/${material._id}`, admin()), 200);

    const requirements = `/api/projects/${projectId}/material-requirements`;
    const requirement = await send(request, "POST", requirements, admin(), {
      materialId,
      requiredQty: 3,
      reservedQty: 3,
      orderedQty: 3,
      receivedQty: 3,
      consumedQty: 3,
      status: "consumed",
      projectId: alpha.projects.inProgress,
      ...forgedOwner,
    });
    expect(requirement.status(), await requirement.text()).toBe(201);
    const requirementId = (await requirement.json()).item._id as string;
    const repatched = await send(request, "PATCH", `${requirements}/${requirementId}`, admin(), { notes: "ok", materialId: alpha.materials.cement, status: "cancelled", reservedQty: 1, consumedQty: 2, projectId: otherProjectId, ...forgedOwner });
    await expectStatus(repatched, 200);
    const row = ((await (await send(request, "GET", `${requirements}?limit=100`, admin())).json()).items as Array<Record<string, unknown>>).find((item) => item._id === requirementId);
    expect(row).toMatchObject({ projectId, materialId, requiredQty: 3, reservedQty: 0, orderedQty: 0, receivedQty: 0, consumedQty: 0, status: "open", notes: "ok" });
    expect(((await (await send(request, "GET", `/api/projects/${otherProjectId}/material-requirements`, admin())).json()).items as unknown[]).length).toBe(0);

    const order = await send(request, "POST", "/api/purchase-orders", manager(), {
      supplierId: alpha.suppliers[0],
      projectId,
      lines: [{ materialId, quantity: 2, unitPriceExclTax: 1.5, receivedQty: 2, totalExclTax: 999, _id: UNKNOWN_ID }],
      status: "approved",
      number: "BC-1999-999",
      requestedBy: alpha.users.administrator!.id,
      submittedBy: alpha.users.administrator!.id,
      approvedBy: alpha.users.administrator!.id,
      approvedAt: "2026-01-01T00:00:00.000Z",
      sentAt: "2026-01-01T00:00:00.000Z",
      sentTo: ["forged@example.test"],
      receipts: [{ lines: [] }],
      riskFlags: ["overdue"],
      totalExclTax: 1,
      totalVat: 1,
      totalInclTax: 1,
      pdf: { storageKey: `companies/${beta.id}/purchase-orders/x.pdf` },
      ...forgedOwner,
    });
    expect(order.status(), await order.text()).toBe(201);
    const po = (await order.json()).item;
    try {
      const fetched = (await (await send(request, "GET", `/api/purchase-orders/${po._id}`, admin())).json()).item;
      expect(fetched).toMatchObject({ status: "draft", requestedBy: { _id: alpha.users.manager!.id }, submittedBy: null, approvedBy: null, approvedAt: null, sentAt: null, sentTo: [], receipts: [], riskFlags: [], hasPdf: false, totalExclTax: 3, totalInclTax: 3.51 });
      expect(fetched.number).not.toBe("BC-1999-999");
      expect(fetched.lines).toEqual([expect.objectContaining({ quantity: 2, receivedQty: 0, unitPriceExclTax: 1.5, totalExclTax: 3 })]);
      expect(fetched.lines[0]._id).not.toBe(UNKNOWN_ID);
      const edited = await send(request, "PATCH", `/api/purchase-orders/${po._id}`, manager(), { notes: "ok", status: "sent", approvedBy: alpha.users.administrator!.id, number: "BC-1999-998", totalExclTax: 5, ...forgedOwner });
      await expectStatus(edited, 200);
      expect((await edited.json()).item).toMatchObject({ _id: po._id, number: fetched.number, status: "draft", approvedBy: null, totalExclTax: 3, notes: "ok" });

      // Receipt bodies cannot carry the receiver, the date or the status.
      await expectStatus(await send(request, "POST", `/api/purchase-orders/${po._id}/submit`, manager()), 200);
      await expectStatus(await send(request, "POST", `/api/purchase-orders/${po._id}/approve`, admin(), { approvedBy: beta.users.manager!.id, status: "received" }), 200);
      await expectStatus(await send(request, "POST", `/api/purchase-orders/${po._id}/send`, admin(), { recipients: ["achats@example.test"] }), 200);
      const received = await send(request, "POST", `/api/purchase-orders/${po._id}/receipts`, admin(), {
        lines: [{ lineId: fetched.lines[0]._id, quantity: 1, receivedQty: 2 }],
        receivedBy: beta.users.manager!.id,
        receivedAt: "2000-01-01T00:00:00.000Z",
        status: "received",
      });
      await expectStatus(received, 201);
      const after = (await received.json()).item;
      expect(after).toMatchObject({ status: "partially_received", approvedBy: { _id: alpha.users.administrator!.id }, lines: [{ receivedQty: 1 }] });
      expect(after.receipts).toEqual([expect.objectContaining({ receivedBy: expect.objectContaining({ _id: alpha.users.administrator!.id }), lines: [{ lineId: fetched.lines[0]._id, quantity: 1 }] })]);
      expect(Date.parse(after.receipts[0].receivedAt)).toBeGreaterThan(Date.now() - 5 * 60_000);
      await expectStatus(await send(request, "POST", `/api/purchase-orders/${po._id}/close-short`, admin(), { reason: "T4 cleanup" }), 200);
    } finally {
      const status = (await (await send(request, "GET", `/api/purchase-orders/${po._id}`, admin())).json()).item.status as string;
      if (status === "draft") await send(request, "DELETE", `/api/purchase-orders/${po._id}`, admin());
      else if (["pending_approval", "approved", "sent"].includes(status)) await send(request, "POST", `/api/purchase-orders/${po._id}/cancel`, admin(), { reason: "T4 cleanup" });
    }
  });

  test("mass assignment: media, threads, messages and participants ignore owner / processing / read / token fields", async ({ request }) => {
    const forgedOwner = { companyId: beta.id, _id: UNKNOWN_ID, deletedAt: "2026-01-01T00:00:00.000Z", projectId: otherProjectId };
    const comment = await send(request, "POST", `/api/projects/${projectId}/media`, technician(), {
      kind: "comment",
      comment: "Mass assignment",
      processingStatus: "failed",
      processingError: "forged",
      uploadedBy: alpha.users.administrator!.id,
      sharedExternally: true,
      original: { storageKey: `companies/${beta.id}/media/x/original.jpg` },
      thumbnail: { storageKey: `companies/${beta.id}/media/x/thumb.jpg` },
      linkedAmendmentId: UNKNOWN_ID,
      ...forgedOwner,
    });
    expect(comment.status(), await comment.text()).toBe(201);
    const mediaId = (await comment.json()).item._id as string;
    expect(mediaId).not.toBe(UNKNOWN_ID);
    const mediaPatch = await send(request, "PATCH", `/api/projects/${projectId}/media/${mediaId}`, technician(), { title: "ok", processingStatus: "failed", uploadedBy: alpha.users.administrator!.id, file: { checksum: "0" }, ...forgedOwner });
    await expectStatus(mediaPatch, 200);
    const media = (await (await send(request, "GET", `/api/projects/${projectId}/media/${mediaId}`, manager())).json()).item;
    expect(media).toMatchObject({ _id: mediaId, projectId, title: "ok", processingStatus: "ready", processingError: null, uploadedBy: { _id: alpha.users.technician!.id }, sharedExternally: false, file: null, hasThumbnail: false, linkedAmendmentId: null });
    expect(await total(request, `/api/projects/${otherProjectId}/media`)).toBe(0);

    const thread = await send(request, "POST", `/api/projects/${projectId}/threads`, technician(), { title: "Mass thread", visibility: "internal", createdBy: alpha.users.administrator!.id, archivedAt: "2026-01-01T00:00:00.000Z", lastMessageAt: "2030-01-01T00:00:00.000Z", ...forgedOwner });
    expect(thread.status(), await thread.text()).toBe(201);
    const threadItem = (await thread.json()).item;
    expect(threadItem).toMatchObject({ projectId, createdBy: alpha.users.technician!.id, archivedAt: null });
    // lastMessageAt starts at the creation time (list order), never at a value from the body.
    expect(Math.abs(Date.parse(threadItem.lastMessageAt) - Date.now())).toBeLessThan(5 * 60_000);

    const posted = await send(request, "POST", `/api/projects/${projectId}/threads/${threadItem._id}/messages`, technician(), {
      body: "Mass message",
      readBy: [{ userId: alpha.users.manager!.id, at: "2026-01-01T00:00:00.000Z" }],
      transcript: { status: "ready", text: "forged transcript" },
      editedAt: "2026-01-01T00:00:00.000Z",
      threadId: otherThreadId,
      author: { type: "system", userId: alpha.users.administrator!.id, displayName: "Forged" },
      ...forgedOwner,
    });
    expect(posted.status(), await posted.text()).toBe(201);
    const message = (await posted.json()).item;
    expect(message).toMatchObject({ threadId: threadItem._id, author: { type: "user", userId: alpha.users.technician!.id }, transcript: { status: "none", text: null }, editedAt: null, kind: "text" });
    const managerView = (await (await send(request, "GET", `/api/projects/${projectId}/threads/${threadItem._id}`, manager())).json()).item;
    expect(managerView.unreadCount, "a forged readBy must not mark the message read for the manager").toBe(1);
    const otherThread = (await (await send(request, "GET", `/api/projects/${projectId}/threads/${otherThreadId}/messages?limit=100`, manager())).json()).items as Array<{ _id: string }>;
    expect(otherThread.map((row) => row._id)).not.toContain(message._id);
    const edited = await send(request, "PATCH", `/api/projects/${projectId}/threads/${threadItem._id}/messages/${message._id}`, technician(), { body: "Edited", author: { type: "system" }, transcript: { status: "ready", text: "x" }, deletedAt: "2026-01-01T00:00:00.000Z", readBy: [] });
    await expectStatus(edited, 200);
    expect((await edited.json()).item).toMatchObject({ _id: message._id, body: "Edited", author: { type: "user", userId: alpha.users.technician!.id }, transcript: { status: "none" } });
    const listed = (await (await send(request, "GET", `/api/projects/${projectId}/threads/${threadItem._id}/messages`, manager())).json()).items as Array<{ _id: string; body: string }>;
    expect(listed.find((row) => row._id === message._id)?.body).toBe("Edited");

    const guest = await send(request, "POST", `/api/projects/${projectId}/external-participants`, manager(), {
      role: "customer",
      name: "Mass guest",
      email: `t4-mass-${randomUUID()}@guest.test`,
      status: "revoked",
      tokenHash: "f".repeat(64),
      tokenExpiresAt: "2099-01-01T00:00:00.000Z",
      revokedAt: null,
      lastSeenAt: "2026-01-01T00:00:00.000Z",
      invitedBy: alpha.users.administrator!.id,
      ...forgedOwner,
    });
    expect(guest.status(), await guest.text()).toBe(201);
    const participant = (await guest.json()).item;
    expect(participant).toMatchObject({ projectId, status: "active", lastSeenAt: null, invitedBy: alpha.users.manager!.id });
    expect(Date.parse(participant.tokenExpiresAt)).toBeLessThan(Date.now() + 91 * 86_400_000);
    const guestPatch = await send(request, "PATCH", `/api/projects/${projectId}/external-participants/${participant._id}`, manager(), { permissions: { canPost: false }, tokenHash: "0".repeat(64), tokenExpiresAt: "2099-01-01T00:00:00.000Z", revokedAt: "2026-01-01T00:00:00.000Z", status: "revoked", ...forgedOwner });
    await expectStatus(guestPatch, 200);
    expect((await guestPatch.json()).item).toMatchObject({ _id: participant._id, status: "active", revokedAt: null, tokenExpiresAt: participant.tokenExpiresAt, permissions: { canPost: false } });
    expect(await total(request, `/api/projects/${otherProjectId}/external-participants`)).toBe(0);
  });
});

// ── injection ────────────────────────────────────────────────────────────────

test.describe("injection", () => {
  test("Mongo operators in typed query params → 400 with the field; bracket keys are ignored; search is literal", async ({ request }) => {
    const P = alpha.projects.inProgress;
    const operator = encodeURIComponent('{"$gt":""}');
    const cases: Array<[url: string, field: string]> = [
      [`/api/materials?supplierId=${operator}`, "supplierId"],
      [`/api/materials?lowStock=${operator}`, "lowStock"],
      [`/api/materials/${alpha.materials.cement}/movements?type=${operator}`, "type"],
      [`/api/projects/${P}/material-requirements?status=${operator}`, "status"],
      [`/api/purchase-orders?status=${operator}`, "status"],
      [`/api/purchase-orders?projectId=${operator}`, "projectId"],
      [`/api/projects/${P}/media?phase=${operator}`, "phase"],
      [`/api/projects/${P}/media?category=${operator}`, "category"],
      [`/api/projects/${P}/media?kind=${operator}`, "kind"],
      [`/api/projects/${P}/media?workItemId=${operator}`, "workItemId"],
      [`/api/projects/${P}/media?from=${operator}`, "from"],
      [`/api/projects/${P}/media/${alpha.media.before}/file?variant=${operator}`, "variant"],
      [`/api/projects/${P}/timeline?cursor=${operator}`, "cursor"],
      [`/api/projects/${P}/threads?visibility=${operator}`, "visibility"],
      [`/api/projects/${P}/threads/${alpha.chat.internalThread}/messages?before=${operator}`, "before"],
      [`/api/projects/${P}/external-participants?limit=${operator}`, "limit"],
    ];
    for (const [url, field] of cases) await expectValidationError(await send(request, "GET", url, as(alpha)), field);

    // qs-style bracket keys are not parsed into operators: they are dropped, the plain filter still applies.
    const name = `T4 injection ${randomUUID()}`;
    const created = await send(request, "POST", "/api/materials", as(alpha), { name, unit: "u", purchasePriceExclTax: 0 });
    expect(created.status()).toBe(201);
    const materialId = (await created.json()).item._id as string;
    try {
      for (const extra of ["search[$regex]=.*", "supplierId[$ne]=x", "search[$ne]=x"]) {
        const response = await send(request, "GET", `/api/materials?search=${encodeURIComponent(name)}&${extra}`, as(alpha));
        expect(response.status(), extra).toBe(200);
        expect(((await response.json()).items as Array<{ _id: string }>).map((row) => row._id), extra).toEqual([materialId]);
      }
    } finally {
      await expectStatus(await send(request, "DELETE", `/api/materials/${materialId}`, as(alpha)), 200);
    }
    // Regex metacharacters in search are matched literally (no ReDoS, no "match everything").
    for (const search of [".*", "(", "[a-z]+", "^", "\\"]) {
      const response = await send(request, "GET", `/api/materials?search=${encodeURIComponent(search)}`, as(alpha));
      expect(response.status(), search).toBe(200);
      expect((await response.json()).items, search).toEqual([]);
    }
  });
});

// ── admin quotas ─────────────────────────────────────────────────────────────

test.describe("/api/admin/companies/[id]/quotas", () => {
  test("no cookie, every CRM role of both companies and the accountant → 403, no data; a strict body refuses extra keys", async ({ request }) => {
    for (const company of [alpha, beta]) {
      const url = `/api/admin/companies/${company.id}/quotas`;
      const cookies: Array<[string, Record<string, string>]> = [["none", {}]];
      for (const role of Object.keys(company.users) as Role[]) {
        const user = company.users[role]!;
        cookies.push([role, { cookie: cookieFor({ id: user.id, name: user.name, email: user.email, role: user.role, companyId: company.id }) }]);
      }
      for (const [label, headers] of cookies) {
        for (const [method, body] of [
          ["GET", undefined],
          ["PATCH", { quotas: { storageGb: 99 }, featureFlags: { voiceMessages: true } }],
        ] as const) {
          const response = await send(request, method, url, headers, body);
          const text = await response.text();
          expect(response.status(), `${company.key} ${label} ${method}: ${text}`).toBe(403);
          expect(text).not.toContain('"quotas"');
          expect(text).not.toContain('"usage"');
        }
      }
    }
    // Alpha's administrator on Beta's quotas (and the reverse) is refused too: CRM sessions never reach admin routes.
    expect((await send(request, "GET", `/api/admin/companies/${beta.id}/quotas`, as(alpha))).status()).toBe(403);
    const before = await (await send(request, "GET", `/api/admin/companies/${beta.id}/quotas`, superAdmin())).json();
    for (const [body, field] of [
      [{ quotas: { storageGb: 1 }, companyId: alpha.id }, ""],
      [{ quotas: { storageGb: 1, storageBytes: 0 } }, "quotas"],
      [{ usage: { storageBytes: 0 } }, ""],
      [{ featureFlags: { construction: true } }, "featureFlags"],
      [{ quotas: { voiceMinutesPerMonth: 1.5 } }, "quotas.voiceMinutesPerMonth"],
    ] as const) {
      const response = await send(request, "PATCH", `/api/admin/companies/${beta.id}/quotas`, superAdmin(), body);
      expect(response.status(), JSON.stringify(body)).toBe(400);
      if (field) await expectValidationError(response, field);
    }
    const after = await (await send(request, "GET", `/api/admin/companies/${beta.id}/quotas`, superAdmin())).json();
    expect(after.item.quotas).toEqual(before.item.quotas);
    expect(after.item.paidOptions).toEqual(before.item.paidOptions);
  });
});
