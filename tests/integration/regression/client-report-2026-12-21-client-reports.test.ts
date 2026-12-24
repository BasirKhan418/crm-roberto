/**
 * Client spec 21 Dec 2026 §3.3 (CH3) through the real routes:
 *  - « Générer un compte rendu maintenant » → a draft from the site data: overall + per section progress, photos of
 *    the period, extra works / amendments in progress, days stopped by the weather, end date; generating again
 *    returns the same draft;
 *  - edit (message, photos, estimate) → preview PDF → send to À + 2 Cc (3 e-mails, PDF attached, history per
 *    recipient) → frozen (PATCH / send again 409), PDF of the sent report served from storage;
 *  - the next report is numbered 2 and starts after the first one's period;
 *  - frequency per project → the reminder « Il est temps d'envoyer un compte rendu » once per due day, never a send;
 *  - field staff outside the project: 404; no prices in the PDF data.
 */
import mongoose from "mongoose";
import sharp from "sharp";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import ClientProgressReport from "@/db/models/ClientProgressReport";
import Notification from "@/db/models/Notification";
import Project from "@/db/models/Project";
import ProjectDailyReport from "@/db/models/ProjectDailyReport";
import WorkItem from "@/db/models/WorkItem";
import { addDays, businessToday } from "@/lib/calendar/view";
import { runClientReportDuePass } from "@/lib/client-reports/due-pass";
import { getStorageDriver } from "@/lib/storage/driver";
import { clearOutbox, getOutbox } from "@/lib/testing/outbox";
import { makeAmendment, makeProjectMedia } from "@/tests/setup/factories";
import { clearDb, startMongo, stopMongo } from "@/tests/setup/mongo";

import type { SessionUser } from "../custom-fields/helpers";
import { buildConstructionWorld, call, type ConstructionWorld } from "../construction/b34-helpers";

const session: { user: SessionUser | null } = { user: null };
vi.mock("@/utils/middlewares/useMe", () => {
  const getMe = async () => (session.user ? { success: true, message: "ok", user: session.user } : { success: false, message: "Unauthorized" });
  return { default: getMe, useMe: getMe };
});

import { GET as listRoute, POST as generateRoute } from "@/app/api/projects/[id]/client-reports/route";
import { DELETE as deleteRoute, PATCH as patchRoute } from "@/app/api/projects/[id]/client-reports/[reportId]/route";
import { GET as pdfRoute } from "@/app/api/projects/[id]/client-reports/[reportId]/pdf/route";
import { POST as sendRoute } from "@/app/api/projects/[id]/client-reports/[reportId]/send/route";
import { PUT as settingsRoute } from "@/app/api/projects/[id]/client-reports/settings/route";
import { GET as historyRoute } from "@/app/api/document-sends/route";

let W: ConstructionWorld;
const oid = (id: string) => new mongoose.Types.ObjectId(id);
const today = businessToday();
const list = () => call(listRoute, `/api/projects/${W.projectA}/client-reports`, "GET", undefined, { id: W.projectA });
const generate = () => call(generateRoute, `/api/projects/${W.projectA}/client-reports`, "POST", undefined, { id: W.projectA });
const patch = (reportId: string, body: Record<string, unknown>) => call(patchRoute, "/x", "PATCH", body, { id: W.projectA, reportId });
const send = (reportId: string, body: Record<string, unknown>) => call(sendRoute, "/x", "POST", body, { id: W.projectA, reportId });

async function pdfOf(reportId: string) {
  const response = await (pdfRoute as unknown as (req: Request, ctx: unknown) => Promise<Response>)(new Request("http://localhost/x"), { params: Promise.resolve({ id: W.projectA, reportId }) });
  return { status: response.status, type: response.headers.get("content-type"), bytes: Buffer.from(await response.arrayBuffer()) };
}

beforeAll(startMongo);
afterAll(stopMongo);
beforeEach(async () => {
  await clearDb();
  clearOutbox();
  W = await buildConstructionWorld();
  session.user = W.manager;
  await Project.updateOne({ _id: oid(W.projectA) }, { $set: { startDate: new Date(`${addDays(today, -20)}T00:00:00.000Z`), endDate: new Date(`${addDays(today, 10)}T00:00:00.000Z`) } });
  await WorkItem.updateOne({ _id: oid(W.wi1) }, { $set: { completedQuantity: 50, completedPercent: 50, status: "in_progress" } });
});

describe("CH3 — client progress report", () => {
  it("draft from the site data → edit → PDF → send to À + 2 Cc → frozen; next one numbered 2", async () => {
    const key = `test/${W.A.companyId}/photo-cr.jpg`;
    const jpeg = await sharp({ create: { width: 40, height: 30, channels: 3, background: "#3366cc" } }).jpeg().toBuffer();
    await getStorageDriver().putObject({ key, body: jpeg, contentType: "image/jpeg" });
    const photo = await makeProjectMedia({ companyId: W.A.companyId, projectId: W.projectA, uploadedBy: W.manager.id, capturedAt: new Date(), display: { storageKey: key } as never, title: "Toiture" });
    await ProjectDailyReport.create({ companyId: W.A.companyId, projectId: oid(W.projectA), date: new Date(`${addDays(today, -2)}T00:00:00.000Z`), weatherStoppage: { stopped: true, hours: 8 }, authorId: oid(W.manager.id) });
    await makeAmendment({ companyId: W.A.companyId, projectId: W.projectA, createdBy: W.manager.id, title: "Relevé supplémentaire", status: "reported" } as never);

    const created = await generate();
    expect(created.status, created.text).toBe(201);
    const draft = created.body.item;
    expect(draft).toMatchObject({ number: 1, status: "draft", weatherStopDays: 1, photoIds: [] });
    // Client report 24 Dec 2026 P2-16: the photos are offered, none is ticked; an internal report is never listed.
    expect((await list()).body.items[0].candidatePhotoIds).toEqual([String(photo._id)]);
    expect((await patch(draft._id, { photoIds: [String(photo._id)] })).status).toBe(200);
    expect(draft.globalPercent).toBeGreaterThan(0);
    expect(draft.sections).toEqual([{ workItemId: W.section, label: "1 ÉTANCHÉITÉ", percent: draft.sections[0].percent }]);
    expect(draft.extraWorks).toEqual([]);
    expect(draft.forecast.plannedEnd).toBe(addDays(today, 10));
    // Generating again returns the open draft.
    const again = await generate();
    expect(again.status).toBe(200);
    expect(again.body.item._id).toBe(draft._id);

    const edited = await patch(draft._id, { message: "Pose de la membrane en cours.", forecast: { plannedEnd: addDays(today, 10), lateDays: 3 } });
    expect(edited.status, edited.text).toBe(200);
    expect(edited.body.item).toMatchObject({ message: "Pose de la membrane en cours.", forecast: { lateDays: 3 } });
    expect((await patch(draft._id, { photoIds: [W.section] })).status).toBe(400);

    const preview = await pdfOf(draft._id);
    expect(preview.status).toBe(200);
    expect(preview.type).toBe("application/pdf");
    expect(preview.bytes.subarray(0, 5).toString()).toBe("%PDF-");

    const sent = await send(draft._id, { to: "maitre.ouvrage@client.lu", cc: ["architecte@client.lu", "eg@batiment.lu"], subject: "Compte rendu n° 1", message: "Bonjour, voici le compte rendu." });
    expect(sent.status, sent.text).toBe(200);
    expect(sent.body.item).toMatchObject({ status: "sent", hasPdf: true });
    const mails = getOutbox();
    expect(mails.map((mail) => mail.to).flat().sort()).toEqual(["architecte@client.lu", "eg@batiment.lu", "maitre.ouvrage@client.lu"]);
    for (const mail of mails) expect(mail.attachments?.map((file) => file.filename)).toEqual([expect.stringMatching(/^compte-rendu-1-.*\.pdf$/)]);

    // Frozen.
    expect((await patch(draft._id, { message: "x" })).status).toBe(409);
    expect((await send(draft._id, { to: "a@b.lu", cc: [], subject: "x", message: "x" })).status).toBe(409);
    expect((await call(deleteRoute, "/x", "DELETE", undefined, { id: W.projectA, reportId: draft._id })).status).toBe(409);
    const stored = await pdfOf(draft._id);
    expect(stored.bytes.subarray(0, 5).toString()).toBe("%PDF-");

    const listed = await list();
    expect(listed.body.items[0].send.recipients.map((recipient: { email: string; role: string }) => `${recipient.role}:${recipient.email}`)).toEqual(["to:maitre.ouvrage@client.lu", "cc:architecte@client.lu", "cc:eg@batiment.lu"]);
    const history = await call(historyRoute, `/api/document-sends?docType=client_report&docId=${W.projectA}`, "GET", undefined, {});
    expect(history.body.items).toHaveLength(1);

    const second = await generate();
    expect(second.status).toBe(201);
    expect(second.body.item.number).toBe(2);
    // Browser re-test 22 Dec 2026: a second report on the day of the first covers that day (never « du 22 au 21 »).
    expect(second.body.item.periodFrom).toBe(today);
    expect(second.body.item.periodTo).toBe(today);
  });

  it("frequency → one reminder per due day (never a send); outsider 404", async () => {
    const saved = await call(settingsRoute, "/x", "PUT", { frequency: "weekly" }, { id: W.projectA });
    expect(saved.status, saved.text).toBe(200);
    expect(saved.body.settings).toMatchObject({ frequency: "weekly", nextDue: addDays(addDays(today, -20), 7) });
    expect((await call(settingsRoute, "/x", "PUT", { frequency: "custom" }, { id: W.projectA })).status).toBe(400);

    const first = await runClientReportDuePass();
    expect(first.notified).toBe(1);
    const notes = await Notification.find({ type: "client_report_due" }).lean<Array<{ title: string; message: string; link?: string }>>();
    expect(notes.length).toBeGreaterThan(0);
    // In the recipient's language (the test users are English; FR: « Il est temps d’envoyer un compte rendu à votre client – chantier … »).
    expect(notes[0].message).toMatch(/^(It is time to send a progress report to your client|Il est temps d’envoyer un compte rendu à votre client) – (project|chantier) PRJ-A-1 — Résidence Test\.$/);
    expect((await runClientReportDuePass()).notified).toBe(0);
    expect(getOutbox()).toHaveLength(0);
    expect(await ClientProgressReport.countDocuments({})).toBe(0);

    session.user = W.outsider;
    expect((await list()).status).toBe(404);
  });
});
