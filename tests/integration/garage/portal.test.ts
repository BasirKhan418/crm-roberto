/**
 * Garage sector, phase 4 slice 3 (§18): customer and insurer / expert portal through the REAL route handlers.
 * - customer link: created (token hashed, URL once), e-mailed, audited; the public view shows only the contact's own
 *   vehicles, repair orders (no internal notes / diagnosis), quotes (no drafts; sign link only while valid),
 *   additional work (approval opens a fresh signing link), invoices (paid / outstanding, pay link), reminders;
 * - revoked, expired and unknown links all answer 404; other companies cannot list or revoke;
 * - claim link: only the chosen documents are listed and downloadable, never notes or the history.
 */
import { mkdtemp, rm } from "fs/promises";
import os from "os";
import path from "path";

import mongoose from "mongoose";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import Amendment from "@/db/models/Amendment";
import AuditLog from "@/db/models/AuditLog";
import Client from "@/db/models/Client";
import InsuranceClaim from "@/db/models/InsuranceClaim";
import Invoice from "@/db/models/Invoice";
import Payment from "@/db/models/Payment";
import PortalAccess from "@/db/models/PortalAccess";
import Project from "@/db/models/Project";
import Quote from "@/db/models/Quote";
import Vehicle from "@/db/models/Vehicle";
import VehicleReminder from "@/db/models/VehicleReminder";
import { hashExternalToken } from "@/lib/chat/token";
import { resetMemoryRateLimits } from "@/lib/rate-limit";
import { getStorageDriver } from "@/lib/storage/driver";
import { buildCompanyStorageKey } from "@/lib/storage/keys";
import { clearOutbox, getOutbox } from "@/lib/testing/outbox";
import { makeClient } from "@/tests/setup/factories";
import { clearDb, startMongo, stopMongo } from "@/tests/setup/mongo";

import { params, request, type SessionUser, type Tenant } from "../custom-fields/helpers";
import { seedGarageTenant } from "./helpers";

const session: { user: SessionUser | null } = { user: null };
vi.mock("@/utils/middlewares/useMe", () => {
  const getMe = async () => (session.user ? { success: true, message: "ok", user: session.user } : { success: false, message: "Unauthorized" });
  return { default: getMe, useMe: getMe };
});

import { POST as addDocRoute } from "@/app/api/claims/[id]/documents/route";
import { DELETE as revokeClaimRoute } from "@/app/api/claims/[id]/portal/[accessId]/route";
import { GET as listClaimPortal, POST as createClaimPortal } from "@/app/api/claims/[id]/portal/route";
import { POST as createClaimRoute } from "@/app/api/claims/route";
import { DELETE as revokeCustomerRoute } from "@/app/api/clients/[id]/portal/[accessId]/route";
import { GET as listCustomerPortal, POST as createCustomerPortal } from "@/app/api/clients/[id]/portal/route";
import { POST as amendmentLinkRoute } from "@/app/api/portal/[token]/amendments/[amendmentId]/route";
import { GET as fileRoute } from "@/app/api/portal/[token]/files/[kind]/[fileId]/route";
import { GET as portalRoute } from "@/app/api/portal/[token]/route";

let A: Tenant;
let B: Tenant;
let martin: string;
let dupont: string;
let axa: string;
let clio: string;
let storageDir = "";
const originalStorageDir = process.env.LOCAL_STORAGE_DIR;
const oid = (value: string) => new mongoose.Types.ObjectId(value);
const DAY = 24 * 60 * 60 * 1000;

const tokenOf = (url: string) => url.split("/portal/")[1];
const view = (token: string) => portalRoute(request(`/api/portal/${token}`), { params: Promise.resolve({ token }) });
const file = (token: string, kind: string, fileId: string) => fileRoute(request(`/api/portal/${token}/files/${kind}/${fileId}`), { params: Promise.resolve({ token, kind, fileId }) });
const amendmentLink = (token: string, amendmentId: string) => amendmentLinkRoute(request(`/api/portal/${token}/amendments/${amendmentId}`, "POST"), { params: Promise.resolve({ token, amendmentId }) });
const createCustomer = (clientId: string, body: unknown) => createCustomerPortal(request(`/api/clients/${clientId}/portal`, "POST", body), params(clientId));
const accessParams = (id: string, accessId: string) => ({ params: Promise.resolve({ id, accessId }) });

beforeAll(async () => {
  await startMongo();
  storageDir = await mkdtemp(path.join(os.tmpdir(), "roby-portal-"));
  process.env.LOCAL_STORAGE_DIR = storageDir;
});
afterAll(async () => {
  await stopMongo();
  await rm(storageDir, { recursive: true, force: true });
  if (originalStorageDir === undefined) delete process.env.LOCAL_STORAGE_DIR;
  else process.env.LOCAL_STORAGE_DIR = originalStorageDir;
});
beforeEach(async () => {
  await clearDb();
  clearOutbox();
  resetMemoryRateLimits();
  A = await seedGarageTenant("Garage Alpha");
  B = await seedGarageTenant("Garage Beta");
  session.user = A.admin;
  martin = String((await makeClient({ userId: A.admin.id, companyId: A.companyId, fullName: "Jean Martin", email: "jean@client.test" }))._id);
  dupont = String((await makeClient({ userId: A.admin.id, companyId: A.companyId, fullName: "Marie Dupont", email: "marie@client.test" }))._id);
  axa = String((await makeClient({ userId: A.admin.id, companyId: A.companyId, fullName: "AXA Luxembourg", email: "sinistres@axa.test" }))._id);
  clio = String((await Vehicle.create({ companyId: A.companyId, clientId: martin, plate: "AB-123-CD", plateKey: "AB123CD", make: "Renault", model: "Clio", mileageKm: 84000, createdBy: oid(A.admin.id) }))._id);
});

describe("customer portal", () => {
  it("creates an e-mailed link (token hashed, audited) and shows only the customer's own records", async () => {
    const created = await createCustomer(martin, { send: true, expiresInDays: 30 });
    expect(created.status, JSON.stringify(await created.clone().json())).toBe(201);
    const body = await created.json();
    expect(body.url).toMatch(/^http:\/\/localhost\/portal\/[A-Za-z0-9_-]{43}$/);
    expect(body.item).toMatchObject({ kind: "customer", status: "active", email: "jean@client.test" });
    const token = tokenOf(body.url);
    const stored = await PortalAccess.findById(body.item._id).lean<{ tokenHash: string }>();
    expect(stored!.tokenHash).toBe(hashExternalToken(token));
    expect(JSON.stringify(stored)).not.toContain(token);
    const outbox = getOutbox();
    expect(outbox).toHaveLength(1);
    expect(outbox[0].to).toEqual(["jean@client.test"]);
    expect(outbox[0].html).toContain(body.url);
    expect(await AuditLog.countDocuments({ companyId: A.companyId, entityType: "portalAccess", action: { $in: ["created", "emailed"] } })).toBe(2);

    // Records of Martin, and of Dupont (must never show).
    const now = Date.now();
    await Project.collection.insertMany([
      { companyId: A.companyId, clientId: oid(martin), vehicleId: oid(clio), number: "OR-1", name: "Vidange", status: "in_progress", workflowStep: "waiting_parts", notes: "INTERNAL-NOTE", repairOrder: { diagnosis: "SECRET-DIAG", expectedCompletionAt: new Date(now + 2 * DAY) }, deletedAt: null, updatedAt: new Date() },
      { companyId: A.companyId, clientId: oid(dupont), number: "OR-9", name: "Dupont job", status: "in_progress", workflowStep: "repairing", deletedAt: null, updatedAt: new Date() },
    ]);
    await Quote.collection.insertMany([
      { companyId: A.companyId, user: oid(A.admin.id), clientId: oid(martin), quoteNumber: "D-1", status: "sent", date: new Date(), totalIncludingTax: 12000, signatureToken: "sign-token-1", signatureTokenExpiry: new Date(now + DAY) },
      { companyId: A.companyId, user: oid(A.admin.id), clientId: oid(martin), quoteNumber: "D-2", status: "sent", date: new Date(), totalIncludingTax: 5000, signatureToken: "sign-token-2", signatureTokenExpiry: new Date(now - DAY) },
      { companyId: A.companyId, user: oid(A.admin.id), clientId: oid(martin), quoteNumber: "D-DRAFT", status: "draft", date: new Date(), totalIncludingTax: 1 },
      { companyId: A.companyId, user: oid(A.admin.id), clientId: oid(dupont), quoteNumber: "D-DUPONT", status: "sent", date: new Date(), totalIncludingTax: 1 },
    ]);
    const invoice = await Invoice.collection.insertOne({ companyId: A.companyId, userId: oid(A.admin.id), clientId: oid(martin), vehicleId: oid(clio), invoiceNumber: "F-1", status: "partial_paid", date: new Date(), totalIncludingTax: 30000, paymentToken: "pay-token-1", paymentTokenExpiry: new Date(now + DAY) });
    await Payment.collection.insertOne({ companyId: A.companyId, userId: oid(A.admin.id), invoiceId: invoice.insertedId, amount: 10000, status: "succeeded" });
    await Invoice.collection.insertOne({ companyId: A.companyId, userId: oid(A.admin.id), clientId: oid(dupont), invoiceNumber: "F-DUPONT", status: "unpaid", date: new Date(), totalIncludingTax: 1 });
    await VehicleReminder.collection.insertOne({ companyId: A.companyId, vehicleId: oid(clio), clientId: oid(martin), kind: "service", status: "open", dueDate: new Date(now + 20 * DAY), dueMileageKm: 90000 });

    const response = await view(token);
    expect(response.status, JSON.stringify(await response.clone().json())).toBe(200);
    expect(response.headers.get("cache-control")).toBe("no-store");
    const item = (await response.json()).item;
    const text = JSON.stringify(item);
    expect(text).not.toMatch(/INTERNAL-NOTE|SECRET-DIAG|DUPONT|Dupont|D-DRAFT/);
    expect(item).toMatchObject({ kind: "customer", companyName: "Garage Alpha", customerName: "Jean Martin" });
    expect(item.vehicles).toEqual([expect.objectContaining({ plate: "AB-123-CD", label: "Renault Clio", mileageKm: 84000 })]);
    expect(item.repairOrders).toEqual([expect.objectContaining({ number: "OR-1", step: "waiting_parts", plate: "AB-123-CD" })]);
    expect(item.quotes.map((quote: { number: string; signUrl: string | null }) => [quote.number, quote.signUrl])).toEqual(
      expect.arrayContaining([
        ["D-1", "http://localhost/sign/sign-token-1"],
        ["D-2", null],
      ])
    );
    expect(item.quotes).toHaveLength(2);
    expect(item.invoices).toEqual([expect.objectContaining({ number: "F-1", totalInclTax: 30000, paid: 10000, outstanding: 20000, payUrl: "http://localhost/pay/pay-token-1" })]);
    expect(item.reminders).toEqual([expect.objectContaining({ kind: "service", plate: "AB-123-CD", dueMileageKm: 90000, overdue: false })]);
    expect((await PortalAccess.findById(body.item._id).lean<{ accessCount: number }>())!.accessCount).toBe(1);

    // PDFs: only the customer's own records.
    const dupontQuote = await Quote.findOne({ quoteNumber: "D-DUPONT" }).lean<{ _id: unknown }>();
    expect((await file(token, "quote", String(dupontQuote!._id))).status).toBe(404);
    expect((await file(token, "document", String(dupontQuote!._id))).status).toBe(404);
  });

  it("opens additional work for approval with a fresh signing link, only for the customer's orders", async () => {
    const token = tokenOf((await (await createCustomer(martin, {})).json()).url);
    const order = await Project.collection.insertOne({ companyId: A.companyId, clientId: oid(martin), number: "OR-1", name: "Freins", status: "in_progress", deletedAt: null, updatedAt: new Date() });
    const foreignOrder = await Project.collection.insertOne({ companyId: A.companyId, clientId: oid(dupont), number: "OR-2", name: "x", status: "in_progress", deletedAt: null, updatedAt: new Date() });
    const signing = { tokenHash: "a".repeat(64), tokenExpiresAt: new Date(Date.now() + 5 * DAY), usedAt: null };
    const extra = await Amendment.collection.insertOne({ companyId: A.companyId, projectId: order.insertedId, number: "AVN-2026-001", title: "Disques AV", status: "sent", totals: { netExclTax: 20000, vat: 3400, netInclTax: 23400 }, validUntil: new Date(Date.now() + 4 * DAY), signing, deletedAt: null, createdAt: new Date() });
    const foreign = await Amendment.collection.insertOne({ companyId: A.companyId, projectId: foreignOrder.insertedId, title: "Other", status: "sent", totals: { netInclTax: 1 }, signing: { ...signing, tokenHash: "b".repeat(64) }, deletedAt: null, createdAt: new Date() });

    const item = (await (await view(token)).json()).item;
    expect(item.additionalWork).toEqual([expect.objectContaining({ title: "Disques AV", repairOrder: "OR-1", totalInclTax: 23400, status: "sent", canSign: true })]);

    const opened = await amendmentLink(token, String(extra.insertedId));
    expect(opened.status).toBe(200);
    const url = (await opened.json()).url as string;
    const raw = url.split("/amendment/")[1];
    const after = await Amendment.findById(extra.insertedId).lean<{ signing: { tokenHash: string; tokenExpiresAt: Date } }>();
    expect(after!.signing.tokenHash).toBe(hashExternalToken(raw));
    expect(after!.signing.tokenExpiresAt.getTime()).toBe(signing.tokenExpiresAt.getTime());
    expect((await amendmentLink(token, String(foreign.insertedId))).status).toBe(404);

    await Amendment.updateOne({ _id: extra.insertedId }, { $set: { status: "accepted", "signing.usedAt": new Date() } });
    expect((await amendmentLink(token, String(extra.insertedId))).status).toBe(404);
  });

  it("revoked, expired and unknown links answer 404; other companies cannot list or revoke", async () => {
    const created = await (await createCustomer(martin, {})).json();
    const token = tokenOf(created.url);
    expect((await view(token)).status).toBe(200);

    session.user = B.admin;
    expect((await listCustomerPortal(request(`/api/clients/${martin}/portal`), params(martin))).status).toBe(404);
    expect((await revokeCustomerRoute(request(`/api/clients/${martin}/portal/${created.item._id}`, "DELETE"), accessParams(martin, created.item._id))).status).toBe(404);
    session.user = A.admin;

    const listed = await (await listCustomerPortal(request(`/api/clients/${martin}/portal`), params(martin))).json();
    expect(listed.items).toEqual([expect.objectContaining({ _id: created.item._id, status: "active", accessCount: 1 })]);
    expect(JSON.stringify(listed)).not.toContain(token);

    const revoked = await revokeCustomerRoute(request(`/api/clients/${martin}/portal/${created.item._id}`, "DELETE"), accessParams(martin, created.item._id));
    expect(revoked.status).toBe(200);
    expect((await revoked.json()).item.status).toBe("revoked");
    expect((await view(token)).status).toBe(404);

    const second = tokenOf((await (await createCustomer(martin, {})).json()).url);
    await PortalAccess.updateMany({ revokedAt: null }, { $set: { expiresAt: new Date(Date.now() - 1000) } });
    expect((await view(second)).status).toBe(404);
    expect((await view("x".repeat(43))).status).toBe(404);
    expect((await view("short")).status).toBe(404);

    // A send needs an address.
    const nobody = String((await makeClient({ userId: A.admin.id, companyId: A.companyId, fullName: "Sans Mail" }))._id);
    await Client.collection.updateOne({ _id: oid(nobody) }, { $set: { email: null } });
    expect((await createCustomer(nobody, { send: true })).status).toBe(400);
  });
});

describe("claim portal", () => {
  async function claimWithDocuments() {
    const claim = await createClaimRoute(request("/api/claims", "POST", { type: "accident", clientId: martin, vehicleId: clio, insurerId: axa, claimReference: "AXA-778", circumstances: "INTERNAL-CIRCUMSTANCES" }));
    expect(claim.status, JSON.stringify(await claim.clone().json())).toBe(201);
    const claimId = (await claim.json()).item._id as string;
    const ids: string[] = [];
    for (const name of ["expertise.pdf", "facture-interne.pdf"]) {
      const key = buildCompanyStorageKey({ companyId: A.companyId, area: "documents", fileName: name });
      await getStorageDriver().putObject({ key, body: Buffer.from("%PDF-1.4"), contentType: "application/pdf" });
      const added = await addDocRoute(request(`/api/claims/${claimId}/documents`, "POST", { storageKey: key, fileName: name, mimeType: "application/pdf", kind: "other", name }), params(claimId));
      expect(added.status, JSON.stringify(await added.clone().json())).toBe(201);
      ids.push((await added.json()).item.documents.find((ref: { documentId: string }) => !ids.includes(ref.documentId)).documentId);
    }
    return { claimId, shared: ids[0], hidden: ids[1] };
  }

  it("shares only the chosen documents with the insurer, never notes or the history", async () => {
    const { claimId, shared, hidden } = await claimWithDocuments();
    const created = await createClaimPortal(request(`/api/claims/${claimId}/portal`, "POST", { recipient: "insurer", documentIds: [shared] }), params(claimId));
    expect(created.status, JSON.stringify(await created.clone().json())).toBe(201);
    const body = await created.json();
    expect(body.item).toMatchObject({ kind: "claim", recipient: "insurer", email: "sinistres@axa.test", documentCount: 1, emailedAt: expect.any(String) });
    expect(getOutbox()[0].to).toEqual(["sinistres@axa.test"]);
    const claim = await InsuranceClaim.findById(claimId).lean<{ history: Array<{ kind: string; data: { portal?: boolean } }> }>();
    expect(claim!.history.at(-1)).toMatchObject({ kind: "sent", data: { portal: true } });

    const token = tokenOf(body.url);
    const response = await view(token);
    expect(response.status).toBe(200);
    const item = (await response.json()).item;
    expect(item).toMatchObject({ kind: "claim", recipient: "insurer", claim: expect.objectContaining({ type: "accident", claimReference: "AXA-778" }), vehicle: expect.objectContaining({ plate: "AB-123-CD" }) });
    expect(item.documents.map((document: { _id: string }) => document._id)).toEqual([shared]);
    expect(JSON.stringify(item)).not.toMatch(/INTERNAL-CIRCUMSTANCES|history|facture-interne/);

    const download = await file(token, "document", shared);
    expect([200, 302, 307]).toContain(download.status);
    expect((await file(token, "document", hidden)).status).toBe(404);
    expect((await file(token, "invoice", shared)).status).toBe(404);

    const listed = await (await listClaimPortal(request(`/api/claims/${claimId}/portal`), params(claimId))).json();
    expect(listed.items).toHaveLength(1);
    expect((await revokeClaimRoute(request(`/api/claims/${claimId}/portal/${body.item._id}`, "DELETE"), accessParams(claimId, body.item._id))).status).toBe(200);
    expect((await file(token, "document", shared)).status).toBe(404);
  });

  it("refuses documents of another claim and a recipient with no contact on the claim", async () => {
    const { claimId } = await claimWithDocuments();
    const other = await claimWithDocuments();
    expect((await createClaimPortal(request(`/api/claims/${claimId}/portal`, "POST", { recipient: "insurer", documentIds: [other.shared], send: false }), params(claimId))).status).toBe(400);
    expect((await createClaimPortal(request(`/api/claims/${claimId}/portal`, "POST", { recipient: "expert", documentIds: [], send: false }), params(claimId))).status).toBe(400);
    expect((await createClaimPortal(request(`/api/claims/${claimId}/portal`, "POST", { recipient: "other", send: true }), params(claimId))).status).toBe(400);
    const ok = await createClaimPortal(request(`/api/claims/${claimId}/portal`, "POST", { recipient: "other", email: "expert@cabinet.test", documentIds: [] }), params(claimId));
    expect(ok.status).toBe(201);
    session.user = B.admin;
    expect((await listClaimPortal(request(`/api/claims/${claimId}/portal`), params(claimId))).status).toBe(404);
  });
});
