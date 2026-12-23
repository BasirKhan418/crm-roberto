/**
 * M06/T3: two read-only gaps on Alpha's seeded data (nothing is mutated):
 * 1. M06-D5 money rule across EVERY M06 read a technician / standard user can make on the seeded in-progress project
 *    (both are on its team): materials list / detail / ledger, requirements, materials overview, media list / detail,
 *    timeline, threads, thread, messages, external participants. A recursive key scan finds no money key at any depth;
 *    the same reads as the administrator DO carry money (control: the scan would see it). Purchase orders stay
 *    closed to both roles (403 Forbidden, no body data).
 * 2. GET /api/sidebar/badges purchaseOrders.pendingApprovalCount (M06/F2): strict shape; ≥ 1 for purchaseOrders:manage
 *    (the seeded pending_approval order is never transitioned); 0 for every role without manage; 0 on Beta
 *    (construction off).
 */
import { expect, test } from "@playwright/test";
import { z } from "zod";

import { alpha, as, beta, send, type Role } from "../helpers";

const P = alpha.projects.inProgress;
const MONEY_KEY = /ExclTax|InclTax|price|cost|amount/i;
const MONEY_NAMES = new Set(["totals", "totalVat", "vatAmount"]);

function moneyKeysIn(value: unknown, at = "$", found: string[] = []): string[] {
  if (Array.isArray(value)) value.forEach((item, index) => moneyKeysIn(item, `${at}[${index}]`, found));
  else if (value && typeof value === "object") {
    for (const [key, item] of Object.entries(value)) {
      // The list of offers itself is not money (supplier, delay); a price inside it is still found below.
      if (key !== "priceHistory" && (MONEY_KEY.test(key) || MONEY_NAMES.has(key))) found.push(`${at}.${key}`);
      moneyKeysIn(item, `${at}.${key}`, found);
    }
  }
  return found;
}

const READS = [
  "/api/materials?limit=100",
  `/api/materials/${alpha.materials.cement}`,
  `/api/materials/${alpha.materials.cement}/movements?limit=100`,
  `/api/materials/${alpha.materials.plaster}/movements?limit=100`,
  `/api/projects/${P}/material-requirements?limit=100`,
  `/api/projects/${P}/materials/overview`,
  `/api/projects/${P}/media?limit=100`,
  `/api/projects/${P}/media/${alpha.media.defect}`,
  `/api/projects/${P}/timeline?limit=100`,
  `/api/projects/${P}/threads?limit=100&includeArchived=1`,
  `/api/projects/${P}/threads/${alpha.chat.externalThread}`,
  `/api/projects/${P}/threads/${alpha.chat.externalThread}/messages?limit=100`,
  `/api/projects/${P}/external-participants?limit=100`,
];

test.describe("money keys (M06-D5)", () => {
  for (const role of ["technician", "standard_user"] as const) {
    test(`${role}: no money key at any depth in any M06 read of the seeded project`, async ({ request }) => {
      for (const url of READS) {
        const response = await send(request, "GET", url, as(alpha, role));
        const text = await response.text();
        expect(response.status(), `${url}: ${text}`).toBe(200);
        expect(moneyKeysIn(JSON.parse(text)), `${role} ${url}`).toEqual([]);
      }
      for (const url of ["/api/purchase-orders", `/api/purchase-orders/${alpha.purchaseOrders.sent}`, `/api/purchase-orders/${alpha.purchaseOrders.sent}/pdf`]) {
        const response = await send(request, "GET", url, as(alpha, role));
        expect(response.status(), url).toBe(403);
        expect(await response.json()).toEqual({ success: false, message: "Forbidden" });
      }
    });
  }

  test("control: the administrator's reads carry the money the scan looks for", async ({ request }) => {
    const found = new Set<string>();
    for (const url of READS) {
      const response = await send(request, "GET", url, as(alpha));
      expect(response.status(), url).toBe(200);
      for (const key of moneyKeysIn(await response.json())) found.add(key.split(".").pop()!);
    }
    for (const key of ["purchasePriceExclTax", "unitCostExclTax", "totals"]) expect([...found], key).toContain(key);
  });
});

const badgesSchema = z
  .object({
    success: z.literal(true),
    data: z.object({ quotes: z.array(z.unknown()), invoices: z.array(z.unknown()), tickets: z.unknown(), expenses: z.unknown(), purchaseOrders: z.object({ pendingApprovalCount: z.number().int().min(0) }).strict() }).strict(),
  })
  .strict();

test.describe("GET /api/sidebar/badges purchaseOrders (M06/F2)", () => {
  test("approvers see the seeded pending order; every other role and Beta (construction off) see 0", async ({ request }) => {
    const count = async (company: typeof alpha, role: Role) => {
      const response = await send(request, "GET", "/api/sidebar/badges", as(company, role));
      const text = await response.text();
      expect(response.status(), `${company.key} ${role}: ${text}`).toBe(200);
      return badgesSchema.parse(JSON.parse(text)).data.purchaseOrders.pendingApprovalCount;
    };
    for (const role of ["administrator", "manager"] as const) expect(await count(alpha, role), role).toBeGreaterThanOrEqual(1);
    for (const role of ["standard_user", "secretary", "technician", "read_only"] as const) expect(await count(alpha, role), role).toBe(0);
    for (const role of ["administrator", "manager"] as const) expect(await count(beta, role), `beta ${role}`).toBe(0);
    expect((await send(request, "GET", "/api/sidebar/badges")).status()).toBe(401);
  });
});
