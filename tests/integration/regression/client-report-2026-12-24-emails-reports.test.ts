/**
 * Client counter-test of 24 Dec 2026, what a screen does not show:
 *  - P2-15 / P2-16 client report: period never inverted, no photo ticked, only amendments sent or accepted, and what
 *    was taken out of a report is not proposed again in the next one;
 *  - P2-13 extra works reported on site: the person in charge gets an e-mail with a link;
 *  - P2-17 / P2-18 / P3-17 site sheet: one row per material, what is missing is told, instructions, wording of the e-mail;
 *  - P2-27 / P3-22 / P3-23 price request: texts of the e-mails, coherent refusals;
 *  - I4 a cancelled project refuses price requests and changes of the site sheet.
 */
import mongoose from "mongoose";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import Amendment from "@/db/models/Amendment";
import MaterialRequirement from "@/db/models/MaterialRequirement";
import Project from "@/db/models/Project";
import Supplier from "@/db/models/Supplier";
import User from "@/db/models/User";
import WorkItem from "@/db/models/WorkItem";
import { loadSiteSheet, siteSheetMissing } from "@/lib/site-sheets/data";
import { clearOutbox, getOutbox } from "@/lib/testing/outbox";
import { makeMaterial } from "@/tests/setup/factories";
import { clearDb, startMongo, stopMongo } from "@/tests/setup/mongo";

import type { SessionUser } from "../custom-fields/helpers";
import { buildConstructionWorld, call, type ConstructionWorld } from "../construction/b34-helpers";

const session: { user: SessionUser | null } = { user: null };
vi.mock("@/utils/middlewares/useMe", () => {
  const getMe = async () => (session.user ? { success: true, message: "ok", user: session.user } : { success: false, message: "Unauthorized" });
  return { default: getMe, useMe: getMe };
});

import { GET as reportsRoute, POST as generateRoute } from "@/app/api/projects/[id]/client-reports/route";
import { PATCH as editReportRoute } from "@/app/api/projects/[id]/client-reports/[reportId]/route";
import { POST as sendReportRoute } from "@/app/api/projects/[id]/client-reports/[reportId]/send/route";
import { POST as reportWorkRoute } from "@/app/api/projects/[id]/amendments/report/route";
import { PUT as siteSheetSettings } from "@/app/api/projects/[id]/site-sheet/route";
import { POST as siteSheetSend } from "@/app/api/projects/[id]/site-sheet/send/route";
import { POST as priceRequestRoute } from "@/app/api/price-requests/route";
import { POST as declineRoute } from "@/app/api/price-requests/[id]/suppliers/[supplierId]/decline/route";

let W: ConstructionWorld;
const oid = (id: string) => new mongoose.Types.ObjectId(id);
const DAY = 86_400_000;

beforeAll(startMongo);
afterAll(stopMongo);
beforeEach(async () => {
  await clearDb();
  clearOutbox();
  W = await buildConstructionWorld();
  session.user = { ...W.A.admin } as SessionUser;
  await User.updateOne({ _id: oid(W.A.admin.id) }, { $set: { locale: "fr" } });
});

describe("client report", () => {
  it("period in order, nothing ticked, internal reports left out, removals remembered", async () => {
    await Project.updateOne({ _id: W.projectA }, { $set: { startDate: new Date(Date.now() + 20 * DAY) } });
    const add = (status: string) => Amendment.create({ companyId: W.A.companyId, projectId: oid(W.projectA), title: `Avenant ${status}`, status, createdBy: oid(W.A.admin.id) });
    await Promise.all(["reported", "draft", "refused"].map(add));
    const sent = await add("sent");
    const generate = async () => (await call(generateRoute, "/x", "POST", {}, { id: W.projectA })).body.item ?? (await call(reportsRoute, "/x", "GET", undefined, { id: W.projectA })).body.items.find((item: { status: string }) => item.status === "draft");
    const first = await generate();
    expect(first.periodFrom <= first.periodTo).toBe(true);
    expect(first.photoIds).toEqual([]);
    expect(first.extraWorks.map((work: { title: string }) => work.title)).toEqual(["Avenant sent"]);

    const edited = await call(editReportRoute, "/x", "PATCH", { extraWorks: [] }, { id: W.projectA, reportId: first._id });
    expect(edited.status, edited.text).toBe(200);
    const out = await call(sendReportRoute, "/x", "POST", { to: "client@example.lu", cc: [], subject: "Compte rendu", message: "Bonjour" }, { id: W.projectA, reportId: first._id });
    expect(out.status, out.text).toBe(200);

    const second = await generate();
    expect(second.number).toBe(2);
    expect(second.periodFrom <= second.periodTo).toBe(true);
    expect(second.extraWorks).toEqual([]);
    // Still offered, unticked: it can be put back.
    const listed = (await call(reportsRoute, "/x", "GET", undefined, { id: W.projectA })).body.items.find((item: { status: string }) => item.status === "draft");
    expect(listed.candidateExtraWorks.map((work: { amendmentId: string }) => work.amendmentId)).toEqual([String(sent._id)]);
  });
});

describe("extra works reported on site", () => {
  it("the person in charge gets an e-mail with a link to the report", async () => {
    session.user = W.technician;
    const reported = await call(reportWorkRoute, "/x", "POST", { title: "Fissure acrotère", description: "Reprise au mortier", suggestedLines: [] }, { id: W.projectA });
    expect(reported.status, reported.text).toBeLessThan(300);
    await vi.waitFor(() => expect(getOutbox().some((mail) => String(mail.to).includes(W.manager.email))).toBe(true), { timeout: 5000 });
    const mail = getOutbox().find((entry) => String(entry.to).includes(W.manager.email))!;
    expect(`${mail.html}`).toContain("Fissure acrotère");
    expect(`${mail.html}`).toContain(W.projectA);
  });
});

describe("site sheet", () => {
  it("one row per material with the planned total, instructions, what is missing, and no « archives »", async () => {
    const membrane = await makeMaterial({ companyId: W.A.companyId, name: "Membrane EPDM", unit: "m2", stockOnHand: 0 });
    await MaterialRequirement.create([4, 7].map((requiredQty) => ({ companyId: W.A.companyId, projectId: oid(W.projectA), materialId: membrane._id, requiredQty, createdBy: oid(W.A.admin.id) })));
    await Project.updateOne({ _id: W.projectA }, { $set: { siteAddress: { street: "12 rue du Bois" }, materialsPlan: [{ description: "membrane  epdm", unit: "m2", quantity: 11, note: "" }] } });
    await WorkItem.updateOne({ _id: W.wi1 }, { $set: { instructions: "Accès par la cour" } });
    const sheet = (await loadSiteSheet(W.A.companyId, W.projectA, "fr"))!;
    expect(sheet.equipment.filter((row) => /membrane/i.test(row))).toEqual(["Membrane EPDM — 11 m²"]);
    expect(sheet.lines.some((line) => line.instructions === "Accès par la cour")).toBe(true);
    expect(siteSheetMissing(sheet)).toMatchObject({ address: true });

    const sent = await call(siteSheetSend, "/x", "POST", { to: "chef@example.lu", cc: [] }, { id: W.projectA });
    expect(sent.status, sent.text).toBe(200);
    expect(getOutbox()[0].html).toContain("La fiche chantier est jointe en PDF");
    expect(getOutbox()[0].html).not.toContain("archives");
  });
});

describe("price request", () => {
  const supplier = (name: string) => Supplier.create({ user: oid(W.A.admin.id), companyId: W.A.companyId, fullName: name, companyName: name, email: `${name.toLowerCase()}@example.lu` });
  const body = (suppliers: Array<{ _id: unknown }>, projectId: string | null) => ({
    projectId,
    neededBy: null,
    items: [{ materialId: null, supplierItemId: null, description: "Membrane EPDM", quantity: 12.5, unit: "m2" }],
    suppliers: suppliers.map((row) => ({ supplierId: String(row._id), email: null })),
    subject: "Demande {{documentNumber}}",
    message: "Bonjour {{supplierName}},\nvotre meilleure offre pour les articles ci-dessus.",
  });

  it("codes replaced, articles named, and each refusal has its e-mail (sent later if it was not)", async () => {
    const [one, two] = [await supplier("Alpha"), await supplier("Beta")];
    const created = await call(priceRequestRoute, "/x", "POST", body([one, two], null), {});
    expect(created.status, created.text).toBeLessThan(300);
    const mail = getOutbox()[0];
    expect(`${mail.subject}${mail.html}`).not.toContain("{{");
    expect(mail.html).toContain("Article 1");
    expect(mail.html).toContain("12,5 m²");
    expect(mail.html).not.toContain("1.:");

    clearOutbox();
    const id = created.body.item._id;
    const decline = (supplierId: unknown, sendEmail: boolean) => call(declineRoute, "/x", "POST", { sendEmail }, { id, supplierId: String(supplierId) });
    expect((await decline(one._id, true)).body.item.suppliers[0]).toMatchObject({ status: "declined", declineEmailSentAt: expect.any(String) });
    // No offer was received: nobody is thanked for one.
    expect(getOutbox()[0].html).not.toContain("Merci pour votre offre");
    const silent = await decline(two._id, false);
    expect(silent.body.item).toMatchObject({ status: "closed" });
    expect(silent.body.item.suppliers[1].declineEmailSentAt).toBeNull();
    expect((await decline(two._id, true)).body.item.suppliers[1].declineEmailSentAt).toEqual(expect.any(String));
    expect((await decline(two._id, true)).status).toBe(409);
    expect(getOutbox()).toHaveLength(2);
  });

  it("I4: a cancelled project refuses a price request and the site sheet settings", async () => {
    await Project.updateOne({ _id: W.projectA }, { $set: { status: "cancelled" } });
    const one = await supplier("Gamma");
    expect((await call(priceRequestRoute, "/x", "POST", body([one], W.projectA), {})).status).toBe(409);
    expect((await call(siteSheetSettings, "/x", "PUT", { enabled: true, time: "16:00" }, { id: W.projectA })).status).toBe(409);
    expect(getOutbox()).toHaveLength(0);
  });
});
