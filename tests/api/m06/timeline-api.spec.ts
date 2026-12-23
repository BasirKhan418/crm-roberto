/**
 * M06/B5 (T3): GET /api/projects/[id]/timeline contract on Alpha's seeded in-progress project (read-only): strict Zod
 * item schema, newest first, the seeded media and chat messages, cursor pages without duplicates or gaps, default page
 * size 30 / cap 100, 400 cursor / limit, 404 unknown / Beta / unreachable project, no money key for technician and
 * standard user (recursive key scan), no storage key anywhere. Role matrix + 401: media-roles.spec.ts.
 */
import { randomUUID } from "crypto";

import { expect, test } from "@playwright/test";
import { z } from "zod";

import { alpha, as, beta, expectStatus, expectValidationError, send, UNKNOWN_ID } from "../helpers";

const itemSchema = z
  .object({
    type: z.enum(["media", "message", "stock", "audit", "progress", "amendment", "invoice", "task", "document", "assignment", "completion", "payment"]),
    id: z.string().regex(/^[a-f0-9]{24}$/),
    at: z.string().datetime(),
    actor: z.object({ id: z.string().nullable(), name: z.string().nullable() }).strict(),
    summary: z.string(),
    refs: z.record(z.string(), z.unknown()),
  })
  .strict();
const pageSchema = z.object({ success: z.literal(true), items: z.array(itemSchema), nextCursor: z.string().nullable() }).strict();
const PROJECT = alpha.projects.inProgress;
const MONEY_KEYS = ["unitCostExclTax", "purchasePriceExclTax", "unitPriceExclTax", "totalExclTax", "totalInclTax", "amountExclTax", "costExclTax", "valueExclTax", "vatAmount"];

function keys(value: unknown, out: string[] = []): string[] {
  if (Array.isArray(value)) value.forEach((item) => keys(item, out));
  else if (value && typeof value === "object") for (const [key, item] of Object.entries(value)) out.push(key, ...keys(item));
  return out;
}

test("shape, order, seeded media + messages, no storage key", async ({ request }) => {
  const response = await send(request, "GET", `/api/projects/${PROJECT}/timeline?limit=100`, as(alpha, "manager"));
  expect(response.status()).toBe(200);
  const page = pageSchema.parse(await response.json());
  const order = page.items.map((item) => `${item.at}|${item.id}`);
  expect([...order].sort().reverse()).toEqual(order);
  const ids = new Set(page.items.map((item) => item.id));
  for (const id of alpha.media.all) expect(ids.has(id), id).toBe(true);
  expect(ids.has(alpha.chat.internalMessage)).toBe(true);
  expect(ids.has(alpha.chat.externalMessage)).toBe(true);
  const media = page.items.find((item) => item.id === alpha.media.defect)!;
  expect(media).toMatchObject({ type: "media", summary: "Crack on the north wall", refs: { category: "defect", phase: "before", hasThumbnail: true } });
  expect(JSON.stringify(page)).not.toContain("companies/");
});

test("cursor pages: no duplicate, no gap; default 30; cap 100", async ({ request }) => {
  const full = pageSchema.parse(await (await send(request, "GET", `/api/projects/${PROJECT}/timeline?limit=100`, as(alpha))).json()).items;
  const paged: string[] = [];
  // One record may have several events (amendment created, sent, accepted): type + event + id is unique.
  const keys: string[] = [];
  let cursor: string | null = null;
  for (let guard = 0; guard < 50; guard += 1) {
    const page = pageSchema.parse(await (await send(request, "GET", `/api/projects/${PROJECT}/timeline?limit=3${cursor ? `&cursor=${cursor}` : ""}`, as(alpha))).json());
    paged.push(...page.items.map((item) => item.id));
    keys.push(...page.items.map((item) => `${item.type}:${String((item.refs as Record<string, unknown>).event ?? "")}:${item.id}`));
    cursor = page.nextCursor;
    if (!cursor) break;
  }
  // Parallel specs may add items to this project while paging; the seeded part (older) must match exactly.
  const seededIds = new Set([...alpha.media.all, alpha.chat.internalMessage, alpha.chat.externalMessage]);
  expect(paged.filter((id) => seededIds.has(id))).toEqual(full.map((item) => item.id).filter((id) => seededIds.has(id)));
  expect(new Set(keys).size).toBe(keys.length);

  const first = pageSchema.parse(await (await send(request, "GET", `/api/projects/${PROJECT}/timeline`, as(alpha))).json());
  expect(first.items.length).toBeLessThanOrEqual(30);
  const capped = pageSchema.parse(await (await send(request, "GET", `/api/projects/${PROJECT}/timeline?limit=500`, as(alpha))).json());
  expect(capped.items.length).toBeLessThanOrEqual(100);
});

test("400 cursor / limit; 404 unknown, malformed, Beta and unreachable projects", async ({ request }) => {
  await expectValidationError(await send(request, "GET", `/api/projects/${PROJECT}/timeline?cursor=${randomUUID()}`, as(alpha)), "cursor");
  await expectValidationError(await send(request, "GET", `/api/projects/${PROJECT}/timeline?limit=0`, as(alpha)), "limit");
  for (const id of [UNKNOWN_ID, "nope", beta.projects.inProgress]) await expectStatus(await send(request, "GET", `/api/projects/${id}/timeline`, as(alpha)), 404, "__i18n__:projects.notFound");
  // The technician is on the in-progress project only.
  await expectStatus(await send(request, "GET", `/api/projects/${alpha.projects.draft}/timeline`, as(alpha, "technician")), 404, "__i18n__:projects.notFound");
});

test("no money key for technician and standard user", async ({ request }) => {
  for (const role of ["technician", "standard_user"] as const) {
    const response = await send(request, "GET", `/api/projects/${PROJECT}/timeline?limit=100`, as(alpha, role));
    expect(response.status(), role).toBe(200);
    const found = keys(await response.json()).filter((key) => MONEY_KEYS.includes(key));
    expect(found, role).toEqual([]);
  }
});
