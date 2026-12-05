/**
 * M01/B5: CRM repositories (client, supplier, catalogue, note, interaction, attachment, activity)
 * query by companyId. Company B never sees or changes company A's records, with the legacy
 * fallback (LEGACY_SCOPE_FALLBACK) on and off. Legacy records without companyId stay visible to
 * their owner's company only while the fallback is on.
 */
import mongoose from "mongoose";
import { NextRequest } from "next/server";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import ActivityLog from "@/db/models/Activity";
import Client from "@/db/models/Client";
import CatalogueItem from "@/db/models/Catelogue";
import ClientAttachment from "@/db/models/ClientAttachment";
import Interaction from "@/db/models/Interaction";
import Note from "@/db/models/Note";
import Notification from "@/db/models/Notification";
import Supplier from "@/db/models/Supplier";
import {
  createActivityLog,
  deleteActivityById,
  getActivityById,
  listActivities,
  listClientActivities,
  markAllActivitiesAsRead,
  updateActivityById,
} from "@/db/repository/activity";
import { createAttachment, deleteAttachment, getAttachmentById, listClientAttachments } from "@/db/repository/attachment";
import {
  deleteCatalogueItemById,
  getCatalogueItemById,
  listCatalogueItems,
  updateCatalogueItemById,
} from "@/db/repository/catalogue";
import {
  deleteClientById,
  getClientById,
  listClients,
  listClientTimelineNotes,
  updateClientById,
} from "@/db/repository/client";
import { createInteraction, deleteInteraction, listClientInteractions } from "@/db/repository/interaction";
import { createNote, deleteNoteById, getNoteById, listNotes, updateNoteById } from "@/db/repository/note";
import {
  deleteSupplierById,
  getSupplierById,
  listSupplierTimelineNotes,
  listSuppliers,
  updateSupplierById,
} from "@/db/repository/supplier";
import type { TenantScope } from "@/lib/tenant";
import {
  makeCatalogueItem,
  makeClient,
  makeCompany,
  makeInvoice,
  makeQuote,
  makeSupplier,
  makeUser,
  setCompanyOwner,
} from "@/tests/setup/factories";
import { clearDb, startMongo, stopMongo } from "@/tests/setup/mongo";
import type { ListQueryOptions } from "@/utils/api/query";

type SessionUser = { id: string; name: string; email: string; role: string; companyId: string | null };
const session: { user: SessionUser | null } = { user: null };

vi.mock("@/utils/middlewares/useMe", () => {
  const getMe = async () =>
    session.user
      ? { success: true, message: "ok", user: session.user }
      : { success: false, message: "Unauthorized" };
  return { default: getMe, useMe: getMe };
});

const LIST: ListQueryOptions = { page: 1, limit: 100, sortBy: "createdAt", sortOrder: "desc", search: "" } as ListQueryOptions;

type Tenant = {
  companyId: mongoose.Types.ObjectId;
  owner: { _id: mongoose.Types.ObjectId; name: string; email: string; role: string };
  manager: { _id: mongoose.Types.ObjectId; name: string; email: string; role: string };
  scope: TenantScope;
};

async function seedTenant(name: string): Promise<Tenant> {
  const company = await makeCompany({ name });
  const owner = await makeUser({ companyId: company._id, role: "administrator" });
  const manager = await makeUser({ companyId: company._id, role: "manager" });
  await setCompanyOwner(company._id, owner._id);
  const companyId = company._id as mongoose.Types.ObjectId;
  return {
    companyId,
    owner: owner as Tenant["owner"],
    manager: manager as Tenant["manager"],
    scope: { companyId, companyUserIds: [owner._id as mongoose.Types.ObjectId, manager._id as mongoose.Types.ObjectId] },
  };
}

function sessionOf(tenant: Tenant, who: "owner" | "manager" = "owner"): SessionUser {
  const user = tenant[who];
  return { id: String(user._id), name: user.name, email: user.email, role: user.role, companyId: String(tenant.companyId) };
}

const ids = (items: Array<{ _id: unknown }>) => items.map((item) => String(item._id));

const originalFallback = process.env.LEGACY_SCOPE_FALLBACK;

beforeAll(async () => {
  await startMongo();
});

afterAll(async () => {
  if (originalFallback === undefined) delete process.env.LEGACY_SCOPE_FALLBACK;
  else process.env.LEGACY_SCOPE_FALLBACK = originalFallback;
  await stopMongo();
});

describe.each([
  { fallback: "true" as const },
  { fallback: "false" as const },
])("CRM read path with LEGACY_SCOPE_FALLBACK=$fallback", ({ fallback }) => {
  let A: Tenant;
  let B: Tenant;
  let clientA: { _id: mongoose.Types.ObjectId };
  let legacyClientA: { _id: mongoose.Types.ObjectId };
  let clientB: { _id: mongoose.Types.ObjectId };
  let supplierA: { _id: mongoose.Types.ObjectId };
  let itemA: { _id: mongoose.Types.ObjectId };
  let noteA: { _id: mongoose.Types.ObjectId };
  let interactionA: { _id: mongoose.Types.ObjectId };
  let attachmentA: { _id: mongoose.Types.ObjectId };
  let activityA: { _id: mongoose.Types.ObjectId };

  beforeAll(() => {
    process.env.LEGACY_SCOPE_FALLBACK = fallback;
  });

  beforeEach(async () => {
    process.env.LEGACY_SCOPE_FALLBACK = fallback;
    await clearDb();
    session.user = null;
    A = await seedTenant("Alpha Read");
    B = await seedTenant("Beta Read");

    clientA = await makeClient({ userId: A.owner._id, companyId: A.companyId, fullName: "Alpha Client" });
    legacyClientA = await makeClient({ userId: A.manager._id, companyId: null, fullName: "Alpha Legacy Client" });
    // Simulate a record created before M01 (the owner plugin stamps new docs, so unset it directly).
    await mongoose.connection.collection("clients").updateOne({ _id: legacyClientA._id }, { $set: { companyId: null } });
    clientB = await makeClient({ userId: B.owner._id, companyId: B.companyId, fullName: "Beta Client" });
    supplierA = await makeSupplier({ userId: A.owner._id, companyId: A.companyId, fullName: "Alpha Supplier" });
    itemA = await makeCatalogueItem({ userId: A.owner._id, companyId: A.companyId, name: "Alpha Tile" });

    const note = await Note.create({
      user: A.owner._id,
      companyId: A.companyId,
      title: "Alpha note",
      description: "Call back",
      linkedType: "client",
      linkedId: clientA._id,
    });
    noteA = { _id: note._id as mongoose.Types.ObjectId };
    const interaction = await Interaction.create({
      user: A.owner._id,
      companyId: A.companyId,
      clientId: clientA._id,
      type: "call",
      title: "Alpha call",
      date: new Date("2026-11-20T10:00:00.000Z"),
    });
    interactionA = { _id: interaction._id as mongoose.Types.ObjectId };
    const attachment = await ClientAttachment.create({
      user: A.owner._id,
      companyId: A.companyId,
      clientId: clientA._id,
      fileName: "alpha.pdf",
      fileUrl: "https://files.test/alpha.pdf",
    });
    attachmentA = { _id: attachment._id as mongoose.Types.ObjectId };
    const activity = await createActivityLog(
      String(A.owner._id),
      { action: "client_created", entityType: "client", entityName: "Alpha Client", entityId: String(clientA._id) } as never,
      String(A.companyId)
    );
    activityA = { _id: new mongoose.Types.ObjectId(String(activity._id)) };
  });

  describe("clients", () => {
    it("lists only the caller's company clients; legacy clients only with the fallback, only for their company", async () => {
      const listA = await listClients(A.scope, LIST);
      const listB = await listClients(B.scope, LIST);

      expect(ids(listA.items)).toContain(String(clientA._id));
      expect(ids(listA.items).includes(String(legacyClientA._id))).toBe(fallback === "true");
      expect(ids(listB.items)).toEqual([String(clientB._id)]);
      expect(listB.pagination.total).toBe(1);
    });

    it("keeps a search $or from widening the company scope", async () => {
      const result = await listClients(B.scope, { ...LIST, search: "Alpha" });
      expect(result.items).toHaveLength(0);
    });

    it("company B cannot get, update or delete company A's client", async () => {
      expect(await getClientById(B.scope, String(clientA._id))).toBeNull();
      expect(await getClientById(B.scope, String(legacyClientA._id))).toBeNull();
      expect(await updateClientById(B.scope, String(clientA._id), { fullName: "Hacked" } as never)).toBeNull();
      expect(await deleteClientById(B.scope, String(clientA._id))).toBe(false);

      const stored = await Client.findOne({ _id: clientA._id }).lean<{ fullName: string } | null>();
      expect(stored?.fullName).toBe("Alpha Client");
      expect(await Note.countDocuments({ _id: noteA._id })).toBe(1);
    });

    it("company A can read its legacy client only while the fallback is on", async () => {
      const found = await getClientById(A.scope, String(legacyClientA._id));
      expect(Boolean(found)).toBe(fallback === "true");
    });

    it("does not leak timeline notes of another company's client", async () => {
      const timeline = await listClientTimelineNotes(B.scope, String(clientA._id), { page: 1, limit: 10, search: "" });
      expect(timeline.notes).toHaveLength(0);
      const own = await listClientTimelineNotes(A.scope, String(clientA._id), { page: 1, limit: 10, search: "" });
      expect(ids(own.notes)).toEqual([String(noteA._id)]);
    });

    it("client list aggregates ignore quotes and invoices of other companies", async () => {
      // Company A documents that (wrongly) reference company B's client id must not count for B.
      await makeQuote({ userId: A.owner._id, companyId: A.companyId, client: clientB as never, sequence: 1, status: "accepted" });
      await makeInvoice({ userId: A.owner._id, companyId: A.companyId, client: clientB as never, sequence: 1, status: "issued" });

      const listB = await listClients(B.scope, LIST);
      const row = listB.items.find((item) => String(item._id) === String(clientB._id));
      expect(row?.totalRevenue).toBe(0);
      expect(row?.totalInvoiced).toBe(0);
      expect(row?.totalDue).toBe(0);
      expect(row?.lastQuoteStatus).toBeNull();
    });
  });

  describe("suppliers", () => {
    it("company B cannot list, get, update, delete or read the timeline of company A's supplier", async () => {
      expect(ids((await listSuppliers(B.scope, LIST)).items)).not.toContain(String(supplierA._id));
      expect(ids((await listSuppliers(A.scope, LIST)).items)).toContain(String(supplierA._id));
      expect(await getSupplierById(B.scope, String(supplierA._id))).toBeNull();
      expect(await updateSupplierById(B.scope, String(supplierA._id), { fullName: "Hacked" } as never)).toBeNull();
      expect(await deleteSupplierById(B.scope, String(supplierA._id))).toBe(false);
      const timeline = await listSupplierTimelineNotes(B.scope, String(supplierA._id), { page: 1, limit: 10, search: "" });
      expect(timeline.notes).toHaveLength(0);
      expect(await Supplier.countDocuments({ _id: supplierA._id, fullName: "Alpha Supplier" })).toBe(1);
    });
  });

  describe("catalogue", () => {
    it("company B cannot list, get, update or delete company A's catalogue item", async () => {
      expect(ids((await listCatalogueItems(B.scope, LIST)).items)).not.toContain(String(itemA._id));
      expect(ids((await listCatalogueItems(A.scope, LIST)).items)).toContain(String(itemA._id));
      expect(await getCatalogueItemById(B.scope, String(itemA._id))).toBeNull();
      expect(await updateCatalogueItemById(B.scope, String(itemA._id), { name: "Hacked" } as never)).toBeNull();
      expect(await deleteCatalogueItemById(B.scope, String(itemA._id))).toBeNull();
      expect(await CatalogueItem.countDocuments({ _id: itemA._id, name: "Alpha Tile" })).toBe(1);
    });
  });

  describe("notes", () => {
    it("company B cannot list, get, update or delete company A's note", async () => {
      expect(ids((await listNotes(B.scope, LIST)).items)).not.toContain(String(noteA._id));
      expect(ids((await listNotes(A.scope, LIST)).items)).toContain(String(noteA._id));
      expect(await getNoteById(B.scope, String(noteA._id))).toBeNull();
      expect(await updateNoteById(B.scope, String(noteA._id), { title: "Hacked" } as never)).toBeNull();
      expect(await deleteNoteById(B.scope, String(noteA._id))).toBe(false);
      expect(await Note.countDocuments({ _id: noteA._id, title: "Alpha note" })).toBe(1);
    });

    it("company B cannot attach a note to company A's client", async () => {
      const created = await createNote(
        String(B.owner._id),
        { title: "x", description: "y", linkedType: "client", linkedId: String(clientA._id) } as never,
        B.scope,
        String(B.companyId)
      );
      expect(created).toBeNull();
      expect(await Note.countDocuments({ companyId: B.companyId })).toBe(0);
    });

    it("creating a note in the caller's company returns it hydrated (no findById)", async () => {
      const created = await createNote(
        String(A.manager._id),
        { title: "Own", description: "Own note", linkedType: "client", linkedId: String(clientA._id) } as never,
        A.scope,
        String(A.companyId)
      );
      expect(created?.title).toBe("Own");
      expect((created?.linkedId as { fullName?: string }).fullName).toBe("Alpha Client");
    });
  });

  describe("interactions and attachments", () => {
    it("company B cannot list or delete company A's interactions, nor create one on A's client", async () => {
      expect(await listClientInteractions(B.scope, String(clientA._id))).toHaveLength(0);
      expect(ids(await listClientInteractions(A.scope, String(clientA._id)))).toEqual([String(interactionA._id)]);
      expect(await deleteInteraction(B.scope, String(clientA._id), String(interactionA._id))).toBe(false);
      await expect(
        createInteraction(String(B.owner._id), B.scope, String(clientA._id), { type: "call", title: "x", date: "2026-11-20" }, String(B.companyId))
      ).rejects.toThrow("__i18n__:serverMessages.clientNotFound");
      expect(await Interaction.countDocuments({})).toBe(1);
    });

    it("company B cannot list, get or delete company A's attachments, nor create one on A's client", async () => {
      expect(await listClientAttachments(B.scope, String(clientA._id))).toHaveLength(0);
      expect(ids(await listClientAttachments(A.scope, String(clientA._id)))).toEqual([String(attachmentA._id)]);
      expect(await getAttachmentById(B.scope, String(attachmentA._id))).toBeNull();
      expect(await deleteAttachment(B.scope, String(clientA._id), String(attachmentA._id))).toBe(false);
      await expect(
        createAttachment(String(B.owner._id), B.scope, String(clientA._id), { fileName: "x.pdf", fileUrl: "https://x.test/x.pdf" }, String(B.companyId))
      ).rejects.toThrow("__i18n__:serverMessages.clientNotFound");
      expect(await ClientAttachment.countDocuments({})).toBe(1);
    });
  });

  describe("activity", () => {
    it("the per-user feed is also company-scoped (a user id alone is not enough)", async () => {
      const ownerAId = String(A.owner._id);
      expect((await listActivities(A.scope, ownerAId, LIST)).items).toHaveLength(1);
      // B's scope with A's user id (e.g. a forged/moved session) sees nothing.
      const crossed = await listActivities(B.scope, ownerAId, LIST);
      expect(crossed.items).toHaveLength(0);
      expect(crossed.unreadCount).toBe(0);
      expect(await getActivityById(B.scope, ownerAId, String(activityA._id))).toBeNull();
      expect(await updateActivityById(B.scope, ownerAId, String(activityA._id), { isRead: true } as never)).toBeNull();
      expect(await markAllActivitiesAsRead(B.scope, ownerAId)).toBe(0);
      expect(await deleteActivityById(B.scope, ownerAId, String(activityA._id))).toBe(false);
      expect(await ActivityLog.countDocuments({ _id: activityA._id, isRead: false })).toBe(1);
    });

    it("listClientActivities does not return another company's activity", async () => {
      expect(await listClientActivities(B.scope, String(clientA._id))).toHaveLength(0);
      expect(ids(await listClientActivities(A.scope, String(clientA._id)))).toEqual([String(activityA._id)]);
    });
  });

  describe("routes (real handlers, mocked session)", () => {
    it("GET /api/clients/[id] answers 404 to company B for company A's client", async () => {
      const { GET } = await import("@/app/api/clients/[id]/route");
      session.user = sessionOf(B);
      const response = await GET(new NextRequest(`http://localhost:3100/api/clients/${clientA._id}`), {
        params: Promise.resolve({ id: String(clientA._id) }),
      });
      expect(response.status).toBe(404);
      expect(JSON.stringify(await response.json())).not.toContain("Alpha Client");
    });

    it("GET /api/clients as company B lists no company A client; company A members share the list", async () => {
      const { GET } = await import("@/app/api/clients/route");
      session.user = sessionOf(B);
      const asB = await (await GET(new NextRequest("http://localhost:3100/api/clients?limit=100"))).json();
      expect(JSON.stringify(asB)).not.toContain(String(clientA._id));

      session.user = sessionOf(A, "manager");
      const asA = await (await GET(new NextRequest("http://localhost:3100/api/clients?limit=100"))).json();
      expect(ids(asA.data)).toContain(String(clientA._id));
    });

    it("company routes answer 403 when the company is suspended", async () => {
      const { GET } = await import("@/app/api/suppliers/route");
      await mongoose.connection.collection("companies").updateOne({ _id: B.companyId }, { $set: { status: "suspended" } });
      session.user = sessionOf(B);
      const response = await GET(new NextRequest("http://localhost:3100/api/suppliers"));
      expect(response.status).toBe(403);
    });

    it("notifications stay per user and per company", async () => {
      const { GET } = await import("@/app/api/notifications/route");
      await Notification.create({
        userId: A.owner._id,
        companyId: A.companyId,
        type: "reminder_sent",
        title: "Alpha notification",
        message: "Accepted",
      } as never);
      session.user = sessionOf(A);
      const own = await (await GET()).json();
      expect(own.data).toHaveLength(1);

      session.user = sessionOf(B);
      const other = await (await GET()).json();
      expect(other.data).toHaveLength(0);
      expect(JSON.stringify(other)).not.toContain("Alpha notification");
    });
  });
});
