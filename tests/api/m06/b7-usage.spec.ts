/**
 * M06/B7: Super Admin quotas + paid chat options (GET/PATCH /api/admin/companies/[id]/quotas) and the company's own
 * usage card (GET /api/settings/usage). Admin routes accept ONLY the Super Admin cookie (CRM and accountant cookies →
 * 403); PATCH changes Beta's quotas and restores them (shared state); usage is administrators only (settings:view) and
 * never shows another company.
 */
import { expect, test } from "@playwright/test";
import { z } from "zod";

import { cookieFor } from "../../setup/auth";
import { alpha, as, beta, expectValidationError, send, superAdmin, UNKNOWN_ID, type Role } from "../helpers";

const quotasSchema = z.object({ storageGb: z.number(), voiceMinutesPerMonth: z.number(), videoGbPerMonth: z.number(), transcriptionMinutesPerMonth: z.number() }).strict();
const overviewSchema = z
  .object({
    companyId: z.string().regex(/^[a-f\d]{24}$/),
    period: z.string().regex(/^\d{4}-\d{2}$/),
    quotas: quotasSchema,
    limits: z.object({ storageBytes: z.number(), voiceSeconds: z.number(), videoBytes: z.number(), transcriptionSeconds: z.number() }).strict(),
    usage: z.object({ period: z.string(), storageBytes: z.number(), voiceSeconds: z.number(), videoBytes: z.number(), transcriptionSeconds: z.number() }).strict(),
    paidOptions: z.object({ voiceMessages: z.boolean(), videoMessages: z.boolean(), aiTranscription: z.boolean() }).strict(),
  })
  .strict();
const responseSchema = z.object({ success: z.literal(true), item: overviewSchema }).strict();

const accountantCookie = (company: typeof alpha) => {
  const user = company.users.external_accountant!;
  return { cookie: cookieFor({ id: user.id, name: user.name, email: user.email, role: user.role, companyId: company.id }) };
};

test.describe("GET/PATCH /api/admin/companies/[id]/quotas", () => {
  const url = (id: string) => `/api/admin/companies/${id}/quotas`;

  test("Super Admin reads a company's quotas, limits, usage and paid options", async ({ request }) => {
    const response = await send(request, "GET", url(alpha.id), superAdmin());
    expect(response.status(), await response.text()).toBe(200);
    const body = responseSchema.parse(await response.json());
    expect(body.item.companyId).toBe(alpha.id);
    expect(body.item.usage.storageBytes).toBeGreaterThanOrEqual(alpha.usage.storageBytes);
  });

  test("no cookie, every CRM role and the accountant cookie → 403 (admin session only)", async ({ request }) => {
    expect((await send(request, "GET", url(alpha.id))).status()).toBe(403);
    for (const role of ["administrator", "manager", "technician", "read_only"] as Role[]) {
      expect((await send(request, "GET", url(alpha.id), as(alpha, role))).status()).toBe(403);
      expect((await send(request, "PATCH", url(alpha.id), as(alpha, role), { quotas: { storageGb: 99 } })).status()).toBe(403);
    }
    expect((await send(request, "PATCH", url(alpha.id), accountantCookie(alpha), { quotas: { storageGb: 99 } })).status()).toBe(403);
  });

  test("400 malformed id / invalid body, 404 unknown company", async ({ request }) => {
    expect((await send(request, "GET", url("not-an-id"), superAdmin())).status()).toBe(400);
    expect((await send(request, "GET", url(UNKNOWN_ID), superAdmin())).status()).toBe(404);
    expect((await send(request, "PATCH", url(UNKNOWN_ID), superAdmin(), { quotas: { storageGb: 1 } })).status()).toBe(404);
    await expectValidationError(await send(request, "PATCH", url(beta.id), superAdmin(), { quotas: { storageGb: -1 } }), "quotas.storageGb");
    await expectValidationError(await send(request, "PATCH", url(beta.id), superAdmin(), { featureFlags: { construction: true } }), "featureFlags");
    await expectValidationError(await send(request, "PATCH", url(beta.id), superAdmin(), {}), "quotas");
  });

  test("PATCH sets Beta's voice quota + option, the change is visible to Beta's administrator, then restored", async ({ request }) => {
    const before = responseSchema.parse(await (await send(request, "GET", url(beta.id), superAdmin())).json()).item;
    try {
      const response = await send(request, "PATCH", url(beta.id), superAdmin(), { quotas: { voiceMinutesPerMonth: 30 }, featureFlags: { voiceMessages: true } });
      expect(response.status(), await response.text()).toBe(200);
      const after = responseSchema.parse(await response.json()).item;
      expect(after.quotas.voiceMinutesPerMonth).toBe(30);
      expect(after.limits.voiceSeconds).toBe(1800);
      expect(after.paidOptions.voiceMessages).toBe(true);
      const usage = responseSchema.parse(await (await send(request, "GET", "/api/settings/usage", as(beta))).json()).item;
      expect(usage).toMatchObject({ companyId: beta.id, quotas: { voiceMinutesPerMonth: 30 }, paidOptions: { voiceMessages: true } });
    } finally {
      const restore = await send(request, "PATCH", url(beta.id), superAdmin(), { quotas: before.quotas, featureFlags: before.paidOptions });
      expect(restore.status(), await restore.text()).toBe(200);
    }
  });
});

test.describe("GET /api/settings/usage", () => {
  test("administrators of each company see their own company only", async ({ request }) => {
    for (const company of [alpha, beta]) {
      const response = await send(request, "GET", "/api/settings/usage", as(company));
      expect(response.status(), await response.text()).toBe(200);
      const item = responseSchema.parse(await response.json()).item;
      expect(item.companyId).toBe(company.id);
      expect(item.usage.period).toBe(company.usage.period);
    }
  });

  test("401 without a cookie; 403 for every non-administrator role and the accountant", async ({ request }) => {
    expect((await send(request, "GET", "/api/settings/usage")).status()).toBe(401);
    for (const role of ["manager", "standard_user", "secretary", "technician", "read_only"] as Role[]) {
      expect((await send(request, "GET", "/api/settings/usage", as(alpha, role))).status()).toBe(403);
    }
    expect([401, 403]).toContain((await send(request, "GET", "/api/settings/usage", accountantCookie(alpha))).status());
  });
});
