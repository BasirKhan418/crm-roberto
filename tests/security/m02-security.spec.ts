/**
 * M02/T4: security checks specific to custom fields and workflows, on top of the generic matrix
 * (tenant-isolation.spec.ts covers every [id] route, every list route, owner-field mass assignment and the
 * suspended company automatically, including the M02 routes):
 *  - record ids passed in the QUERY (GET /api/workflows/history?recordId=) and in transition BODIES;
 *  - mass assignment of workflow fields (`workflowStep`, `workflowHistory`) and of immutable definition
 *    fields (`entity`, `companyId`);
 *  - operator / regex injection through `cf.<key>` and `workflowStep` list filters.
 * Beta attacks Alpha; nothing here changes Alpha's or Beta's seeded workflows or definitions.
 */
import { expect, test, type APIRequestContext } from "@playwright/test";

import { alpha, as, beta, send, type Role } from "../api/helpers";

const BETA_ROLES: Role[] = ["administrator", "manager", "standard_user", "secretary", "technician", "read_only"];

const ALPHA_RECORDS = [
  { entity: "client", id: alpha.clients[0] },
  { entity: "supplier", id: alpha.suppliers[0] },
  { entity: "quote", id: alpha.quotes.draft },
  { entity: "invoice", id: alpha.invoices.issued },
] as const;

async function expectNoAlphaLeak(response: Awaited<ReturnType<typeof send>>, label: string) {
  expect(response.status(), label).toBeLessThan(500);
  expect([403, 404], `${label}: status`).toContain(response.status());
  const text = await response.text();
  for (const value of [alpha.id, alpha.name, ...ALPHA_RECORDS.map((record) => record.id)]) {
    expect(text, `${label}: leaks ${value}`).not.toContain(value);
  }
}

async function stepOf(request: APIRequestContext, company: typeof alpha, entity: string, id: string): Promise<string | null> {
  const response = await send(request, "GET", `/api/workflows/history?entity=${entity}&recordId=${id}`, as(company));
  expect(response.status(), await response.text()).toBe(200);
  return ((await response.json()) as { workflowStep: string | null }).workflowStep;
}

test.describe("record ids from another company in queries and bodies", () => {
  for (const record of ALPHA_RECORDS) {
    for (const role of BETA_ROLES) {
      test(`GET /api/workflows/history ${record.entity} of Alpha as Beta ${role} → 403/404, nothing leaked`, async ({ request }) => {
        const response = await send(request, "GET", `/api/workflows/history?entity=${record.entity}&recordId=${record.id}`, as(beta, role));
        await expectNoAlphaLeak(response, `history ${record.entity} as ${role}`);
      });
    }

    test(`POST /api/workflows/transition on Alpha's ${record.entity} as Beta administrator → 404 and the record does not move`, async ({ request }) => {
      const before = await stepOf(request, alpha, record.entity, record.id);
      const target = record.entity === "supplier" ? "validated" : record.entity === "quote" ? "approved" : "done";
      const response = await send(request, "POST", "/api/workflows/transition", as(beta), {
        entity: record.entity,
        recordId: record.id,
        to: target,
        comment: "cross-company attempt",
      });
      // Client and invoice have no active workflow in Beta: 409 noActiveWorkflow comes before the lookup.
      expect([404, 409], await response.text()).toContain(response.status());
      const text = await response.text();
      expect(text).not.toContain(record.id);
      expect(text).not.toContain(alpha.id);
      expect(await stepOf(request, alpha, record.entity, record.id)).toBe(before);
    });
  }
});

test.describe("mass assignment of workflow and definition fields", () => {
  test("a new record always starts in the initial step: forged workflowStep / workflowHistory are replaced", async ({ request }) => {
    const response = await send(request, "POST", "/api/quotes", as(beta), {
      clientId: beta.clients[0],
      lineItems: [{ name: "Forged step", quantity: 1, unitPriceExcludingTax: 100, vatRate: 17 }],
      workflowStep: "sent",
      workflowHistory: [{ from: "approved", to: "sent", by: alpha.ownerUserId, at: "2026-01-01T00:00:00.000Z", comment: "forged" }],
    });
    expect(response.status(), await response.text()).toBe(201);
    const quote = (await response.json()).data as { _id: string; workflowStep: string; workflowHistory: Array<{ from: string | null; to: string; comment: string | null }> };
    expect(quote.workflowStep).toBe("to_approve");
    expect(quote.workflowHistory.map((entry) => [entry.from, entry.to, entry.comment])).toEqual([[null, "to_approve", null]]);
    expect(JSON.stringify(quote)).not.toContain(alpha.ownerUserId);
  });

  test("PATCH of a record cannot jump to a step (workflowStep is not writable outside transitions)", async ({ request }) => {
    const created = await send(request, "POST", "/api/suppliers", as(beta), { fullName: `Forged step ${Date.now()}` });
    expect(created.status()).toBe(201);
    const id = ((await created.json()) as { data: { _id: string } }).data._id;
    try {
      expect(await stepOf(request, beta, "supplier", id)).toBe("to_check");
      const patch = await send(request, "PATCH", `/api/suppliers/${id}`, as(beta), { notes: "patched", workflowStep: "validated", workflowHistory: [] });
      expect(patch.status()).toBeLessThan(500);
      expect(await stepOf(request, beta, "supplier", id)).toBe("to_check");
    } finally {
      await send(request, "DELETE", `/api/suppliers/${id}`, as(beta));
    }
  });

  test("PATCH /api/workflows/[id] cannot change the entity or the company", async ({ request }) => {
    const response = await send(request, "PATCH", `/api/workflows/${beta.workflows.quote}`, as(beta), { entity: "client", companyId: alpha.id });
    // Both keys are stripped, which leaves an empty update: 400, nothing written.
    expect(response.status()).toBe(400);
    const after = await send(request, "GET", `/api/workflows/${beta.workflows.quote}`, as(beta));
    const item = ((await after.json()) as { item: { entity: string; companyId: string } }).item;
    expect(item).toMatchObject({ entity: "quote", companyId: beta.id });
    expect((await send(request, "GET", `/api/workflows/${beta.workflows.quote}`, as(alpha))).status()).toBe(404);
  });

  test("PATCH /api/custom-fields/[id] cannot change the entity or the company", async ({ request }) => {
    const response = await send(request, "PATCH", `/api/custom-fields/${beta.customFields.siteCode}`, as(beta), { entity: "supplier", companyId: alpha.id });
    expect(response.status()).toBeLessThan(500);
    const list = await send(request, "GET", "/api/custom-fields?entity=client&includeArchived=true", as(beta));
    const items = ((await list.json()) as { items: Array<{ _id: string; entity: string; companyId: string }> }).items;
    expect(items.find((item) => item._id === beta.customFields.siteCode)).toMatchObject({ entity: "client", companyId: beta.id });
    const alphaList = await send(request, "GET", "/api/custom-fields?entity=client&includeArchived=true", as(alpha));
    expect(await alphaList.text()).not.toContain(beta.customFields.siteCode);
  });
});

test.describe("filter injection", () => {
  const CF_ATTACKS = [
    `cf.segment=${encodeURIComponent('{"$ne":null}')}`,
    `${encodeURIComponent("cf.segment[$ne]")}=x`,
    `${encodeURIComponent("cf.$where")}=1`,
    `cf.segment.min=${encodeURIComponent("$gt")}`,
    `cf.surface.min=${encodeURIComponent('{"$gt":""}')}`,
    `cf.vip=${encodeURIComponent("true")}`,
    `${encodeURIComponent("cf.__proto__")}=x`,
  ];

  for (const query of CF_ATTACKS) {
    test(`GET /api/clients?${query} → 400, never a broadened list`, async ({ request }) => {
      const response = await send(request, "GET", `/api/clients?${query}`, as(beta));
      expect(response.status(), await response.text()).toBe(400);
    });
  }

  test("text filters are literal: a regex in cf.site_code matches nothing", async ({ request }) => {
    const response = await send(request, "GET", `/api/clients?limit=100&cf.site_code=${encodeURIComponent(".*")}`, as(beta));
    expect(response.status()).toBe(200);
    const all = await send(request, "GET", "/api/clients?limit=100", as(beta));
    const filtered = ((await response.json()) as { pagination: { total: number } }).pagination.total;
    const total = ((await all.json()) as { pagination: { total: number } }).pagination.total;
    expect(filtered).toBeLessThan(total);
  });

  for (const value of ['{"$ne":null}', "$exists", "to_approve|sent", "TO_APPROVE", "a".repeat(41)]) {
    test(`GET /api/quotes?workflowStep=${value.slice(0, 20)} → 400`, async ({ request }) => {
      const response = await send(request, "GET", `/api/quotes?workflowStep=${encodeURIComponent(value)}`, as(beta));
      expect(response.status()).toBe(400);
    });
  }

  test("filters never reach another company's records", async ({ request }) => {
    const response = await send(request, "GET", "/api/quotes?limit=100&workflowStep=to_approve", as(beta));
    expect(response.status()).toBe(200);
    const text = await response.text();
    for (const id of Object.values(alpha.quotes)) expect(text).not.toContain(id);
  });
});
