/**
 * Client spec 21 Dec 2026 §3.4 (CH4) through the real route handlers:
 *  - a manager's field report keeps its prices and catalogue links (description · unit · qty · PU HT);
 *  - a technician's prices are dropped (the office prices it);
 *  - « Transformer en avenant »: the report's lines become the amendment's lines (overrun → modify at the work item's
 *    price, new work → add at the report's price) and the amendment moves reported → draft with its photos;
 *  - « Voir les prix » off for a user: no money in the amendment, the catalogue search or /api/me.
 */
import mongoose from "mongoose";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import User from "@/db/models/User";
import { amendmentLinesFromReport } from "@/lib/construction/ui-amendments";
import { resetMemoryRateLimits } from "@/lib/rate-limit";
import { clearOutbox } from "@/lib/testing/outbox";
import { makeCatalogueItem, makeProjectMedia } from "@/tests/setup/factories";
import { clearDb, startMongo, stopMongo } from "@/tests/setup/mongo";

import type { SessionUser } from "../custom-fields/helpers";
import { allKeys, buildConstructionWorld, call, type ConstructionWorld } from "../construction/b34-helpers";

const session: { user: SessionUser | null } = { user: null };
vi.mock("@/utils/middlewares/useMe", () => {
  const getMe = async () => (session.user ? { success: true, message: "ok", user: session.user } : { success: false, message: "Unauthorized" });
  return { default: getMe, useMe: getMe };
});

import { POST as reportRoute } from "@/app/api/projects/[id]/amendments/report/route";
import { GET as getRoute, PATCH as patchRoute } from "@/app/api/projects/[id]/amendments/[amendmentId]/route";
import { GET as searchRoute } from "@/app/api/catalogue/search/route";
import { PATCH as priceVisibilityRoute } from "@/app/api/settings/users/[id]/price-visibility/route";

let W: ConstructionWorld;
const as = (user: SessionUser) => {
  session.user = user;
};
const report = (body: Record<string, unknown>) => call(reportRoute, `/api/projects/${W.projectA}/amendments/report`, "POST", body, { id: W.projectA });
const patch = (amendmentId: string, body: Record<string, unknown>) => call(patchRoute, "/x", "PATCH", body, { id: W.projectA, amendmentId });
const get = (amendmentId: string) => call(getRoute, "/x", "GET", undefined, { id: W.projectA, amendmentId });
const search = (q: string) => call(searchRoute, `/api/catalogue/search?q=${encodeURIComponent(q)}`, "GET", undefined, {});

beforeAll(startMongo);
afterAll(stopMongo);
beforeEach(async () => {
  await clearDb();
  resetMemoryRateLimits();
  clearOutbox();
  W = await buildConstructionWorld();
});

describe("CH4 — extra-work report with prices → amendment", () => {
  it("manager: prices and catalogue link kept; « Transformer en avenant » → draft with priced lines and the photos", async () => {
    const catalogue = await makeCatalogueItem({ userId: W.A.admin.id, companyId: W.A.companyId, name: "Relevé d'étanchéité", priceExcludingTax: 1800 });
    const photo = await makeProjectMedia({ companyId: W.A.companyId, projectId: W.projectA, uploadedBy: W.manager.id, category: "unexpected" });
    as(W.manager);
    const reported = await report({
      title: "Dépassement — Étanchéité toiture",
      mediaIds: [String(photo._id)],
      suggestedLines: [
        { description: "Étanchéité toiture", unit: "m²", quantity: "10", workItemId: W.wi1 },
        { description: "Relevé d'étanchéité", unit: "ml", quantity: "12", unitPriceExclTax: 1800, catalogueItemId: String(catalogue._id) },
      ],
    });
    expect(reported.status, reported.text).toBe(201);
    const item = reported.body.item;
    expect(item.status).toBe("reported");
    expect(item.suggestedLines).toMatchObject([
      { description: "Étanchéité toiture", quantity: 10, workItemId: W.wi1 },
      { description: "Relevé d'étanchéité", quantity: 12, unitPriceExclTax: 1800, catalogueItemId: String(catalogue._id) },
    ]);

    const converted = await patch(item._id, { lines: amendmentLinesFromReport(item.suggestedLines) });
    expect(converted.status, converted.text).toBe(200);
    expect(converted.body.item.status).toBe("draft");
    expect(converted.body.item.reportMediaIds).toEqual([String(photo._id)]);
    const lines = converted.body.item.lines as Array<Record<string, unknown>>;
    expect(lines).toHaveLength(2);
    // Overrun: +10 m² at the contract price (100,00 €); new work at the report's price (18,00 €).
    expect(lines[0]).toMatchObject({ action: "modify_quantity", quantityDelta: 10, unitPriceExclTax: 10000, totalExclTax: 100000 });
    expect(lines[1]).toMatchObject({ action: "add", description: "Relevé d'étanchéité", unit: "ml", quantityDelta: 12, unitPriceExclTax: 1800, totalExclTax: 21600 });
    expect(converted.body.item.totals.netExclTax).toBe(121600);
  });

  it("technician: prices dropped (the office prices it), quantities and catalogue link kept", async () => {
    as(W.technician);
    const reported = await report({ title: "Relevé", suggestedLines: [{ description: "Relevé", unit: "ml", quantity: "12", unitPriceExclTax: 99999 }] });
    expect(reported.status, reported.text).toBe(201);
    expect(reported.body.item.suggestedLines[0]).toMatchObject({ description: "Relevé", quantity: 12 });
    expect(allKeys(reported.body).has("unitPriceExclTax")).toBe(false);
  });
});

describe("CH4 — « Voir les prix » per user", () => {
  it("switched off by the admin: no money in the amendment, the catalogue search or the permissions", async () => {
    await makeCatalogueItem({ userId: W.A.admin.id, companyId: W.A.companyId, name: "Membrane EPDM", priceExcludingTax: 2450 });
    as(W.manager);
    const reported = await report({ title: "Report", suggestedLines: [{ description: "Membrane EPDM", unit: "m²", quantity: "5", unitPriceExclTax: 2450 }] });
    const id = reported.body.item._id;
    expect((await get(id)).body.item.suggestedLines[0].unitPriceExclTax).toBe(2450);
    const before = await search("EPDM");
    expect(before.status, before.text).toBe(200);
    expect(before.body.data).toMatchObject({ withPrices: true, items: [{ name: "Membrane EPDM", unitPriceExclTax: 2450, source: "catalogue" }] });

    // A manager may not change the switch; the admin may.
    expect((await call(priceVisibilityRoute, "/x", "PATCH", { canSeePrices: false }, { id: W.manager.id })).status).toBe(403);
    as(W.A.admin);
    const off = await call(priceVisibilityRoute, "/x", "PATCH", { canSeePrices: false }, { id: W.manager.id });
    expect(off.status, off.text).toBe(200);
    expect((await User.findById(new mongoose.Types.ObjectId(W.manager.id)).lean<{ canSeePrices: boolean | null }>())!.canSeePrices).toBe(false);

    as(W.manager);
    const hidden = await get(id);
    expect(hidden.status).toBe(200);
    expect(allKeys(hidden.body).has("unitPriceExclTax")).toBe(false);
    const after = await search("EPDM");
    expect(after.body.data.withPrices).toBe(false);
    expect(after.body.data.items[0]).toMatchObject({ name: "Membrane EPDM", unitPriceExclTax: null });
    // Back on: everything is visible again.
    as(W.A.admin);
    expect((await call(priceVisibilityRoute, "/x", "PATCH", { canSeePrices: null }, { id: W.manager.id })).status).toBe(200);
    as(W.manager);
    expect((await get(id)).body.item.suggestedLines[0].unitPriceExclTax).toBe(2450);
  });
});
