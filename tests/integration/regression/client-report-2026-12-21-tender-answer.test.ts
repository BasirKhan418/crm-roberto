/**
 * Client spec 21 Dec 2026 §2 / §7 (AO1–AO6) acceptance, through the route handlers:
 *  - import with the §2.2 information → « Reçu »; a price typed → « En chiffrage »;
 *  - prices typed on the bordereau positions; zones moved / added; global percentage, VAT, letter terms saved;
 *  - priced bordereau = a copy of the original with the prices (the original untouched); offer letter PDF;
 *  - answer sent to the sender + Cc (one e-mail each, with the files) → « Répondu », history recorded;
 *  - « Marquer comme accepté » (channel, date) → quantities / prices renegotiated → « Convertir en devis »: the quote
 *    keeps the numbering 8.1… and the prices, the discount becomes its overall discount;
 *  - « Refusé » with a reason; a closed tender cannot be answered;
 *  - deadline reminder 3 days / 1 day before; company document expiry reminder 30 / 7 days before.
 */
import { createHash } from "crypto";
import { readFileSync } from "fs";
import path from "path";

import mongoose from "mongoose";
import { NextRequest } from "next/server";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import Company from "@/db/models/Company";
import DocumentModel from "@/db/models/Document";
import Notification from "@/db/models/Notification";
import Quote from "@/db/models/Quote";
import TenderDocument from "@/db/models/TenderDocument";
import { listDocumentSends } from "@/db/repository/document-send";
import { createTender, getTender } from "@/db/repository/tender";
import { responseInfoForCreate } from "@/db/repository/tender-response";
import { runDocumentExpiryPass } from "@/lib/documents/expiry-pass";
import { getStorageDriver } from "@/lib/storage/driver";
import { buildCompanyStorageKey } from "@/lib/storage/keys";
import { readPdfTextItems } from "@/lib/tenders/extract/pdf-text";
import { runTenderDeadlinePass } from "@/lib/tenders/deadline-pass";
import { processTenderExtraction } from "@/lib/tenders/process";
import { toRowEdits, type EditorRow } from "@/lib/tenders/review-editor";
import { clearOutbox, getOutbox } from "@/lib/testing/outbox";
import { makeClient, makeCompanyProfile } from "@/tests/setup/factories";
import { clearDb, startMongo, stopMongo } from "@/tests/setup/mongo";

import { seedTenant, type Tenant } from "../custom-fields/helpers";

const session: { user: Record<string, unknown> | null } = { user: null };
vi.mock("@/utils/middlewares/useMe", () => {
  const getMe = async () => (session.user ? { success: true, message: "ok", user: session.user } : { success: false, message: "Unauthorized" });
  return { default: getMe, useMe: getMe };
});

import { POST as answerRoute } from "@/app/api/tenders/[id]/answer/route";
import { POST as offerLetterRoute } from "@/app/api/tenders/[id]/offer-letter/route";
import { POST as pricedFileRoute } from "@/app/api/tenders/[id]/priced-file/route";
import { PUT as pricingRoute } from "@/app/api/tenders/[id]/pricing/route";
import { POST as statusRoute } from "@/app/api/tenders/[id]/response-status/route";
import { PATCH as rowsRoute } from "@/app/api/tenders/[id]/rows/route";
import { POST as validateRoute } from "@/app/api/tenders/[id]/validate/route";
import { PUT as zonesRoute } from "@/app/api/tenders/[id]/zones/route";

const FILE = "bordereau-soumission-etancheite.pdf";
const BYTES = readFileSync(path.join(process.cwd(), "tests", "fixtures", "tenders", FILE));
const ORIGINAL_DRIVER = process.env.STORAGE_DRIVER;
const savedMode = process.env.PDF_RENDER_MODE;

let A: Tenant;
let clientId: string;

const request = (method: string, url: string, body?: unknown) =>
  new NextRequest(new URL(url, "http://localhost"), { method, ...(body === undefined ? {} : { body: JSON.stringify(body), headers: { "content-type": "application/json" } }) });
const ctx = (id: string) => ({ params: Promise.resolve({ id }) });

async function importBordereau(response: Record<string, unknown> = {}) {
  const storageKey = buildCompanyStorageKey({ companyId: A.companyId, area: "tenders", fileName: FILE });
  await getStorageDriver().putObject({ key: storageKey, body: BYTES, contentType: "application/pdf" });
  const created = await createTender({
    companyId: A.companyId,
    scope: A.scope,
    createdBy: A.admin.id,
    title: "Lot 8 Étanchéité - Résidence Les Tilleuls",
    clientId,
    original: { storageKey, fileName: FILE, mimeType: "application/pdf", sizeBytes: BYTES.length, sha256: createHash("sha256").update(BYTES).digest("hex"), pageCount: 4 },
    sourceType: "pdf_text",
    response: responseInfoForCreate(
      {
        senderEmail: "conducteur@eg-batiment.lu",
        ccEmails: ["achats@eg-batiment.lu", "moe@archi.lu"],
        contact: { name: "M. Weber", email: "conducteur@eg-batiment.lu", phone: "+352 691 000 000" },
        projectReference: "TIL-2026-08",
        siteLocation: "Strassen",
        lot: "Lot 8 - Étanchéité",
        submissionDeadline: "2027-01-15",
        ...response,
      },
      []
    ),
  });
  if (!created.success) throw new Error(created.message);
  const id = String(created.data.tender._id);
  const processed = await processTenderExtraction({ companyId: String(A.companyId), tenderId: id });
  expect(processed.status).toBe("review");
  return (await getTender({ companyId: A.companyId, id }))!;
}

/** Prices typed on every position: 8.1 → 24,50 €, then +12,50 € per position (rows checked, like « Tout vérifier »). */
function priced(rows: readonly EditorRow[]): EditorRow[] {
  let price = 2450;
  return rows.map((row) => {
    if (row.kind !== "item") return { ...row, verified: true };
    const next = { ...row, unitPriceExcludingTax: price, verified: true };
    price += 1250;
    return next;
  });
}

beforeAll(async () => {
  process.env.STORAGE_DRIVER = "local";
  process.env.LOCAL_STORAGE_DIR = `${process.cwd()}/.local-storage/test-tender-answer`;
  await startMongo();
});
afterAll(async () => {
  process.env.STORAGE_DRIVER = ORIGINAL_DRIVER;
  await stopMongo();
});
beforeEach(async () => {
  await clearDb();
  clearOutbox();
  process.env.PDF_RENDER_MODE = "inline";
  A = await seedTenant("Étanchéité Alpha");
  await Company.updateOne({ _id: A.companyId }, { $set: { "featureFlags.construction": true } });
  await makeCompanyProfile({ ownerUserId: new mongoose.Types.ObjectId(A.admin.id), companyId: A.companyId, companyName: "Étanchéité Alpha SARL" });
  clientId = String((await makeClient({ userId: A.admin.id, companyId: A.companyId, email: "conducteur@eg-batiment.lu" }))._id);
  session.user = { ...A.admin, locale: "fr" };
});
afterEach(() => {
  if (savedMode === undefined) delete process.env.PDF_RENDER_MODE;
  else process.env.PDF_RENDER_MODE = savedMode;
});

describe("AO1–AO5 answer to the general contractor", () => {
  it("prices on the original, sends the priced bordereau + letter, then accepts and converts with the numbering and prices", async () => {
    const tender = await importBordereau();
    const id = String(tender._id);
    expect(tender.responseStatus).toBe("received");
    expect((tender.zones ?? []).length).toBeGreaterThan(0);
    // §2.3 through the real import (AI on): no « P.u.e.t.l. » / « Marque et produit » / « joindre) » text line.
    expect(tender.rows.filter((row) => !row.hidden && /p\.u\.e\.t\.l|marque et produit|joindre\)/i.test(row.description))).toEqual([]);
    expect(tender.rows.filter((row) => row.kind === "item").map((row) => row.number)).toEqual(["8.1", "8.2", "8.3", "8.4", "8.5", "8.6"]);
    expect(tender.rows.filter((row) => row.requiresDatasheet).map((row) => row.number)).toEqual(["8.1", "8.2", "8.3", "8.5"]);

    // Prices typed (table or zones: same rows) → « En chiffrage ».
    const rows = priced(tender.rows as EditorRow[]);
    let response = await rowsRoute(request("PATCH", `/api/tenders/${id}/rows`, { rows: toRowEdits(rows), baseUpdatedAt: tender.updatedAt }), ctx(id));
    expect(response.status).toBe(200);
    let body = await response.json();
    expect(body.tender.responseView.responseStatus).toBe("pricing");
    const baseUpdatedAt = body.tender.updatedAt as string;

    // A zone moved by the user and a free text zone added; the global discount and the letter terms.
    const zones = [...(tender.zones ?? [])];
    zones[0] = { ...zones[0], bbox: [zones[0].bbox[0] - 2, zones[0].bbox[1], zones[0].bbox[2] + 4, zones[0].bbox[3]], userPlaced: true };
    zones.push({ zoneId: "free-1", rowId: null, kind: "free_text", page: 4, bbox: [60, 700, 160, 14], userPlaced: true, fontSize: null, text: "Strassen, le 10/01/2027" });
    response = await zonesRoute(request("PUT", `/api/tenders/${id}/zones`, { zones }), ctx(id));
    expect(response.status).toBe(200);
    response = await pricingRoute(request("PUT", `/api/tenders/${id}/pricing`, { adjustmentPercent: -3, vatRate: 17, validityDays: 60, leadTime: "3 semaines après commande", reservations: "Support livré propre et sec." }), ctx(id));
    expect(response.status).toBe(200);
    // Zones and terms do not move updatedAt: the screen's next row save is not a false conflict.
    expect((await getTender({ companyId: A.companyId, id }))!.updatedAt.toISOString()).toBe(new Date(baseUpdatedAt).toISOString());

    // Priced bordereau: a copy with the amounts, the original untouched.
    response = await pricedFileRoute(request("POST", `/api/tenders/${id}/priced-file`), ctx(id));
    expect(response.status).toBe(200);
    body = await response.json();
    expect(body.file.fileName).toBe("bordereau-soumission-etancheite - chiffré.pdf");
    const stored = (await TenderDocument.findById(id).lean<{ pricedFile: { storageKey: string }; original: { storageKey: string } }>())!;
    const stamped = await readAll(stored.pricedFile.storageKey);
    expect(Buffer.compare(await readAll(stored.original.storageKey), BYTES)).toBe(0);
    const text = (await readPdfTextItems(new Uint8Array(stamped))).map((page) => page.items.map((item) => item.text).join(" ")).join(" ");
    expect(text).toContain("24,50 €");
    expect(text).toContain("vingt-quatre euros cinquante centimes");
    expect(text).toContain("Strassen, le 10/01/2027");

    // Offer letter.
    response = await offerLetterRoute(request("POST", `/api/tenders/${id}/offer-letter`), ctx(id));
    expect(response.status).toBe(200);

    // Answer: À = the sender, Cc = the other recipients; one e-mail each with both files.
    response = await answerRoute(
      request("POST", `/api/tenders/${id}/answer`, {
        to: "conducteur@eg-batiment.lu",
        cc: ["achats@eg-batiment.lu", "moe@archi.lu"],
        subject: "Offre de prix — Lot 8",
        message: "Madame, Monsieur, veuillez trouver ci-joint notre offre.",
        attachments: { pricedFile: true, offerLetter: true, attachmentIds: [], companyDocumentIds: [] },
      }),
      ctx(id)
    );
    expect(response.status).toBe(200);
    body = await response.json();
    expect(body.tender.responseView.responseStatus).toBe("answered");
    const mails = getOutbox().filter((mail) => (mail.subject ?? "").includes("Offre de prix"));
    expect(mails.map((mail) => mail.to).flat().sort()).toEqual(["achats@eg-batiment.lu", "conducteur@eg-batiment.lu", "moe@archi.lu"]);
    for (const mail of mails) {
      expect(mail.attachments.map((file) => file.filename)).toEqual(expect.arrayContaining(["bordereau-soumission-etancheite - chiffré.pdf", expect.stringMatching(/^Lettre d’offre - .+\.pdf$/)]));
      // A copy names the main recipient (same as the quote copies); the main e-mail does not.
      const copy = mail.to[0] !== "conducteur@eg-batiment.lu";
      expect(mail.text?.includes("Destinataire principal : conducteur@eg-batiment.lu") ?? false).toBe(copy);
    }
    const sends = await listDocumentSends(A.companyId, ["tender_response"], new mongoose.Types.ObjectId(id));
    expect(sends[0].recipients.map((recipient) => `${recipient.role}:${recipient.email}`)).toEqual(["to:conducteur@eg-batiment.lu", "cc:achats@eg-batiment.lu", "cc:moe@archi.lu"]);

    // « Marquer comme accepté » by phone.
    response = await statusRoute(request("POST", `/api/tenders/${id}/response-status`, { status: "accepted", acceptance: { channel: "phone", date: "2027-01-20", contactName: "M. Weber" } }), ctx(id));
    expect(response.status).toBe(200);
    body = await response.json();
    expect(body.tender.responseView.acceptance).toMatchObject({ channel: "phone", date: "2027-01-20", contactName: "M. Weber" });

    // Negotiation: 8.1 quantity and price changed before converting.
    const current = (await getTender({ companyId: A.companyId, id }))!;
    const negotiated = (current.rows as EditorRow[]).map((row) => (row.number === "8.1" ? { ...row, quantity: 400, unitPriceExcludingTax: 2300 } : row));
    // Client report 24 Dec 2026 P1-05: prices already sent only change once the user confirmed it.
    response = await rowsRoute(request("PATCH", `/api/tenders/${id}/rows`, { rows: toRowEdits(negotiated), baseUpdatedAt: current.updatedAt }), ctx(id));
    expect(response.status).toBe(409);
    response = await rowsRoute(request("PATCH", `/api/tenders/${id}/rows`, { rows: toRowEdits(negotiated), baseUpdatedAt: current.updatedAt, confirmSentChange: true }), ctx(id));
    expect(response.status).toBe(200);

    response = await validateRoute(request("POST", `/api/tenders/${id}/validate`, { clientId, defaultVatRate: 17 }), ctx(id));
    expect(response.status).toBe(201);
    body = await response.json();
    const quote = (await Quote.findById(body.quote._id).lean<{ lineItems: Array<{ number?: string | null; name: string; kind: string; quantity: number; unitPriceExcludingTax: number }>; globalDiscountPercent?: number }>())!;
    const items = quote.lineItems.filter((line) => line.kind === "item");
    expect(items.map((line) => line.number)).toEqual(["8.1", "8.2", "8.3", "8.4", "8.5", "8.6"]);
    expect(items[0]).toMatchObject({ quantity: 400, unitPriceExcludingTax: 2300 });
    expect(items[1].unitPriceExcludingTax).toBe(3700);
    expect(quote.globalDiscountPercent).toBe(3);
    // No carry-over line and no fill-in line in the quote.
    expect(quote.lineItems.some((line) => /reporter|^report|p\.u\.e\.t\.l|marque et produit/i.test(line.name))).toBe(false);
  });

  it("refuses with a reason, and a closed tender cannot be answered", async () => {
    const tender = await importBordereau();
    const id = String(tender._id);
    let response = await statusRoute(request("POST", `/api/tenders/${id}/response-status`, { status: "refused", reason: "Prix trop élevé" }), ctx(id));
    expect(response.status).toBe(200);
    const body = await response.json();
    expect(body.tender.responseView).toMatchObject({ responseStatus: "refused", closure: { reason: "Prix trop élevé" } });
    response = await answerRoute(
      request("POST", `/api/tenders/${id}/answer`, { to: "conducteur@eg-batiment.lu", cc: [], subject: "x", message: "y", attachments: { pricedFile: false, offerLetter: false, attachmentIds: [], companyDocumentIds: [] } }),
      ctx(id)
    );
    expect(response.status).toBe(409);
    expect(getOutbox()).toHaveLength(0);
  });

  it("refuses an answer to an invalid or duplicated copy address, without sending anything", async () => {
    const tender = await importBordereau();
    const id = String(tender._id);
    const response = await answerRoute(
      request("POST", `/api/tenders/${id}/answer`, { to: "conducteur@eg-batiment.lu", cc: ["Conducteur@EG-batiment.lu"], subject: "x", message: "y", attachments: { pricedFile: false, offerLetter: false, attachmentIds: [], companyDocumentIds: [] } }),
      ctx(id)
    );
    expect(response.status).toBe(400);
    expect(getOutbox()).toHaveLength(0);
  });

  it("two sends at the same time: one e-mail, the other is refused (client report 27 Dec 2026)", async () => {
    const id = String((await importBordereau())._id);
    const send = () =>
      answerRoute(
        request("POST", `/api/tenders/${id}/answer`, { to: "conducteur@eg-batiment.lu", cc: [], subject: "Offre", message: "Bonjour", attachments: { pricedFile: false, offerLetter: true, attachmentIds: [], companyDocumentIds: [] } }),
        ctx(id)
      );
    const answers = await Promise.all([send(), send()]);
    expect(answers.map((answer) => answer.status).sort()).toEqual([200, 409]);
    expect(await answers.find((answer) => answer.status === 409)!.json()).toMatchObject({ success: false, code: "already_sending" });
    expect(getOutbox()).toHaveLength(1);
  });
});

describe("AO2 / AO6 reminders", () => {
  it("reminds the submission deadline 3 days and 1 day before, once each", async () => {
    const tender = await importBordereau({ submissionDeadline: "2027-01-15" });
    const at = (day: string) => new Date(`${day}T08:00:00.000Z`);
    expect(await runTenderDeadlinePass(at("2027-01-11"))).toEqual({ notified: 0, failed: 0 });
    expect(await runTenderDeadlinePass(at("2027-01-12"))).toEqual({ notified: 1, failed: 0 });
    expect(await runTenderDeadlinePass(at("2027-01-12"))).toEqual({ notified: 0, failed: 0 });
    expect(await runTenderDeadlinePass(at("2027-01-14"))).toEqual({ notified: 1, failed: 0 });
    const notifications = await Notification.find({ type: "tender_deadline", entityId: tender._id }).lean();
    expect(notifications.length).toBeGreaterThanOrEqual(2);
    // An answered tender is not reminded.
    await TenderDocument.updateOne({ _id: tender._id }, { $set: { responseStatus: "answered", "response.deadlineReminders": [] } });
    expect(await runTenderDeadlinePass(at("2027-01-14"))).toEqual({ notified: 0, failed: 0 });
  });

  it("reminds a company document 30 days and 7 days before it expires", async () => {
    const storageKey = buildCompanyStorageKey({ companyId: A.companyId, area: "documents", fileName: "rc.pdf" });
    await DocumentModel.create({
      companyId: A.companyId,
      name: "Attestation RC 2026",
      category: "admin",
      adminType: "insurance_rc",
      expiresAt: new Date("2027-03-31T00:00:00.000Z"),
      versions: [{ version: 1, storageKey, fileName: "rc.pdf", mimeType: "application/pdf", size: 10, uploadedBy: new mongoose.Types.ObjectId(A.admin.id), uploadedAt: new Date() }],
      currentVersion: 1,
      createdBy: new mongoose.Types.ObjectId(A.admin.id),
    });
    const at = (day: string) => new Date(`${day}T08:00:00.000Z`);
    expect(await runDocumentExpiryPass(at("2027-02-27"))).toEqual({ notified: 0, failed: 0 });
    expect(await runDocumentExpiryPass(at("2027-03-01"))).toEqual({ notified: 1, failed: 0 });
    expect(await runDocumentExpiryPass(at("2027-03-02"))).toEqual({ notified: 0, failed: 0 });
    expect(await runDocumentExpiryPass(at("2027-03-24"))).toEqual({ notified: 1, failed: 0 });
    expect(await runDocumentExpiryPass(at("2027-03-25"))).toEqual({ notified: 0, failed: 0 });
    const notification = await Notification.findOne({ type: "company_document_expiry" }).lean<{ link?: string }>();
    expect(notification?.link).toBe("/profile#company-documents");
  });
});

async function readAll(key: string): Promise<Buffer> {
  const chunks: Buffer[] = [];
  for await (const chunk of await getStorageDriver().getObjectStream(key)) chunks.push(Buffer.from(chunk as Uint8Array));
  return Buffer.concat(chunks);
}

