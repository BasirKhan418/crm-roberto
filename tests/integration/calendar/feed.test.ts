/**
 * M03/B3: calendar feed through GET /api/calendar: every source (8) with the right day, permission/visibility rules
 * (technician: own tasks/events, no quotes/invoices/supplier payments), no money, no other company's data,
 * range limit, event create/edit/delete rules, project summary counter, index usage.
 */
import mongoose from "mongoose";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import CalendarEvent from "@/db/models/CalendarEvent";
import CompanySettings from "@/db/models/CompanySettings";
import Expense from "@/db/models/Expense";
import Interaction from "@/db/models/Interaction";
import Invoice from "@/db/models/Invoice";
import Quote from "@/db/models/Quote";
import { GET as feedRoute, POST as createRoute } from "@/app/api/calendar/route";
import { shortName } from "@/lib/calendar/feed";
import { DELETE as deleteRoute, PATCH as patchRoute } from "@/app/api/calendar/[id]/route";
import { GET as summaryRoute } from "@/app/api/projects/[id]/summary/route";
import {
  makeCalendarEvent,
  makeClient,
  makeExpense,
  makeInteraction,
  makeInvoice,
  makeProject,
  makeQuote,
  makeSupplier,
  makeTask,
  makeUser,
} from "@/tests/setup/factories";
import { expectIndexUsed } from "@/tests/setup/index-usage";
import { clearDb, startMongo, stopMongo } from "@/tests/setup/mongo";

import { params, request, seedTenant, type SessionUser, type Tenant } from "../custom-fields/helpers";

const session: { user: SessionUser | null } = { user: null };

vi.mock("@/utils/middlewares/useMe", () => {
  const getMe = async () => (session.user ? { success: true, message: "ok", user: session.user } : { success: false, message: "Unauthorized" });
  return { default: getMe, useMe: getMe };
});

let A: Tenant;
let B: Tenant;
let manager: SessionUser;
const ids: Record<string, string> = {};
const RANGE = "from=2026-12-01T00:00:00.000Z&to=2027-01-01T00:00:00.000Z";

async function addUser(tenant: Tenant, role: string): Promise<SessionUser> {
  const user = await makeUser({ companyId: tenant.companyId, role: role as "manager" });
  tenant.scope.companyUserIds.push(user._id as mongoose.Types.ObjectId);
  return { id: String(user._id), name: user.name as string, email: user.email as string, role, companyId: String(tenant.companyId) };
}

/** One record per source in the company, plus records that must NOT appear (paid, done, out of range). */
async function seedSources(t: Tenant, label: string) {
  const client = await makeClient({ userId: t.admin.id, companyId: t.companyId, fullName: `${label} Client` });
  const quote = await makeQuote({ userId: t.admin.id, companyId: t.companyId, client, status: "sent", sequence: 1 });
  await Quote.updateOne({ _id: quote._id }, { $set: { date: new Date("2026-11-25T09:00:00.000Z"), validityDays: 15 } });
  const invoice = await makeInvoice({ userId: t.admin.id, companyId: t.companyId, client, sequence: 1 });
  await Invoice.updateOne({ _id: invoice._id }, { $set: { status: "unpaid", dueDate: new Date("2026-12-15T00:00:00.000Z") } });
  const paid = await makeInvoice({ userId: t.admin.id, companyId: t.companyId, client, status: "paid", sequence: 2 });
  await Invoice.updateOne({ _id: paid._id }, { $set: { dueDate: new Date("2026-12-16T00:00:00.000Z") } });
  const supplier = await makeSupplier({ userId: t.admin.id, companyId: t.companyId, fullName: `${label} Supplies` });
  const expense = await makeExpense({ companyId: t.companyId, userId: t.admin.id });
  await Expense.updateOne({ _id: expense._id }, { $set: { dueDate: new Date("2026-12-20T00:00:00.000Z"), supplierId: supplier._id } });
  const paidExpense = await makeExpense({ companyId: t.companyId, userId: t.admin.id });
  await Expense.updateOne({ _id: paidExpense._id }, { $set: { dueDate: new Date("2026-12-21T00:00:00.000Z"), paymentStatus: "paid" } });
  const interaction = await makeInteraction({ companyId: t.companyId, userId: t.admin.id, clientId: client._id, title: `${label} call back` });
  await Interaction.updateOne({ _id: interaction._id }, { $set: { followUpDate: new Date("2026-12-05T08:00:00.000Z") } });
  const project = await makeProject({
    companyId: t.companyId,
    createdBy: t.admin.id,
    clientId: client._id,
    number: `${label}-PRJ-1`,
    name: `${label} team project`,
    teamUserIds: [t.technician.id],
    startDate: new Date("2026-12-03T00:00:00.000Z"),
    endDate: new Date("2026-12-28T00:00:00.000Z"),
  });
  const otherProject = await makeProject({ companyId: t.companyId, createdBy: t.admin.id, clientId: client._id, number: `${label}-PRJ-2`, startDate: new Date("2026-12-04T00:00:00.000Z") });
  const myTask = await makeTask({ companyId: t.companyId, createdBy: t.admin.id, assigneeId: t.technician.id, title: `${label} technician task`, dueDate: new Date("2026-12-12T10:00:00.000Z") });
  const adminTask = await makeTask({ companyId: t.companyId, createdBy: t.admin.id, assigneeId: t.admin.id, title: `${label} admin task`, dueDate: new Date("2026-12-12T10:00:00.000Z") });
  await makeTask({ companyId: t.companyId, createdBy: t.admin.id, assigneeId: t.technician.id, status: "done", dueDate: new Date("2026-12-13T10:00:00.000Z") });
  const sharedEvent = await makeCalendarEvent({ companyId: t.companyId, createdBy: t.admin.id, title: `${label} shared`, start: new Date("2026-12-04T08:00:00.000Z"), attendeeUserIds: [t.technician.id] });
  const adminEvent = await makeCalendarEvent({ companyId: t.companyId, createdBy: t.admin.id, title: `${label} private`, start: new Date("2026-12-04T10:00:00.000Z"), projectId: project._id });
  await makeCalendarEvent({ companyId: t.companyId, createdBy: t.admin.id, title: `${label} next year`, start: new Date("2027-02-04T10:00:00.000Z") });
  return { client, quote, invoice, expense, interaction, project, otherProject, myTask, adminTask, sharedEvent, adminEvent };
}

let alphaRecords: Awaited<ReturnType<typeof seedSources>>;

async function feed(user: SessionUser, query = RANGE) {
  session.user = user;
  const response = await feedRoute(request(`/api/calendar?${query}`));
  return { status: response.status, body: await response.json() };
}

beforeAll(async () => {
  await startMongo();
});
afterAll(async () => {
  await stopMongo();
});
beforeEach(async () => {
  await clearDb();
  A = await seedTenant("Alpha");
  B = await seedTenant("Beta");
  manager = await addUser(A, "manager");
  alphaRecords = await seedSources(A, "Alpha");
  await seedSources(B, "Beta");
  ids.alphaClient = String(alphaRecords.client._id);
});

describe("GET /api/calendar", () => {
  it("administrator: all 8 sources with their day, links and no money; never Beta", async () => {
    const { status, body } = await feed(A.admin);
    expect(status).toBe(200);
    const bySource = (source: string) => body.items.filter((item: { source: string }) => item.source === source);
    const r = alphaRecords;
    expect(bySource("quote_expiry").map((item: { recordId: string; start: string; allDay: boolean }) => [item.recordId, item.start, item.allDay])).toEqual([
      [String(r.quote._id), "2026-12-10T00:00:00.000Z", true],
    ]);
    expect(bySource("invoice_due").map((item: { recordId: string; start: string }) => [item.recordId, item.start])).toEqual([[String(r.invoice._id), "2026-12-15T00:00:00.000Z"]]);
    expect(bySource("supplier_payment_due").map((item: { recordId: string; start: string; title: string }) => [item.recordId, item.start, item.title])).toEqual([
      [String(r.expense._id), "2026-12-20T00:00:00.000Z", "Paiement fournisseur dû : Alpha Supplies"],
    ]);
    expect(bySource("follow_up").map((item: { link: string; start: string }) => [item.link, item.start])).toEqual([[`/clients/${ids.alphaClient}`, "2026-12-05T00:00:00.000Z"]]);
    expect(bySource("task_due").map((item: { recordId: string }) => item.recordId).sort()).toEqual([String(r.myTask._id), String(r.adminTask._id)].sort());
    expect(bySource("project_start").map((item: { recordId: string }) => item.recordId).sort()).toEqual([String(r.project._id), String(r.otherProject._id)].sort());
    expect(bySource("project_end").map((item: { recordId: string; start: string }) => [item.recordId, item.start])).toEqual([[String(r.project._id), "2026-12-28T00:00:00.000Z"]]);
    expect(bySource("event").map((item: { title: string; readOnly: boolean }) => [item.title, item.readOnly])).toEqual([
      ["Alpha shared", false],
      ["Alpha private", false],
    ]);
    const text = JSON.stringify(body);
    expect(text).not.toMatch(/Beta/);
    expect(text).not.toMatch(/ExclTax|ExcludingTax|IncludingTax|Cents|amount/i);
    // Sorted by start.
    const starts = body.items.map((item: { start: string }) => item.start);
    expect([...starts].sort()).toEqual(starts);
  });

  it("technician (default rights: no quotes, invoices, expenses or clients): own tasks and events, team projects", async () => {
    const { body } = await feed(A.technician);
    const sources = new Set(body.items.map((item: { source: string }) => item.source));
    expect(sources).toEqual(new Set(["event", "task_due", "project_start", "project_end"]));
    expect(body.sources).toEqual(["event", "task_due", "project_start", "project_end"]);
    const titles = body.items.map((item: { title: string }) => item.title);
    expect(titles).toContain("Alpha shared");
    expect(titles).not.toContain("Alpha private");
    expect(body.items.filter((item: { source: string }) => item.source === "task_due").map((item: { recordId: string }) => item.recordId)).toEqual([String(alphaRecords.myTask._id)]);
    expect(body.items.filter((item: { source: string }) => item.source === "project_start").map((item: { recordId: string }) => item.recordId)).toEqual([String(alphaRecords.project._id)]);
    expect(body.items.find((item: { title: string }) => item.title === "Alpha shared").readOnly).toBe(true);
  });

  it("manager filters events and tasks by user; sources filter; titles in the user's locale (EN)", async () => {
    const { body } = await feed(manager, `${RANGE}&userId=${A.technician.id}&sources=event,task_due`);
    expect(body.items.map((item: { source: string; recordId: string }) => [item.source, item.recordId])).toEqual([
      ["event", String(alphaRecords.sharedEvent._id)],
      ["task_due", String(alphaRecords.myTask._id)],
    ]);
    session.user = { ...A.admin, locale: "en" };
    const response = await feedRoute(request(`/api/calendar?${RANGE}&sources=invoice_due`));
    expect((await response.json()).items[0].title).toBe("Invoice FAC-2026-001 due");
  });

  it("projectId (M03-D59): only that project's linked items; no follow-ups; invisible or other-company project → 404", async () => {
    const r = alphaRecords;
    await Quote.updateOne({ _id: r.quote._id }, { $set: { projectId: r.project._id } });
    await Invoice.updateOne({ _id: r.invoice._id }, { $set: { projectId: r.project._id } });
    await Expense.updateOne({ _id: r.expense._id }, { $set: { projectId: String(r.project._id) } });
    await makeTask({ companyId: A.companyId, createdBy: A.admin.id, assigneeId: A.admin.id, projectId: r.project._id, title: "Project task", dueDate: new Date("2026-12-14T10:00:00.000Z") });
    const { status, body } = await feed(A.admin, `${RANGE}&projectId=${String(r.project._id)}`);
    expect(status).toBe(200);
    expect(body.sources).not.toContain("follow_up");
    expect(body.items.map((item: { source: string; title: string }) => [item.source, item.title.includes("Project task") ? "task" : item.source])).toEqual(
      expect.arrayContaining([
        ["event", "event"],
        ["quote_expiry", "quote_expiry"],
        ["invoice_due", "invoice_due"],
        ["supplier_payment_due", "supplier_payment_due"],
        ["task_due", "task"],
        ["project_start", "project_start"],
        ["project_end", "project_end"],
      ])
    );
    expect(body.items).toHaveLength(7);
    expect(body.items.every((item: { recordId: string; source: string }) => item.source !== "project_start" || item.recordId === String(r.project._id))).toBe(true);
    // Not a member of the other project → 404; Beta's project id → 404.
    expect((await feed(A.technician, `${RANGE}&projectId=${String(r.otherProject._id)}`)).status).toBe(404);
    expect((await feed(A.technician, `${RANGE}&projectId=${String(r.project._id)}`)).status).toBe(200);
    const betaProject = await mongoose.connection.collection("projects").findOne({ companyId: B.companyId });
    expect((await feed(A.admin, `${RANGE}&projectId=${String(betaProject?._id)}`)).status).toBe(404);
    expect((await feed(A.admin, `${RANGE}&projectId=nope`)).status).toBe(400);
  });

  it("QA group 1: computed titles follow the interface language (?locale=), not only the saved one", async () => {
    const title = (body: { items: Array<{ source: string; title: string }> }, source: string) => body.items.find((item) => item.source === source)?.title;
    const fr = (await feed(A.admin, `${RANGE}&locale=fr`)).body;
    expect(title(fr, "task_due")).toMatch(/^Échéance de tâche : Alpha /);
    expect(title(fr, "project_start")).toMatch(/^Début du projet : /);
    const en = (await feed(A.admin, `${RANGE}&locale=en`)).body;
    expect(title(en, "task_due")).toMatch(/^Task due: Alpha /);
    expect(title(en, "project_start")).toMatch(/^Project starts: /);
    // An unknown value falls back to the saved locale instead of failing.
    expect((await feed(A.admin, `${RANGE}&locale=de`)).status).toBe(200);
  });

  it("400 for a range over 92 days, a reversed range, an unknown source, or missing dates", async () => {
    expect((await feed(A.admin, "from=2026-12-01&to=2027-03-15")).status).toBe(400);
    expect((await feed(A.admin, "from=2026-12-10&to=2026-12-01")).status).toBe(400);
    expect((await feed(A.admin, `${RANGE}&sources=birthdays`)).status).toBe(400);
    expect((await feed(A.admin, "from=2026-12-01")).status).toBe(400);
  });
});

describe("events: create, edit, delete", () => {
  const body = { title: "Kick-off", start: "2026-12-08T09:00:00.000Z", end: "2026-12-08T10:00:00.000Z", reminders: [{ minutesBefore: 15, channels: ["in_app"] }] };

  it("creates with references of the company only; another company's attendee/client/project → 400", async () => {
    session.user = A.technician;
    const ok = await createRoute(request("/api/calendar", "POST", { ...body, attendeeUserIds: [A.admin.id], projectId: String(alphaRecords.project._id), companyId: String(B.companyId) }));
    expect(ok.status).toBe(201);
    const created = (await ok.json()).item;
    expect(created.companyId).toBe(String(A.companyId));
    expect(created.createdBy).toBe(A.technician.id);
    expect(created.reminders).toEqual([{ minutesBefore: 15, channels: ["in_app"], sentAt: null }]);
    for (const extra of [{ attendeeUserIds: [B.admin.id] }, { clientId: String((await makeClient({ userId: B.admin.id, companyId: B.companyId }))._id) }, { projectId: String(alphaRecords.otherProject._id) }]) {
      const response = await createRoute(request("/api/calendar", "POST", { ...body, ...extra }));
      expect(response.status, JSON.stringify(extra)).toBe(400);
    }
  });

  it("only the creator or calendar:manage edits; moving the start re-arms sent reminders; technician cannot delete", async () => {
    const event = alphaRecords.sharedEvent;
    await CalendarEvent.updateOne({ _id: event._id }, { $set: { reminders: [{ minutesBefore: 10, channels: ["in_app"], sentAt: new Date() }] } });
    session.user = A.technician;
    expect((await patchRoute(request(`/api/calendar/${event._id}`, "PATCH", { title: "x" }), params(String(event._id)))).status).toBe(403);
    expect((await deleteRoute(request(`/api/calendar/${event._id}`, "DELETE"), params(String(event._id)))).status).toBe(403);
    session.user = A.admin;
    const patched = await patchRoute(request(`/api/calendar/${event._id}`, "PATCH", { start: "2026-12-04T12:00:00.000Z", end: "2026-12-04T13:00:00.000Z" }), params(String(event._id)));
    expect(patched.status).toBe(200);
    expect((await patched.json()).item.reminders[0].sentAt).toBeNull();
    expect((await patchRoute(request(`/api/calendar/${event._id}`, "PATCH", { end: "2026-12-01T00:00:00.000Z" }), params(String(event._id)))).status).toBe(400);
    session.user = B.admin;
    expect((await patchRoute(request(`/api/calendar/${event._id}`, "PATCH", { title: "x" }), params(String(event._id)))).status).toBe(404);
    session.user = A.admin;
    expect((await deleteRoute(request(`/api/calendar/${event._id}`, "DELETE"), params(String(event._id)))).status).toBe(200);
    expect((await CalendarEvent.findOne({ _id: event._id }).lean())?.deletedAt).toBeInstanceOf(Date);
  });

  it("project summary counts upcoming events (seeded 4 Dec + a new one); the hot queries use companyId indexes", async () => {
    await makeCalendarEvent({ companyId: A.companyId, createdBy: A.admin.id, start: new Date(Date.now() + 86_400_000), projectId: alphaRecords.project._id });
    session.user = A.admin;
    const response = await summaryRoute(request(`/api/projects/${alphaRecords.project._id}/summary`), params(String(alphaRecords.project._id)));
    const expected = await CalendarEvent.countDocuments({ companyId: A.companyId, projectId: alphaRecords.project._id, deletedAt: null, start: { $gte: new Date() } });
    expect(expected).toBeGreaterThanOrEqual(1);
    expect((await response.json()).item.counts.upcomingEvents).toBe(expected);
    await expectIndexUsed(CalendarEvent, { companyId: A.companyId, deletedAt: null, start: { $lt: new Date("2027-01-01") }, end: { $gte: new Date("2026-12-01") } }, { start: 1 });
    await expectIndexUsed(Invoice, { companyId: A.companyId, status: { $in: ["unpaid", "partial_paid", "overdue"] }, dueDate: { $gte: new Date("2026-12-01"), $lt: new Date("2027-01-01") } }, { dueDate: 1 });
    await expectIndexUsed(Expense, { companyId: A.companyId, deletedAt: null, paymentStatus: "unpaid", dueDate: { $gte: new Date("2026-12-01"), $lt: new Date("2027-01-01") } }, { dueDate: 1 });
    await expectIndexUsed(Interaction, { companyId: A.companyId, followUpDate: { $gte: new Date("2026-12-01"), $lt: new Date("2027-01-01") } }, { followUpDate: 1 });
  });
});

describe("project dates in the company's words (report v3 I13)", () => {
  it("« Début du chantier » and « Fin prévue du chantier » with a short name; number and full name in the hint", async () => {
    await CompanySettings.updateOne(
      { companyId: A.companyId },
      { $set: { "terminology.project": { en: "Job site", fr: "Chantier" } } },
      { upsert: true }
    );
    const { body } = await feed(A.admin);
    const start = body.items.find((item: { source: string; recordId: string }) => item.source === "project_start" && item.recordId === String(alphaRecords.project._id));
    const end = body.items.find((item: { source: string }) => item.source === "project_end");
    expect(start).toMatchObject({ title: "Début du chantier : Alpha team project", hint: "Alpha-PRJ-1 · Alpha team project" });
    expect(end).toMatchObject({ title: "Fin prévue du chantier : Alpha team project" });
    // Other sources keep their own words.
    expect(body.items.find((item: { source: string }) => item.source === "supplier_payment_due").title).toBe("Paiement fournisseur dû : Alpha Supplies");
  });

  it("shortens a long name at a word", () => {
    expect(shortName("Réfection complète de la toiture terrasse du bâtiment B")).toBe("Réfection complète de la toiture…");
    expect(shortName("  Toiture   Muller ")).toBe("Toiture Muller");
  });
});
