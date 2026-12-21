/**
 * Client spec 21 Dec 2026 §3.5 (CH5) through the real routes:
 *  - the site sheet PDF (no prices): address, contacts, quote lines with quantities, equipment to take;
 *  - « Envoyer au responsable »: the shared send window pre-fills the site lead, À + Cc both get the PDF, history kept;
 *  - the evening-before send: only when switched on, only the day before the start once the chosen time is reached,
 *    once (re-runs do not send again), to the site lead's e-mail;
 *  - field staff outside the project: 404.
 */
import mongoose from "mongoose";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import Project from "@/db/models/Project";
import User from "@/db/models/User";
import { addDays, businessToday } from "@/lib/calendar/view";
import { loadSiteSheet, siteSheetPdfData } from "@/lib/site-sheets/data";
import { runSiteSheetAutoSendPass } from "@/lib/site-sheets/auto-send-pass";
import { clearOutbox, getOutbox } from "@/lib/testing/outbox";
import { clearDb, startMongo, stopMongo } from "@/tests/setup/mongo";

import type { SessionUser } from "../custom-fields/helpers";
import { buildConstructionWorld, call, type ConstructionWorld } from "../construction/b34-helpers";

const session: { user: SessionUser | null } = { user: null };
vi.mock("@/utils/middlewares/useMe", () => {
  const getMe = async () => (session.user ? { success: true, message: "ok", user: session.user } : { success: false, message: "Unauthorized" });
  return { default: getMe, useMe: getMe };
});

import { GET as infoRoute, PUT as settingsRoute } from "@/app/api/projects/[id]/site-sheet/route";
import { GET as pdfRoute } from "@/app/api/projects/[id]/site-sheet/pdf/route";
import { POST as sendRoute } from "@/app/api/projects/[id]/site-sheet/send/route";
import { GET as prefillRoute } from "@/app/api/send/prefill/route";
import { GET as historyRoute } from "@/app/api/document-sends/route";

let W: ConstructionWorld;
const oid = (id: string) => new mongoose.Types.ObjectId(id);

async function pdf() {
  const response = await (pdfRoute as unknown as (req: Request, ctx: unknown) => Promise<Response>)(new Request("http://localhost/x"), { params: Promise.resolve({ id: W.projectA }) });
  return { status: response.status, type: response.headers.get("content-type"), bytes: Buffer.from(await response.arrayBuffer()) };
}

beforeAll(startMongo);
afterAll(stopMongo);
beforeEach(async () => {
  await clearDb();
  clearOutbox();
  W = await buildConstructionWorld();
  session.user = W.manager;
  await User.updateOne({ _id: oid(W.manager.id) }, { $set: { phone: "+352 621 000 111" } });
});

describe("CH5 — site sheet", () => {
  it("PDF without prices: address, contacts with phones, lines with quantities", async () => {
    const source = await loadSiteSheet(W.A.companyId, W.projectA, "fr");
    expect(source).not.toBeNull();
    const data = siteSheetPdfData(source!, { name: "Alpha", rows: [], logoUrl: null } as never, "fr");
    const serialised = JSON.stringify(data);
    expect(serialised).not.toMatch(/€|unitPrice|PriceExclTax/);
    expect(data.contacts.rows[0]).toMatchObject({ role: "Responsable", phone: "+352 621 000 111" });
    expect(data.lines.rows.find((row) => row.quantity.includes("100"))).toBeTruthy();
    const file = await pdf();
    expect(file.status).toBe(200);
    expect(file.type).toBe("application/pdf");
    expect(file.bytes.subarray(0, 5).toString()).toBe("%PDF-");
  });

  it("« Envoyer au responsable »: site lead pre-filled, À + Cc get the PDF, history kept", async () => {
    const prefill = await call(prefillRoute, `/api/send/prefill?docType=site_sheet&docId=${W.projectA}`, "GET", undefined, {});
    expect(prefill.status, prefill.text).toBe(200);
    const leadEmail = (await User.findById(W.manager.id).select("email").lean<{ email: string }>())!.email;
    expect(prefill.body.to).toBe(leadEmail);

    const sent = await call(sendRoute, "/x", "POST", { to: leadEmail, cc: ["depot@example.lu"] }, { id: W.projectA });
    expect(sent.status, sent.text).toBe(200);
    const outbox = getOutbox();
    expect(outbox.flatMap((mail) => mail.to).sort()).toEqual([leadEmail, "depot@example.lu"].sort());
    for (const mail of outbox) expect(mail.attachments?.map((attachment) => attachment.filename)).toEqual([expect.stringMatching(/^fiche-chantier-.*\.pdf$/)]);
    const history = await call(historyRoute, `/api/document-sends?docType=site_sheet&docId=${W.projectA}`, "GET", undefined, {});
    expect(history.body.items).toHaveLength(1);
    expect(history.body.items[0].recipients).toHaveLength(2);

    const bad = await call(sendRoute, "/x", "POST", { to: "not-an-email", cc: [] }, { id: W.projectA });
    expect(bad.status).toBe(400);
  });

  it("evening-before send: switched on, day before, from the chosen time, once", async () => {
    const tomorrow = addDays(businessToday(), 1);
    await Project.updateOne({ _id: oid(W.projectA) }, { $set: { startDate: new Date(`${tomorrow}T00:00:00.000Z`) } });
    // Off by default → nothing.
    const at = (hhmm: string) => {
      const now = new Date();
      const lux = new Intl.DateTimeFormat("en-GB", { timeZone: "Europe/Luxembourg", hour: "2-digit", minute: "2-digit", hour12: false }).format(now);
      const [h, m] = lux.split(":").map(Number);
      const [th, tm] = hhmm.split(":").map(Number);
      return new Date(now.getTime() + ((th - h) * 60 + (tm - m)) * 60_000);
    };
    const late = at("23:58");
    // Keep the test on the same business day: only when "now + offset" stays today.
    if (businessToday(late) !== businessToday()) return;
    expect(await runSiteSheetAutoSendPass(late)).toEqual({ sent: 0, failed: 0 });

    const on = await call(settingsRoute, "/x", "PUT", { enabled: true, time: "23:59" }, { id: W.projectA });
    expect(on.status, on.text).toBe(200);
    expect(on.body.autoSend).toMatchObject({ enabled: true, time: "23:59" });
    // Before the chosen time → nothing.
    expect(await runSiteSheetAutoSendPass(late)).toEqual({ sent: 0, failed: 0 });
    await call(settingsRoute, "/x", "PUT", { enabled: true, time: "00:00" }, { id: W.projectA });
    expect(await runSiteSheetAutoSendPass(late)).toEqual({ sent: 1, failed: 0 });
    expect(await runSiteSheetAutoSendPass(late)).toEqual({ sent: 0, failed: 0 });
    expect(getOutbox()).toHaveLength(1);
    const info = await call(infoRoute, `/api/projects/${W.projectA}/site-sheet`, "GET", undefined, { id: W.projectA });
    expect(info.body.autoSend.sentFor).toBe(tomorrow);

    const invalid = await call(settingsRoute, "/x", "PUT", { enabled: true, time: "25:00" }, { id: W.projectA });
    expect(invalid.status).toBe(400);
  });

  it("field staff outside the project → 404", async () => {
    session.user = W.outsider;
    const info = await call(infoRoute, `/api/projects/${W.projectA}/site-sheet`, "GET", undefined, { id: W.projectA });
    expect(info.status).toBe(404);
    const sent = await call(sendRoute, "/x", "POST", { to: "a@example.lu", cc: [] }, { id: W.projectA });
    expect(sent.status).toBe(404);
  });
});
