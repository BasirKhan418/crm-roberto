/**
 * M07/T3–T4 (Wave 3): shared helpers of the m07-t3-* API specs and the m07-t4-* security specs.
 * - Strict Zod schemas of the amendment view (copied from b4-amendments.spec.ts: a spec file cannot be imported
 *   without registering its tests).
 * - Direct access to the TEST server's database (MONGO_URI written to .env.test.local by tests/setup/test-server.ts,
 *   always a local in-memory replica set) for the two states no API can reach without waiting days: a validity in the
 *   past, and the "expired" status the daily expiry pass sets. Only records the calling spec created are touched.
 */
import { readFileSync } from "fs";
import path from "path";

import { expect, type APIRequestContext } from "@playwright/test";
import mongoose from "mongoose";
import { z } from "zod";

import { alpha, as, send } from "../helpers";
import { amendmentTokenFor, uniqueEmail } from "./b34-fixtures";

const iso = z.string().datetime();
const day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
const person = z.object({ _id: z.string(), name: z.string() }).strict().nullable();
export const AMENDMENT_STATUS = z.enum(["reported", "draft", "sent", "accepted", "refused", "cancelled", "expired"]);
const lineBase = { _id: z.string(), action: z.enum(["add", "remove", "modify_quantity"]), workItemId: z.string().nullable(), number: z.string().nullable(), description: z.string(), unit: z.string().nullable(), quantityDelta: z.number(), originalQuantity: z.number().nullable(), quantityBefore: z.number().nullable(), quantityAfter: z.number().nullable() };
const lineMoney = { unitPriceExclTax: z.number().int(), vatRate: z.number(), totalExclTax: z.number().int(), vatAmount: z.number().int(), totalInclTax: z.number().int() };
export const contractSchema = z.object({ exclTax: z.number().int().nullable(), inclTax: z.number().int().nullable() }).strict();
const viewBase = {
  _id: z.string(),
  projectId: z.string(),
  parentType: z.literal("project"),
  number: z.string().regex(/^AVN-\d{4}-\d{3,}$/).nullable(),
  title: z.string(),
  description: z.string().nullable(),
  origin: z.enum(["field_report", "customer_request", "manager"]),
  status: AMENDMENT_STATUS,
  reportedBy: person,
  reportMediaIds: z.array(z.string()),
  suggestedLines: z.array(z.object({ description: z.string(), unit: z.string().nullable(), quantity: z.number().nullable(), catalogueItemId: z.string().nullable(), workItemId: z.string().nullable() }).strict()),
  validUntil: day.nullable(),
  sentAt: iso.nullable(),
  sentTo: z.array(z.string()),
  signing: z.object({ decision: z.enum(["accepted", "refused"]).nullable(), signerName: z.string().nullable(), signedAt: iso.nullable(), refusalReason: z.string().nullable(), tokenExpiresAt: iso.nullable() }).strict(),
  hasPdf: z.boolean(),
  hasSignedPdf: z.boolean(),
  pdfUrl: z.string().nullable(),
  signedPdfUrl: z.string().nullable(),
  appliedAt: iso.nullable(),
  cancelledAt: iso.nullable(),
  // Garage sector: the invoice of accepted additional work, once invoiced.
  invoiceId: z.string().nullable(),
  createdBy: person,
  createdAt: iso.nullable(),
  updatedAt: iso.nullable(),
  allowedActions: z.array(z.enum(["price", "edit", "delete", "send", "accept", "refuse", "expire", "cancel", "reopen"])),
};
export const amendmentWithMoney = z
  .object({
    ...viewBase,
    lines: z.array(z.object({ ...lineBase, ...lineMoney }).strict()),
    totals: z.object({ netExclTax: z.number().int(), vat: z.number().int(), netInclTax: z.number().int() }).strict(),
    contractTotalsBefore: contractSchema,
    contractTotalsAfter: contractSchema,
  })
  .strict();
export const amendmentWithoutMoney = z.object({ ...viewBase, lines: z.array(z.object(lineBase).strict()) }).strict();
export const amendmentOne = z.object({ success: z.literal(true), item: amendmentWithMoney }).strict();
export const amendmentOneWithout = z.object({ success: z.literal(true), item: amendmentWithoutMoney }).strict();

/** 12 × 100.00 € HT at 17 % (120 000 / 20 400 / 140 400 cents). */
export const ADD_LINE = { action: "add", description: "Évacuation EP supplémentaire", unit: "u", quantityDelta: 12, unitPriceExclTax: 10000, vatRate: 17 };

/** A draft amendment by the manager on `projectId`. */
export async function draftAmendment(request: APIRequestContext, projectId: string, lines: Array<Record<string, unknown>> = [ADD_LINE], title = "T3 draft") {
  const response = await send(request, "POST", `/api/projects/${projectId}/amendments`, as(alpha, "manager"), { title, lines });
  expect(response.status(), await response.text()).toBe(201);
  return amendmentOne.parse(await response.json()).item;
}

/** A draft amendment sent by the manager to a fresh recipient: its id, number and the raw token from the outbox. */
export async function sentAmendment(request: APIRequestContext, projectId: string, lines: Array<Record<string, unknown>> = [ADD_LINE], title = "T3 sent") {
  const created = await draftAmendment(request, projectId, lines, title);
  const recipient = uniqueEmail("t3");
  const sent = await send(request, "POST", `/api/projects/${projectId}/amendments/${created._id}/send`, as(alpha, "manager"), { recipients: [recipient] });
  expect(sent.status(), await sent.text()).toBe(200);
  const item = amendmentOne.parse(await sent.json()).item;
  return { id: created._id, number: item.number!, token: await amendmentTokenFor(request, recipient), recipient };
}

function testMongoUri(): string {
  const env = readFileSync(path.join(process.cwd(), ".env.test.local"), "utf8");
  const raw = env.match(/^MONGO_URI=(.*)$/m)?.[1] ?? "";
  const uri = raw.startsWith('"') ? (JSON.parse(raw) as string) : raw;
  // Never anything but the local in-memory test database.
  expect(uri).toMatch(/^mongodb:\/\/(127\.0\.0\.1|localhost)[:/]/);
  return uri;
}

/** Runs `fn` against the test server's database (a short-lived connection, closed afterwards). */
export async function withTestDb<T>(fn: (db: mongoose.Connection) => Promise<T>): Promise<T> {
  const connection = await mongoose.createConnection(testMongoUri()).asPromise();
  try {
    return await fn(connection);
  } finally {
    await connection.close();
  }
}

/** Sets fields of ONE record this spec created (asserts exactly one document of Alpha matched). */
export async function setOwnRecord(collection: string, id: string, set: Record<string, unknown>): Promise<void> {
  await withTestDb(async (db) => {
    const result = await db.collection(collection).updateOne({ _id: new mongoose.Types.ObjectId(id), companyId: new mongoose.Types.ObjectId(alpha.id) }, { $set: set });
    expect(result.matchedCount, `${collection} ${id}`).toBe(1);
  });
}

/** JSON text never contains any of `needles`. */
export function expectNoneOf(text: string, needles: Array<string | null | undefined>, label: string) {
  for (const needle of needles) if (needle) expect(text, `${label} leaked ${needle}`).not.toContain(needle);
}
