/**
 * Client report 27 Dec 2026, purchase orders through the real route handlers:
 *  - UX-20 the usual delivery address (depot, site + site lead) is known before the order is created;
 *  - UX-21 « Valider et envoyer »: one call for who may approve, every step audited, refused without a trace otherwise;
 *  - UX-25 a price request remembers which articles came from the catalogue.
 */
import mongoose from "mongoose";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import AuditLog from "@/db/models/AuditLog";
import Notification from "@/db/models/Notification";
import Project from "@/db/models/Project";
import PurchaseOrder from "@/db/models/PurchaseOrder";
import User from "@/db/models/User";
import { clearOutbox, getOutbox } from "@/lib/testing/outbox";
import { makeMaterial, makeSupplier } from "@/tests/setup/factories";
import { clearDb, startMongo, stopMongo } from "@/tests/setup/mongo";

import { request, type SessionUser } from "../custom-fields/helpers";
import { buildMaterialsWorld, type MaterialsWorld } from "../materials/helpers";

const session: { user: SessionUser | null } = { user: null };
vi.mock("@/utils/middlewares/useMe", () => {
  const getMe = async () => (session.user ? { success: true, message: "ok", user: session.user } : { success: false, message: "Unauthorized" });
  return { default: getMe, useMe: getMe };
});

/** The PDF of the order cannot be stored: the send fails after the order was validated. */
const storage = vi.hoisted(() => ({ down: false }));
vi.mock("@/lib/storage/driver", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/storage/driver")>();
  return {
    ...actual,
    getStorageDriver: () => {
      const driver = actual.getStorageDriver();
      return storage.down ? { ...driver, putObject: () => Promise.reject(new Error("storage down")) } : driver;
    },
  };
});

import { POST as priceRequestRoute } from "@/app/api/price-requests/route";
import { GET as previewRoute } from "@/app/api/purchase-orders/delivery-preview/route";
import { POST as createRoute } from "@/app/api/purchase-orders/route";
import { POST as sendRoute } from "@/app/api/purchase-orders/[id]/send/route";
import { POST as submitRoute } from "@/app/api/purchase-orders/[id]/submit/route";

let W: MaterialsWorld;
const as = (user: SessionUser) => {
  session.user = user;
};
async function call(handler: (req: never, ctx: never) => Promise<Response>, url: string, method: string, body?: unknown, id?: string) {
  const response = await handler(request(url, method, body) as never, { params: Promise.resolve({ id }) } as never);
  return { status: response.status, body: await response.json() };
}
async function draft(user: SessionUser, extra: Record<string, unknown> = {}): Promise<{ _id: string; number: string; deliveryAddress: string | null; deliveryContact: { name: string | null; phone: string | null } | null }> {
  as(user);
  const material = await makeMaterial({ companyId: W.A.companyId, name: `Membrane ${new mongoose.Types.ObjectId()}`, unit: "m²", purchasePriceExclTax: 9 });
  const created = await call(createRoute, "/api/purchase-orders", "POST", { supplierId: W.supplierA, projectId: W.projectA, lines: [{ materialId: String(material._id), quantity: 100 }], ...extra });
  expect(created.status, JSON.stringify(created.body)).toBe(201);
  return created.body.item;
}
const finalise = (id: string, body: Record<string, unknown> = {}) => call(sendRoute, "/x", "POST", { to: "orders@supplier.test", cc: [], validate: true, ...body }, id);
const statusOf = async (id: string) => (await PurchaseOrder.findById(id).lean<{ status: string }>())!.status;

beforeAll(startMongo);
afterAll(stopMongo);
beforeEach(async () => {
  await clearDb();
  clearOutbox();
  W = await buildMaterialsWorld();
  await Project.updateOne({ _id: W.projectA }, { $set: { siteAddress: { street: "12 rue du Bois", postalCode: "4123", city: "Esch-sur-Alzette", country: "Luxembourg" } } });
  await User.updateOne({ _id: W.manager.id }, { $set: { phone: "+352 621 000 001" } });
  as(W.A.admin);
});

describe("UX-20 delivery address", () => {
  it("shows the site address and its lead, then keeps the address typed for this order", async () => {
    const preview = await call(previewRoute, `/api/purchase-orders/delivery-preview?projectId=${W.projectA}`, "GET");
    expect(preview.status, JSON.stringify(preview.body)).toBe(200);
    expect(preview.body.item.project).toEqual({ address: "12 rue du Bois, 4123 Esch-sur-Alzette, Luxembourg", contact: { name: W.manager.name, phone: "+352 621 000 001" } });

    const usual = await draft(W.A.admin, { deliveryTarget: "project", deliveryAddress: "" });
    expect(usual.deliveryAddress).toBe(preview.body.item.project.address);
    const typed = await draft(W.A.admin, { deliveryTarget: "project", deliveryAddress: "Portail nord, 4123 Esch-sur-Alzette" });
    expect(typed).toMatchObject({ deliveryAddress: "Portail nord, 4123 Esch-sur-Alzette", deliveryContact: { phone: "+352 621 000 001" } });
  });

  it("without a project only the depot; another company's project and a reader are refused", async () => {
    expect((await call(previewRoute, "/api/purchase-orders/delivery-preview", "GET")).body.item.project).toBeNull();
    expect((await call(previewRoute, `/api/purchase-orders/delivery-preview?projectId=${W.projectB}`, "GET")).status).toBe(404);
    expect((await call(previewRoute, "/api/purchase-orders/delivery-preview?projectId=nope", "GET")).status).toBe(400);
    as(W.readOnly);
    expect((await call(previewRoute, "/api/purchase-orders/delivery-preview", "GET")).status).toBe(403);
  });
});

describe("UX-21 « Valider et envoyer »", () => {
  it("an administrator sends their draft in one step, with every step in the audit and nobody asked to approve", async () => {
    const order = await draft(W.A.admin);
    const sent = await finalise(order._id);
    expect(sent.status, JSON.stringify(sent.body)).toBe(200);
    expect(sent.body.item).toMatchObject({ status: "sent", hasPdf: true, submittedBy: { _id: W.A.admin.id }, approvedBy: { _id: W.A.admin.id }, sentTo: ["orders@supplier.test"] });
    expect(getOutbox()).toHaveLength(1);
    const actions = (await AuditLog.find({ entityId: order._id }).lean<Array<{ action: string }>>()).map((entry) => entry.action);
    expect(actions).toEqual(expect.arrayContaining(["created", "status_changed", "approved", "emailed"]));
    expect(await Notification.countDocuments({ type: "po_pending_approval" })).toBe(0);
  });

  it("a manager cannot approve their own order this way, but can finalise a colleague's submitted order", async () => {
    const own = await draft(W.manager);
    expect((await finalise(own._id)).status).toBe(403);
    expect(await statusOf(own._id)).toBe("draft");

    expect((await call(submitRoute, "/x", "POST", {}, own._id)).status).toBe(200);
    expect((await finalise(own._id)).status).toBe(403);
    expect(await statusOf(own._id)).toBe("pending_approval");
    as(W.secondManager);
    expect((await finalise(own._id)).status).toBe(200);
    expect(await statusOf(own._id)).toBe("sent");
  });

  it("nothing changes without a recipient; an e-mail that fails leaves a validated order", async () => {
    const order = await draft(W.A.admin);
    const noSupplierMail = await call(sendRoute, "/x", "POST", { to: "not-an-address", validate: true }, order._id);
    expect(noSupplierMail.status).toBe(400);
    expect(await statusOf(order._id)).toBe("draft");

    storage.down = true;
    const failed = await finalise(order._id);
    storage.down = false;
    expect(failed.status).toBe(502);
    expect(failed.body.message).toContain("validatedNotSent");
    expect(await statusOf(order._id)).toBe("approved");
    expect((await finalise(order._id, { validate: undefined })).status).toBe(200);
    expect(await statusOf(order._id)).toBe("sent");
  });
});

describe("UX-25 catalogue or free text", () => {
  it("each article of a request remembers where it came from, with several suppliers", async () => {
    const suppliers = await Promise.all(["Alpha", "Beta"].map((name) => makeSupplier({ userId: W.A.admin.id, companyId: W.A.companyId, fullName: name })));
    const created = await call(priceRequestRoute, "/x", "POST", {
      projectId: null,
      neededBy: null,
      suppliers: suppliers.map((row) => ({ supplierId: String(row._id), email: null })),
      subject: "Demande {{documentNumber}}",
      message: "Bonjour {{supplierName}},",
      items: [
        { description: "Membrane EPDM", quantity: 100, unit: "m²", fromCatalogue: true },
        { description: "Location nacelle", quantity: 2, unit: "jour" },
      ],
    });
    expect(created.status, JSON.stringify(created.body)).toBeLessThan(300);
    expect(created.body.item.suppliers).toHaveLength(2);
    expect(created.body.item.items.map((item: { fromCatalogue: boolean }) => item.fromCatalogue)).toEqual([true, false]);
  });
});
