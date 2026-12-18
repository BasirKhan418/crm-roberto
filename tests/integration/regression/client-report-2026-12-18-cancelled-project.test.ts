/**
 * Client report 18 Dec 2026 I4: a cancelled or closed ("clôturé") project is fully read-only.
 *
 * One table, one line per write of a project (route handlers, the way the browser calls them). Each line says what
 * the rule is:
 *  - "write":    refused on a cancelled AND on a closed project → 409, code `project_read_only`, one clear message;
 *  - "closedOk": refused on a cancelled project, still possible on a closed one (completion report, reservations);
 *  - "always":   never refused for the status (reads, releases, clean-up actions that must not stay stuck).
 * A line that is not refused may still answer 400 / 404 for its own reasons (the bodies are minimal): what is
 * asserted is that the read-only rule did not block it.
 */
import mongoose from "mongoose";
import { NextRequest } from "next/server";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

import Company from "@/db/models/Company";
import Expense from "@/db/models/Expense";
import ExpenseCategory from "@/db/models/ExpenseCategory";
import Project from "@/db/models/Project";
import { acceptPublicAmendment } from "@/db/repository/amendment-public";
import { createManualExpense, updateExpense } from "@/db/repository/expense";
import {
  makeAmendment,
  makeAssignment,
  makeCalendarEvent,
  makeCompletionReport,
  makeDecision,
  makeDocument,
  makeExpense,
  makeMaterial,
  makeMaterialRequirement,
  makeProjectChecklist,
  makeProjectMedia,
  makeProjectMessage,
  makeProjectThread,
  makePurchaseOrder,
  makeTask,
  makeTimeEntry,
  makeWorkItem,
  makeExternalParticipant,
} from "@/tests/setup/factories";
import { generateExternalToken } from "@/lib/chat/token";
import { clearDb, startMongo, stopMongo } from "@/tests/setup/mongo";

import { request, type SessionUser } from "../custom-fields/helpers";
import { buildMaterialsWorld } from "../materials/helpers";

const session: { user: SessionUser | null } = { user: null };
vi.mock("@/utils/middlewares/useMe", () => {
  const getMe = async () => (session.user ? { success: true, message: "ok", user: session.user } : { success: false, message: "Unauthorized" });
  return { default: getMe, useMe: getMe };
});

type Handler = (request: NextRequest, context: { params: Promise<Record<string, string>> }) => Promise<Response>;
type Rule = "write" | "closedOk" | "always";
type World = Awaited<ReturnType<typeof seed>>;
type Row = { name: string; rule: Rule; run: (w: World) => Promise<Response | { status?: number; message?: string; code?: string; success?: boolean }> };

const DAY = "2026-12-10";
const oid = () => String(new mongoose.Types.ObjectId());

/** Calls `METHOD` of a route module with the given params and JSON body. */
async function call(modulePath: string, method: "POST" | "PUT" | "PATCH" | "DELETE" | "GET", params: Record<string, string>, body?: unknown, query = ""): Promise<Response> {
  const mod = (await import(/* @vite-ignore */ modulePath)) as Record<string, Handler>;
  const handler = mod[method];
  if (!handler) throw new Error(`${modulePath} has no ${method}`);
  return handler(request(`http://localhost/api/test${query}`, method, method === "GET" ? undefined : (body ?? {})), { params: Promise.resolve(params) });
}

async function seed(status: "cancelled" | "completed") {
  await clearDb();
  const W = await buildMaterialsWorld();
  await Company.updateOne({ _id: W.A.companyId }, { $set: { "featureFlags.construction": true, "featureFlags.businessCenter": true } });
  session.user = W.A.admin;
  const companyId = W.A.companyId;
  const admin = W.A.admin.id;
  const projectId = W.projectA;
  const project = await Project.findById(projectId).lean<{ clientId: mongoose.Types.ObjectId }>();
  const clientId = project!.clientId;

  const task = await makeTask({ companyId, createdBy: admin, projectId, assigneeId: admin, title: "Pose" });
  const taskToCancel = await makeTask({ companyId, createdBy: admin, projectId, assigneeId: admin, title: "À annuler" });
  const timeEntry = await makeTimeEntry({ companyId, projectId, userId: admin, date: DAY, hours: 2 });
  const event = await makeCalendarEvent({ companyId, createdBy: admin, projectId, start: new Date("2026-12-20T08:00:00Z"), end: new Date("2026-12-20T09:00:00Z") });
  const eventToDelete = await makeCalendarEvent({ companyId, createdBy: admin, projectId, start: new Date("2026-12-21T08:00:00Z"), end: new Date("2026-12-21T09:00:00Z") });
  const document = await makeDocument({ companyId, createdBy: admin, projectId, name: "Plan" });
  const decision = await makeDecision({ companyId, projectId, createdBy: admin });
  const assignment = await makeAssignment({ companyId, projectId, userId: W.A.technician.id, createdBy: admin, startDate: "2026-12-22", endDate: "2026-12-23" });
  const assignmentToDelete = await makeAssignment({ companyId, projectId, userId: W.A.technician.id, createdBy: admin, startDate: "2026-12-28", endDate: "2026-12-29" });
  const checklist = await makeProjectChecklist({ companyId, projectId, date: DAY, items: [{ itemId: "a", category: "safety", label: "Casque" }], createdBy: admin });
  const material = await makeMaterial({ companyId, name: "Tuiles", stockOnHand: 50, stockReserved: 5, createdBy: admin });
  const requirement = await makeMaterialRequirement({ companyId, projectId, materialId: material._id, requiredQty: 30, reservedQty: 5, createdBy: admin });
  const draftOrder = await makePurchaseOrder({ companyId, number: "BC-1", supplierId: W.supplierA, requestedBy: admin, projectId, status: "draft", lines: [{ materialId: material._id, quantity: 3 }] });
  const approvedOrder = await makePurchaseOrder({ companyId, number: "BC-3", supplierId: W.supplierA, requestedBy: admin, projectId, status: "approved", lines: [{ materialId: material._id, quantity: 3 }] });
  const sentOrder = await makePurchaseOrder({ companyId, number: "BC-2", supplierId: W.supplierA, requestedBy: admin, projectId, status: "sent", lines: [{ materialId: material._id, quantity: 3 }] });
  const media = await makeProjectMedia({ companyId, projectId, uploadedBy: admin, processingStatus: "ready" });
  const thread = await makeProjectThread({ companyId, projectId, title: "Général", visibility: "internal", createdBy: admin, memberUserIds: [admin] });
  const message = await makeProjectMessage({ companyId, projectId, threadId: thread._id, body: "Bonjour", author: { type: "user", userId: admin } });
  const guestToken = generateExternalToken();
  const amendmentToken = generateExternalToken();
  const guest = await makeExternalParticipant({ companyId, projectId, invitedBy: admin, token: guestToken, name: "Client", email: "guest@example.test" });
  const externalThread = await makeProjectThread({ companyId, projectId, title: "Client", visibility: "external", createdBy: admin, memberUserIds: [admin], externalParticipantIds: [guest._id] });
  const workItem = await makeWorkItem({ companyId, projectId, order: 1, description: "Toiture", unit: "m2", contractQuantity: 100, unitPriceExcludingTax: 10 });
  const amendment = await makeAmendment({ companyId, projectId, createdBy: admin, title: "Supplément", status: "draft" });
  const sentAmendment = await makeAmendment({ companyId, projectId, createdBy: admin, title: "Supplément envoyé", status: "sent", number: "AV-1", token: amendmentToken, tokenExpiresAt: new Date(Date.now() + 86_400_000) });
  const report = await makeCompletionReport({ companyId, projectId, clientId, createdBy: admin, status: "draft", reservations: [{ description: "Retouche peinture" }] });
  const reservationId = String((report as unknown as { reservations: Array<{ _id: mongoose.Types.ObjectId }> }).reservations[0]._id);
  const category = await ExpenseCategory.create({ companyId, name: "Matériaux", slug: `materiaux-${status}` });
  const expense = await makeExpense({ companyId, userId: admin });
  await Expense.collection.updateOne({ _id: expense._id }, { $set: { projectId, categoryId: category._id } });
  const otherExpense = await makeExpense({ companyId, userId: admin });
  await Expense.collection.updateOne({ _id: otherExpense._id }, { $set: { categoryId: category._id } });

  await Project.updateOne({ _id: projectId }, { $set: { status } });
  const id = (value: { _id: unknown }) => String(value._id);
  return {
    W,
    companyId,
    admin,
    projectId,
    clientId: String(clientId),
    task: id(task),
    taskToCancel: id(taskToCancel),
    timeEntry: id(timeEntry),
    event: id(event),
    eventToDelete: id(eventToDelete),
    document: id(document),
    decision: id(decision),
    assignment: id(assignment),
    assignmentToDelete: id(assignmentToDelete),
    checklist: id(checklist),
    material: id(material),
    requirement: id(requirement),
    draftOrder: id(draftOrder),
    approvedOrder: id(approvedOrder),
    sentOrder: id(sentOrder),
    media: id(media),
    thread: id(thread),
    message: id(message),
    guest: id(guest),
    guestToken,
    externalThread: id(externalThread),
    workItem: id(workItem),
    amendment: id(amendment),
    amendmentToken,
    sentAmendment: id(sentAmendment),
    report: id(report),
    reservationId,
    category: id(category),
    expense: id(expense),
    otherExpense: id(otherExpense),
  };
}

const P = "@/app/api/projects/[id]";
const ROWS: Row[] = [
  // ── Vue d'ensemble / fiche ──
  { name: "project: edit the main fields", rule: "write", run: (w) => call(`${P}/route`, "PATCH", { id: w.projectId }, { name: "Autre nom" }) },
  { name: "project: link a document", rule: "write", run: (w) => call(`${P}/links/route`, "POST", { id: w.projectId }, { type: "expense", id: w.otherExpense }) },
  { name: "project: unlink a document", rule: "write", run: (w) => call(`${P}/links/route`, "DELETE", { id: w.projectId }, { type: "expense", id: w.expense }) },
  { name: "project: reminder rules", rule: "write", run: (w) => call(`${P}/reminder-rules/route`, "PUT", { id: w.projectId }, { rules: [{ event: "assignment_start", inherit: true }] }) },

  // ── Suivi: ouvrages, avancement, tâches, journal, heures, checklists, planning ──
  { name: "work items: add", rule: "write", run: (w) => call(`${P}/work-items/route`, "POST", { id: w.projectId }, { description: "Ligne ajoutée", contractQuantity: 1 }) },
  { name: "work items: edit", rule: "write", run: (w) => call("@/app/api/work-items/[id]/route", "PATCH", { id: w.workItem }, { description: "Toiture modifiée" }) },
  { name: "progress: one item", rule: "write", run: (w) => call(`${P}/work-items/[workItemId]/progress/route`, "POST", { id: w.projectId, workItemId: w.workItem }, { completedQuantity: 10 }) },
  { name: "progress: batch", rule: "write", run: (w) => call(`${P}/progress/batch/route`, "POST", { id: w.projectId }, { entries: [{ workItemId: w.workItem, completedQuantity: 10 }] }) },
  { name: "tasks: create", rule: "write", run: (w) => call("@/app/api/tasks/route", "POST", {}, { title: "Nouvelle tâche", projectId: w.projectId }) },
  { name: "tasks: edit", rule: "write", run: (w) => call("@/app/api/tasks/[id]/route", "PATCH", { id: w.task }, { title: "Pose (modifiée)" }) },
  { name: "tasks: mark done", rule: "write", run: (w) => call("@/app/api/tasks/[id]/status/route", "POST", { id: w.task }, { to: "done" }) },
  { name: "tasks: comment", rule: "write", run: (w) => call("@/app/api/tasks/[id]/comments/route", "POST", { id: w.task }, { body: "Commentaire" }) },
  { name: "tasks: delegate", rule: "write", run: (w) => call("@/app/api/tasks/[id]/delegate/route", "POST", { id: w.task }, { toUserId: w.W.A.technician.id }) },
  { name: "tasks: delete", rule: "write", run: (w) => call("@/app/api/tasks/[id]/route", "DELETE", { id: w.task }) },
  { name: "tasks: cancel (clean-up)", rule: "always", run: (w) => call("@/app/api/tasks/[id]/status/route", "POST", { id: w.taskToCancel }, { to: "cancelled" }) },
  { name: "journal: save a daily report", rule: "write", run: (w) => call(`${P}/daily-reports/[date]/route`, "PUT", { id: w.projectId, date: DAY }, { summary: "RAS" }) },
  { name: "journal: delete a daily report", rule: "write", run: (w) => call(`${P}/daily-reports/[date]/route`, "DELETE", { id: w.projectId, date: DAY }) },
  { name: "journal: validate", rule: "write", run: (w) => call(`${P}/daily-reports/[date]/validate/route`, "POST", { id: w.projectId, date: DAY }) },
  { name: "journal: unlock", rule: "write", run: (w) => call(`${P}/daily-reports/[date]/unlock/route`, "POST", { id: w.projectId, date: DAY }) },
  { name: "hours: log", rule: "write", run: (w) => call("@/app/api/time-entries/route", "POST", {}, { projectId: w.projectId, date: DAY, hours: 3 }) },
  { name: "hours: edit", rule: "write", run: (w) => call("@/app/api/time-entries/[id]/route", "PATCH", { id: w.timeEntry }, { hours: 4 }) },
  { name: "hours: delete", rule: "write", run: (w) => call("@/app/api/time-entries/[id]/route", "DELETE", { id: w.timeEntry }) },
  { name: "checklists: start a new one", rule: "write", run: (w) => call(`${P}/checklists/route`, "POST", { id: w.projectId }, { date: "2026-12-11" }) },
  { name: "checklists: tick an item", rule: "write", run: (w) => call("@/app/api/checklists/[checklistId]/items/[itemId]/route", "PATCH", { checklistId: w.checklist, itemId: "a" }, { confirmed: true }) },
  { name: "checklists: complete", rule: "write", run: (w) => call("@/app/api/checklists/[checklistId]/complete/route", "POST", { checklistId: w.checklist }) },
  { name: "planning: assign someone", rule: "write", run: (w) => call(`${P}/assignments/route`, "POST", { id: w.projectId }, { userId: w.W.A.technician.id, startDate: "2027-01-04", endDate: "2027-01-05" }) },
  { name: "planning: edit an assignment", rule: "write", run: (w) => call(`${P}/assignments/[assignmentId]/route`, "PATCH", { id: w.projectId, assignmentId: w.assignment }, { instructions: "Apporter l'échelle" }) },
  { name: "planning: remove an assignment (clean-up)", rule: "always", run: (w) => call(`${P}/assignments/[assignmentId]/route`, "DELETE", { id: w.projectId, assignmentId: w.assignmentToDelete }) },
  { name: "calendar: create an event", rule: "write", run: (w) => call("@/app/api/calendar/route", "POST", {}, { title: "Visite", start: "2027-01-06T08:00:00.000Z", end: "2027-01-06T09:00:00.000Z", projectId: w.projectId }) },
  { name: "calendar: edit an event", rule: "write", run: (w) => call("@/app/api/calendar/[id]/route", "PATCH", { id: w.event }, { title: "Visite déplacée" }) },
  { name: "calendar: delete an event (clean-up)", rule: "always", run: (w) => call("@/app/api/calendar/[id]/route", "DELETE", { id: w.eventToDelete }) },

  // ── Finances: avenants, échéancier, retenue ──
  { name: "amendments: create", rule: "write", run: (w) => call(`${P}/amendments/route`, "POST", { id: w.projectId }, { title: "Avenant" }) },
  { name: "amendments: field report", rule: "write", run: (w) => call(`${P}/amendments/report/route`, "POST", { id: w.projectId }, { title: "Imprévu" }) },
  { name: "amendments: edit", rule: "write", run: (w) => call(`${P}/amendments/[amendmentId]/route`, "PATCH", { id: w.projectId, amendmentId: w.amendment }, { title: "Avenant modifié" }) },
  { name: "amendments: send", rule: "write", run: (w) => call(`${P}/amendments/[amendmentId]/send/route`, "POST", { id: w.projectId, amendmentId: w.amendment }, { recipients: ["client@example.test"] }) },
  { name: "amendments: cancel", rule: "write", run: (w) => call(`${P}/amendments/[amendmentId]/cancel/route`, "POST", { id: w.projectId, amendmentId: w.amendment }) },
  { name: "amendments: reopen", rule: "write", run: (w) => call(`${P}/amendments/[amendmentId]/reopen/route`, "POST", { id: w.projectId, amendmentId: w.amendment }) },
  { name: "amendments: delete", rule: "write", run: (w) => call(`${P}/amendments/[amendmentId]/route`, "DELETE", { id: w.projectId, amendmentId: w.amendment }) },
  { name: "amendments: invoice the accepted extra work (garage)", rule: "closedOk", run: (w) => call(`${P}/amendments/[amendmentId]/invoice/route`, "POST", { id: w.projectId, amendmentId: w.amendment }) },
  { name: "billing: save the schedule", rule: "write", run: (w) => call(`${P}/billing/schedule/route`, "PUT", { id: w.projectId }, { entries: [] }) },
  { name: "billing: skip a schedule step", rule: "write", run: (w) => call(`${P}/billing/schedule/[entryId]/skip/route`, "POST", { id: w.projectId, entryId: oid() }) },
  { name: "billing: release the retention", rule: "always", run: (w) => call(`${P}/billing/retention/release/route`, "POST", { id: w.projectId }) },

  // ── Matériel et commandes ──
  { name: "materials: add a need", rule: "write", run: (w) => call(`${P}/material-requirements/route`, "POST", { id: w.projectId }, { materialId: w.material, requiredQty: 1 }) },
  { name: "materials: needs from the work items", rule: "write", run: (w) => call(`${P}/material-requirements/from-work-items/route`, "POST", { id: w.projectId }, {}) },
  { name: "materials: edit a need", rule: "write", run: (w) => call(`${P}/material-requirements/[reqId]/route`, "PATCH", { id: w.projectId, reqId: w.requirement }, { requiredQty: 40 }) },
  { name: "materials: delete a need", rule: "write", run: (w) => call(`${P}/material-requirements/[reqId]/route`, "DELETE", { id: w.projectId, reqId: w.requirement }) },
  { name: "materials: reserve", rule: "write", run: (w) => call(`${P}/material-requirements/[reqId]/reserve/route`, "POST", { id: w.projectId, reqId: w.requirement }, { quantity: 1 }) },
  { name: "materials: consume", rule: "write", run: (w) => call(`${P}/material-requirements/[reqId]/consume/route`, "POST", { id: w.projectId, reqId: w.requirement }, { quantity: 1 }) },
  { name: "materials: release a reservation", rule: "always", run: (w) => call(`${P}/material-requirements/[reqId]/release/route`, "POST", { id: w.projectId, reqId: w.requirement }, { quantity: 1 }) },
  { name: "orders: order the shortages", rule: "write", run: (w) => call("@/app/api/purchase-orders/from-shortages/route", "POST", {}, { projectId: w.projectId }) },
  { name: "orders: create", rule: "write", run: (w) => call("@/app/api/purchase-orders/route", "POST", {}, { supplierId: w.W.supplierA, projectId: w.projectId, lines: [{ materialId: w.material, quantity: 2, unitPriceExclTax: 3 }] }) },
  { name: "orders: edit a draft", rule: "write", run: (w) => call("@/app/api/purchase-orders/[id]/route", "PATCH", { id: w.draftOrder }, { notes: "Urgent" }) },
  { name: "orders: submit a draft", rule: "write", run: (w) => call("@/app/api/purchase-orders/[id]/submit/route", "POST", { id: w.draftOrder }) },
  { name: "orders: send to the supplier", rule: "write", run: (w) => call("@/app/api/purchase-orders/[id]/send/route", "POST", { id: w.approvedOrder }, {}) },
  { name: "orders: receive goods already ordered", rule: "always", run: (w) => call("@/app/api/purchase-orders/[id]/receipts/route", "POST", { id: w.sentOrder }, { lines: [] }) },
  { name: "orders: cancel (clean-up)", rule: "always", run: (w) => call("@/app/api/purchase-orders/[id]/cancel/route", "POST", { id: w.sentOrder }, { reason: "Chantier arrêté" }) },

  // ── Documents et photos ──
  { name: "documents: rename", rule: "write", run: (w) => call("@/app/api/documents/[id]/route", "PATCH", { id: w.document }, { name: "Plan v2" }) },
  { name: "documents: delete", rule: "write", run: (w) => call("@/app/api/documents/[id]/route", "DELETE", { id: w.document }) },
  { name: "photos: upload slot", rule: "write", run: (w) => call(`${P}/media/presign/route`, "POST", { id: w.projectId }, { fileName: "a.jpg", mimeType: "image/jpeg", size: 1000 }) },
  { name: "photos: register", rule: "write", run: (w) => call(`${P}/media/route`, "POST", { id: w.projectId }, {}) },
  { name: "photos: delivery note of goods already ordered (upload slot)", rule: "always", run: (w) => call(`${P}/media/presign/route`, "POST", { id: w.projectId }, { fileName: "bl.jpg", mimeType: "image/jpeg", sizeBytes: 1000, kind: "photo" }, "?purpose=delivery") },
  { name: "photos: the delivery exception only takes a delivery note", rule: "write", run: (w) => call(`${P}/media/route`, "POST", { id: w.projectId }, { kind: "comment", comment: "Photo de chantier", category: "progress" }, "?purpose=delivery") },
  { name: "photos: edit the caption", rule: "write", run: (w) => call(`${P}/media/[mediaId]/route`, "PATCH", { id: w.projectId, mediaId: w.media }, { title: "Façade" }) },
  { name: "photos: delete", rule: "write", run: (w) => call(`${P}/media/[mediaId]/route`, "DELETE", { id: w.projectId, mediaId: w.media }) },

  // ── Échanges: conversations, invités, décisions ──
  { name: "chat: new conversation", rule: "write", run: (w) => call(`${P}/threads/route`, "POST", { id: w.projectId }, { title: "Nouveau", visibility: "internal" }) },
  { name: "chat: conversation settings", rule: "write", run: (w) => call(`${P}/threads/[threadId]/route`, "PATCH", { id: w.projectId, threadId: w.thread }, { title: "Renommé" }) },
  { name: "chat: post a message", rule: "write", run: (w) => call(`${P}/threads/[threadId]/messages/route`, "POST", { id: w.projectId, threadId: w.thread }, { body: "Message" }) },
  { name: "chat: edit a message", rule: "write", run: (w) => call(`${P}/threads/[threadId]/messages/[messageId]/route`, "PATCH", { id: w.projectId, threadId: w.thread, messageId: w.message }, { body: "Corrigé" }) },
  { name: "chat: delete a message", rule: "write", run: (w) => call(`${P}/threads/[threadId]/messages/[messageId]/route`, "DELETE", { id: w.projectId, threadId: w.thread, messageId: w.message }) },
  { name: "chat: attach a file", rule: "write", run: (w) => call(`${P}/threads/[threadId]/upload-presign/route`, "POST", { id: w.projectId, threadId: w.thread }, { fileName: "a.pdf", mimeType: "application/pdf", size: 1000 }) },
  { name: "chat: mark as read", rule: "always", run: (w) => call(`${P}/threads/[threadId]/read/route`, "POST", { id: w.projectId, threadId: w.thread }) },
  { name: "guests: invite", rule: "write", run: (w) => call(`${P}/external-participants/route`, "POST", { id: w.projectId }, { name: "Architecte", email: "archi@example.test", role: "architect" }) },
  { name: "guests: edit", rule: "write", run: (w) => call(`${P}/external-participants/[participantId]/route`, "PATCH", { id: w.projectId, participantId: w.guest }, { name: "Client X" }) },
  { name: "guests: renew the link", rule: "write", run: (w) => call(`${P}/external-participants/[participantId]/renew/route`, "POST", { id: w.projectId, participantId: w.guest }) },
  { name: "guest portal: post a message", rule: "write", run: (w) => call("@/app/api/external/[token]/threads/[threadId]/messages/route", "POST", { token: w.guestToken, threadId: w.externalThread }, { body: "Bonjour" }) },
  { name: "guest portal: attach a file", rule: "write", run: (w) => call("@/app/api/external/[token]/threads/[threadId]/upload-presign/route", "POST", { token: w.guestToken, threadId: w.externalThread }, { fileName: "a.pdf", mimeType: "application/pdf", size: 1000 }) },
  { name: "guests: revoke the link (clean-up)", rule: "always", run: (w) => call(`${P}/external-participants/[participantId]/revoke/route`, "POST", { id: w.projectId, participantId: w.guest }) },
  { name: "decisions: add", rule: "write", run: (w) => call(`${P}/decisions/route`, "POST", { id: w.projectId }, { title: "Choix", decision: "Tuile rouge" }) },
  { name: "decisions: edit", rule: "write", run: (w) => call(`${P}/decisions/[decisionId]/route`, "PATCH", { id: w.projectId, decisionId: w.decision }, { title: "Choix modifié" }) },
  { name: "decisions: delete", rule: "write", run: (w) => call(`${P}/decisions/[decisionId]/route`, "DELETE", { id: w.projectId, decisionId: w.decision }) },

  // ── Réception / levée des réserves: possible on a closed project, not on a cancelled one ──
  { name: "completion: create a report", rule: "closedOk", run: (w) => call(`${P}/completion-reports/route`, "POST", { id: w.projectId }, {}) },
  { name: "completion: edit a report", rule: "closedOk", run: (w) => call(`${P}/completion-reports/[reportId]/route`, "PATCH", { id: w.projectId, reportId: w.report }, { summary: "Réception" }) },
  { name: "completion: new version", rule: "closedOk", run: (w) => call(`${P}/completion-reports/[reportId]/new-version/route`, "POST", { id: w.projectId, reportId: w.report }) },
  { name: "completion: send for signature", rule: "closedOk", run: (w) => call(`${P}/completion-reports/[reportId]/send-remote/route`, "POST", { id: w.projectId, reportId: w.report }, {}) },
  { name: "completion: sign on site", rule: "closedOk", run: (w) => call(`${P}/completion-reports/[reportId]/sign-onsite/route`, "POST", { id: w.projectId, reportId: w.report }, {}) },
  { name: "completion: lift a reservation", rule: "closedOk", run: (w) => call(`${P}/completion-reports/[reportId]/reservations/[reservationId]/resolve/route`, "PATCH", { id: w.projectId, reportId: w.report, reservationId: w.reservationId }, {}) },
  { name: "completion: reopen a reservation", rule: "closedOk", run: (w) => call(`${P}/completion-reports/[reportId]/reservations/[reservationId]/resolve/route`, "DELETE", { id: w.projectId, reportId: w.report, reservationId: w.reservationId }) },
  { name: "completion: dictation helper", rule: "closedOk", run: (w) => call(`${P}/dictation/route`, "POST", { id: w.projectId }, {}) },

  // ── Dépenses (repository: the route needs uploaded files) ──
  {
    name: "expenses: create on the project",
    rule: "write",
    run: async (w) => {
      const result = await createManualExpense({ companyId: String(w.companyId), createdBy: w.admin, payload: { amountExclVatCents: 1000, vatRate: 17, expenseDate: new Date("2026-12-01T00:00:00Z"), categoryId: w.category, expenseType: "purchase", projectId: w.projectId } as never });
      return { ...result, status: (result as { code?: string }).code === "project_read_only" ? 409 : 200 };
    },
  },
  {
    name: "expenses: move another expense to the project",
    rule: "write",
    run: async (w) => {
      const result = await updateExpense({ companyId: String(w.companyId), expenseId: w.otherExpense, updatedBy: w.admin, payload: { projectId: w.projectId } as never });
      return { ...result, status: (result as { code?: string }).code === "project_read_only" ? 409 : 200 };
    },
  },
  {
    name: "expenses: edit one already on the project (supplier invoice follow-up)",
    rule: "always",
    run: async (w) => {
      const result = await updateExpense({ companyId: String(w.companyId), expenseId: w.expense, updatedBy: w.admin, payload: { notes: "Facture reçue" } as never });
      return { ...result, status: 200 };
    },
  },

  // ── Customer signing an old amendment link ──
  {
    name: "public link: the customer accepts an amendment",
    rule: "write",
    run: async (w) => {
      const result = await acceptPublicAmendment({ token: w.amendmentToken, input: { signerName: "Client", signatureDataUrl: "data:image/png;base64,AAAA", accepted: true } as never });
      return { ...(result as object), code: (result as { status?: number; message?: string }).message?.includes("projects.readOnly") ? "project_read_only" : undefined } as { status?: number; message?: string; code?: string };
    },
  },

  // ── Reading always works ──
  { name: "read: project", rule: "always", run: (w) => call(`${P}/route`, "GET", { id: w.projectId }) },
  { name: "read: material needs", rule: "always", run: (w) => call(`${P}/material-requirements/route`, "GET", { id: w.projectId }) },
  { name: "read: amendments", rule: "always", run: (w) => call(`${P}/amendments/route`, "GET", { id: w.projectId }) },
  { name: "read: conversations", rule: "always", run: (w) => call(`${P}/threads/route`, "GET", { id: w.projectId }) },
  { name: "read: photos", rule: "always", run: (w) => call(`${P}/media/route`, "GET", { id: w.projectId }) },
];

beforeAll(startMongo);
afterAll(stopMongo);

const MESSAGE = { cancelled: "__i18n__:projects.readOnlyCancelled", completed: "__i18n__:projects.readOnlyCompleted" } as const;

for (const status of ["cancelled", "completed"] as const) {
  describe(`I4: a ${status} project is read-only`, () => {
    let world: World;
    beforeAll(async () => {
      world = await seed(status);
    });

    it.each(ROWS.map((row) => [row.name, row] as const))("%s", async (_name, row) => {
      session.user = world.W.A.admin;
      const answer = await row.run(world);
      const body = answer instanceof Response ? ((await answer.json().catch(() => ({}))) as { code?: string; message?: string }) : answer;
      const refused = row.rule === "write" || (row.rule === "closedOk" && status === "cancelled");
      if (refused) {
        expect({ status: answer.status, message: body.message }).toEqual({ status: 409, message: MESSAGE[status] });
        expect(body.code).toBe("project_read_only");
      } else {
        expect(body.code).not.toBe("project_read_only");
        expect(String(body.message ?? "")).not.toContain("projects.readOnly");
        expect(String(body.message ?? "")).not.toContain("projects.cancelledNoWork");
      }
    });

    it("the amendment page offers no action", async () => {
      const response = await call(`${P}/amendments/[amendmentId]/route`, "GET", { id: world.projectId, amendmentId: world.sentAmendment });
      expect(response.status).toBe(200);
      expect(((await response.json()) as { item: { allowedActions: string[] } }).item.allowedActions).toEqual([]);
    });

    it("the status can still change the way the state machine allows", async () => {
      // A closed project is reopened by an administrator; a cancelled one is terminal (it can only be deleted).
      const response = await call(`${P}/status/route`, "POST", { id: world.projectId }, { to: "in_progress" });
      const body = (await response.json()) as { code?: string };
      expect(body.code).not.toBe("project_read_only");
      expect(response.status).toBe(status === "completed" ? 200 : 409);
    });
  });
}

describe("I4: an open project is not touched by the rule", () => {
  it("accepts a write on a project in progress", async () => {
    await clearDb();
    const W = await buildMaterialsWorld();
    await Company.updateOne({ _id: W.A.companyId }, { $set: { "featureFlags.construction": true, "featureFlags.businessCenter": true } });
    session.user = W.A.admin;
    const created = await call(`${P}/decisions/route`, "POST", { id: W.projectA }, { title: "Choix", decision: "Tuile rouge" });
    expect(created.status).toBe(201);
    const task = await call("@/app/api/tasks/route", "POST", {}, { title: "Nouvelle tâche", projectId: W.projectA });
    expect(task.status).toBe(201);
  });
});
