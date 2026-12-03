/**
 * M07/F1–F2 (agent A): the two opt-in API additions the Progress and Amendments UI needs, through the REAL route
 * handlers (session mocked):
 *  - GET …/progress/summary?include=settings → settings.allowProgressOverrun (default false, company setting); the
 *    default response (no include) keeps its exact shape (no `settings` key);
 *  - GET / PATCH …/amendments/[amendmentId]?include=contractPreview → contractPreview { before, after } (cents) computed
 *    by the server for reported / draft amendments, null when sent (snapshots apply) or when the lines can no longer be
 *    applied; absent for callers without projectFinancials:view (the technician) and without the include.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import CompanySettings from "@/db/models/CompanySettings";
import WorkItem from "@/db/models/WorkItem";
import { makeAmendment } from "@/tests/setup/factories";
import { clearDb, startMongo, stopMongo } from "@/tests/setup/mongo";

import type { SessionUser } from "../custom-fields/helpers";
import { buildConstructionWorld, call, type ConstructionWorld } from "./b34-helpers";

const session: { user: SessionUser | null } = { user: null };
vi.mock("@/utils/middlewares/useMe", () => {
  const getMe = async () => (session.user ? { success: true, message: "ok", user: session.user } : { success: false, message: "Unauthorized" });
  return { default: getMe, useMe: getMe };
});

import { GET as summaryRoute } from "@/app/api/projects/[id]/progress/summary/route";
import { POST as reportRoute } from "@/app/api/projects/[id]/amendments/report/route";
import { GET as getRoute, PATCH as patchRoute } from "@/app/api/projects/[id]/amendments/[amendmentId]/route";

let W: ConstructionWorld;
const as = (user: SessionUser) => {
  session.user = user;
};

/** C0 of the world: WI-1 100 × 100.00 € (17 %), WI-2 8 × 120.00 € (8 %), WI-3 35.5 × 22.50 € (3 %). */
const C0_EXCL = 1_000_000 + 96_000 + Math.round(35.5 * 2250);
const C0_INCL = C0_EXCL + 170_000 + 7_680 + Math.round(Math.round(35.5 * 2250) * 0.03);

beforeAll(startMongo);
afterAll(stopMongo);
beforeEach(async () => {
  await clearDb();
  W = await buildConstructionWorld();
  session.user = W.manager;
});

describe("progress summary ?include=settings", () => {
  it("adds settings.allowProgressOverrun (false by default, true once the company allows it); no key without the include", async () => {
    const plain = await call(summaryRoute, `/api/projects/${W.projectA}/progress/summary`, "GET", undefined, { id: W.projectA });
    expect(plain.status).toBe(200);
    expect(plain.body).not.toHaveProperty("settings");

    const withSettings = await call(summaryRoute, `/api/projects/${W.projectA}/progress/summary?include=settings`, "GET", undefined, { id: W.projectA });
    expect(withSettings.status).toBe(200);
    expect(withSettings.body.settings).toEqual({ allowProgressOverrun: false });

    await CompanySettings.updateOne({ companyId: W.A.companyId }, { $set: { "billing.allowProgressOverrun": true } }, { upsert: true });
    as(W.technician);
    const technician = await call(summaryRoute, `/api/projects/${W.projectA}/progress/summary?include=settings`, "GET", undefined, { id: W.projectA });
    expect(technician.status).toBe(200);
    expect(technician.body.settings).toEqual({ allowProgressOverrun: true });
    expect(technician.body.totals).not.toHaveProperty("CT");
  });

  it("an unassigned technician still gets 404 with the include", async () => {
    as(W.outsider);
    expect((await call(summaryRoute, `/api/projects/${W.projectA}/progress/summary?include=settings`, "GET", undefined, { id: W.projectA })).status).toBe(404);
  });
});

describe("amendment ?include=contractPreview", () => {
  const url = (id: string, include = true) => `/api/projects/${W.projectA}/amendments/${id}${include ? "?include=contractPreview" : ""}`;

  it("reported without lines: before = after = the current contract; a priced PATCH returns the server's after (add + remove)", async () => {
    as(W.technician);
    const reported = await call(reportRoute, `/api/projects/${W.projectA}/amendments/report`, "POST", { title: "Extra drain", description: "Found on site" }, { id: W.projectA });
    expect(reported.status, reported.text).toBe(201);
    const id = reported.body.item._id as string;

    as(W.manager);
    const first = await call(getRoute, url(id), "GET", undefined, { id: W.projectA, amendmentId: id });
    expect(first.status).toBe(200);
    expect(first.body.contractPreview).toEqual({ before: { exclTax: C0_EXCL, inclTax: C0_INCL }, after: { exclTax: C0_EXCL, inclTax: C0_INCL } });

    const patched = await call(
      patchRoute,
      url(id),
      "PATCH",
      {
        lines: [
          { action: "add", description: "Drain", unit: "u", quantityDelta: "12", unitPriceExclTax: 10000, vatRate: 17 },
          { action: "remove", workItemId: W.wi2, quantityDelta: -2 },
        ],
      },
      { id: W.projectA, amendmentId: id }
    );
    expect(patched.status, patched.text).toBe(200);
    expect(patched.body.item.status).toBe("draft");
    // add 12 × 100.00 € (17 %) = 120 000 / 20 400 ; remove 2 × 120.00 € (8 %) = −24 000 / −1 920.
    expect(patched.body.item.totals).toEqual({ netExclTax: 96_000, vat: 18_480, netInclTax: 114_480 });
    expect(patched.body.contractPreview).toEqual({ before: { exclTax: C0_EXCL, inclTax: C0_INCL }, after: { exclTax: C0_EXCL + 96_000, inclTax: C0_INCL + 114_480 } });

    const plain = await call(getRoute, url(id, false), "GET", undefined, { id: W.projectA, amendmentId: id });
    expect(plain.body).not.toHaveProperty("contractPreview");
  });

  it("null when the lines no longer apply (invoiced since) and for a sent amendment; absent for the technician", async () => {
    const draft = await makeAmendment({
      companyId: W.A.companyId,
      projectId: W.projectA,
      createdBy: W.manager.id,
      title: "Remove paint",
      status: "draft",
      lines: [{ action: "remove", workItemId: W.wi3, description: "Peinture", unit: "m²", quantityDelta: -10, unitPriceExclTax: 2250, vatRate: 3, totalExclTax: -22_500, vatAmount: -675, totalInclTax: -23_175 }],
      totals: { netExclTax: -22_500, vat: -675, netInclTax: -23_175 },
    });
    const id = String(draft._id);
    const ok = await call(getRoute, url(id), "GET", undefined, { id: W.projectA, amendmentId: id });
    expect(ok.body.contractPreview.after.exclTax).toBe(C0_EXCL - 22_500);

    await WorkItem.updateOne({ _id: W.wi3 }, { $set: { invoicedQuantity: 30 } });
    const stale = await call(getRoute, url(id), "GET", undefined, { id: W.projectA, amendmentId: id });
    expect(stale.status).toBe(200);
    expect(stale.body.contractPreview).toBeNull();

    const sent = await makeAmendment({ companyId: W.A.companyId, projectId: W.projectA, createdBy: W.manager.id, title: "Sent one", status: "sent" });
    const sentResponse = await call(getRoute, url(String(sent._id)), "GET", undefined, { id: W.projectA, amendmentId: String(sent._id) });
    expect(sentResponse.body.contractPreview).toBeNull();

    as(W.technician);
    const technician = await call(getRoute, url(id), "GET", undefined, { id: W.projectA, amendmentId: id });
    expect(technician.status).toBe(200);
    expect(technician.body).not.toHaveProperty("contractPreview");
    expect(technician.body.item).not.toHaveProperty("totals");
  });
});
