/**
 * Client spec 21 Dec 2026 §1.3 / §7 (G3) acceptance: a quote sent to 1 main recipient + 2 copies reaches the 3
 * addresses; only the main recipient gets the signing link (the copies get the PDF and a notice); the send history
 * lists the 3 recipients; the first signature locks the quote (a second one is refused, 409).
 */
import mongoose from "mongoose";
import { NextRequest } from "next/server";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import Quote from "@/db/models/Quote";
import { listDocumentSends } from "@/db/repository/document-send";
import { clearOutbox, getOutbox } from "@/lib/testing/outbox";
import { makeClient, makeCompany, makeCompanyProfile, makeQuote, makeUser, setCompanyOwner } from "@/tests/setup/factories";
import { clearDb, startMongo, stopMongo } from "@/tests/setup/mongo";

const session: { user: Record<string, unknown> | null } = { user: null };
vi.mock("@/utils/middlewares/useMe", () => {
  const getMe = async () => (session.user ? { success: true, message: "ok", user: session.user } : { success: false, message: "Unauthorized" });
  return { default: getMe, useMe: getMe };
});

import { POST as sendQuoteRoute } from "@/app/api/quotes/[id]/send/route";
import { POST as signRoute } from "@/app/api/sign/[token]/route";

// 1×1 transparent PNG.
const PNG = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=";
const savedMode = process.env.PDF_RENDER_MODE;

const post = (url: string, body: unknown) => new NextRequest(new URL(url, "http://localhost"), { method: "POST", body: JSON.stringify(body), headers: { "content-type": "application/json" } });

let world: { companyId: mongoose.Types.ObjectId; adminId: mongoose.Types.ObjectId; client: Awaited<ReturnType<typeof makeClient>> };

beforeAll(async () => {
  await startMongo();
});
afterAll(async () => {
  await stopMongo();
});
beforeEach(async () => {
  await clearDb();
  clearOutbox();
  process.env.PDF_RENDER_MODE = "inline";
  const company = await makeCompany({ name: "Étanchéité SARL" });
  const companyId = company._id as mongoose.Types.ObjectId;
  const admin = await makeUser({ companyId, role: "administrator", locale: "fr" });
  await setCompanyOwner(companyId, admin._id);
  await makeCompanyProfile({ ownerUserId: admin._id, companyId, companyName: "Étanchéité SARL" });
  const client = await makeClient({ userId: admin._id, companyId, email: "conducteur@eg.lu" });
  world = { companyId, adminId: admin._id as mongoose.Types.ObjectId, client };
  session.user = { id: String(admin._id), name: admin.name, email: admin.email, role: "administrator", companyId: String(companyId), locale: "fr" };
});
afterEach(() => {
  if (savedMode === undefined) delete process.env.PDF_RENDER_MODE;
  else process.env.PDF_RENDER_MODE = savedMode;
});

describe("G3 quote to 1 main recipient + 2 Cc", () => {
  it("reaches the 3 addresses, only the main one can sign, the second signature is refused", async () => {
    const quote = await makeQuote({ userId: world.adminId, companyId: world.companyId, client: world.client, sequence: 1 });
    const response = await sendQuoteRoute(
      post(`/api/quotes/${quote._id}/send`, { recipients: { to: "conducteur@eg.lu", cc: ["Chef@EG.lu", "moa@ville.lu"] }, locale: "fr" }),
      { params: Promise.resolve({ id: String(quote._id) }) }
    );
    const body = await response.json();
    expect(response.status).toBe(200);
    const token = String(body.signUrl).split("/").pop() as string;

    const outbox = getOutbox();
    expect(outbox.map((mail) => mail.to).flat().sort()).toEqual(["chef@eg.lu", "conducteur@eg.lu", "moa@ville.lu"]);
    const main = outbox.find((mail) => mail.to.includes("conducteur@eg.lu"))!;
    expect(main.text).toContain(token);
    for (const copy of outbox.filter((mail) => !mail.to.includes("conducteur@eg.lu"))) {
      expect(copy.text).not.toContain(token);
      expect(copy.html ?? "").not.toContain(token);
      expect(copy.text).toContain("conducteur@eg.lu"); // « Copie pour information. Destinataire principal : … »
      expect(copy.attachments[0]).toMatchObject({ filename: "DEV-2026-001.pdf", contentType: "application/pdf" });
    }

    const [send] = await listDocumentSends(world.companyId, ["quote"], quote._id as mongoose.Types.ObjectId);
    expect(send.status).toBe("sent");
    expect(send.recipients.map((recipient) => [recipient.email, recipient.role])).toEqual([
      ["conducteur@eg.lu", "to"],
      ["chef@eg.lu", "cc"],
      ["moa@ville.lu", "cc"],
    ]);

    const sign = (signerName: string) =>
      signRoute(post(`/api/sign/${token}`, { signatureDataUrl: PNG, signerName, approved: true, locale: "fr" }), { params: Promise.resolve({ token }) });
    expect((await sign("Jean Conducteur")).status).toBe(200);
    expect((await Quote.findOne({ _id: quote._id }).lean<{ status: string } | null>())?.status).toBe("accepted");
    const second = await sign("Autre Signataire");
    expect(second.status).toBe(409);
  });

  it("refuses a copy that repeats the main recipient, and an invalid address", async () => {
    const quote = await makeQuote({ userId: world.adminId, companyId: world.companyId, client: world.client, sequence: 2 });
    const params = { params: Promise.resolve({ id: String(quote._id) }) };
    const sentBefore = getOutbox().filter((mail) => (mail.subject ?? "").includes("DEV-2026-002")).length;
    const duplicate = await sendQuoteRoute(post(`/api/quotes/${quote._id}/send`, { recipients: { to: "a@eg.lu", cc: ["A@eg.lu"] } }), params);
    expect(duplicate.status).toBe(400);
    const invalid = await sendQuoteRoute(post(`/api/quotes/${quote._id}/send`, { recipients: { to: "a@eg.lu", cc: ["pas-une-adresse"] } }), { params: Promise.resolve({ id: String(quote._id) }) });
    expect(invalid.status).toBe(400);
    expect(getOutbox().filter((mail) => (mail.subject ?? "").includes("DEV-2026-002"))).toHaveLength(sentBefore);
    expect(await listDocumentSends(world.companyId, ["quote"], quote._id as mongoose.Types.ObjectId)).toEqual([]);
  });
});
