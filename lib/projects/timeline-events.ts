/**
 * Client list 23 Dec 2026 §7: the project history also shows the work orders (created, completed), the documents, the
 * planned people, the reception report, the payments and the dates an amendment was sent and answered.
 *
 * Every event is read from the record itself (never from a second log), so what happened before this change appears
 * too, and one event has exactly one source: signed reports and amendments archived as read-only documents are not
 * listed again as « Document ajouté ». One record gives one entry per date: `refs.event` tells them apart.
 *
 * The queries are bounded by the project (its index) and limited to one page; the caller checks the module rights.
 */
import mongoose from "mongoose";

import Amendment from "@/db/models/Amendment";
import CompletionReport from "@/db/models/CompletionReport";
import DocumentModel from "@/db/models/Document";
import Invoice from "@/db/models/Invoice";
import Payment from "@/db/models/Payment";
import ProjectAssignment from "@/db/models/ProjectAssignment";
import Task from "@/db/models/Task";
import User from "@/db/models/User";
import { createI18nKey } from "@/lib/i18n/messages";

type ObjectIdT = mongoose.Types.ObjectId;

export const TIMELINE_EVENT_TYPES = ["task", "document", "assignment", "completion", "payment"] as const;
export type TimelineEventType = (typeof TIMELINE_EVENT_TYPES)[number];

export type TimelineEventEntry = {
  type: TimelineEventType | "amendment";
  id: string;
  at: string;
  actor: { id: string | null; name: string | null };
  actorUserId: string | null;
  summary: string;
  refs: Record<string, unknown>;
};

export type EventSource = {
  companyId: ObjectIdT;
  projectId: ObjectIdT;
  take: number;
  /** Condition "strictly after the page cursor" on a date field; without a cursor: the field holds a date. */
  after: (field: string) => Record<string, unknown>;
};

const TITLE_MAX = 200;
/** The invoices of one project whose payments are looked up. */
const MAX_INVOICES = 1000;
/** A completion saved by the same action that last changed the record: only then is its author known. */
const SAME_ACTION_MS = 5_000;

const text = (value: unknown) => String(value ?? "").slice(0, TITLE_MAX);
const label = (key: string) => createI18nKey(`projectMedia.timeline.events.${key}`);
const by = (userId: unknown): Pick<TimelineEventEntry, "actor" | "actorUserId"> => {
  const id = userId ? String(userId) : null;
  return { actor: { id, name: null }, actorUserId: id };
};
/** Someone without an account (the customer who signed). */
const byName = (name: string | null | undefined): Pick<TimelineEventEntry, "actor" | "actorUserId"> => ({ actor: { id: null, name: name || null }, actorUserId: null });

const newestFirst = (field: string) => ({ [field]: -1, _id: -1 }) as Record<string, -1>;

type TaskEventRow = { _id: ObjectIdT; title: string; createdAt: Date; completedAt?: Date | null; updatedAt?: Date | null; createdBy: ObjectIdT; updatedBy?: ObjectIdT | null };

/** `visibility`: the tasks the caller may see (db/repository/task.ts); null = all of them. */
export async function taskEvents(source: EventSource, visibility: Record<string, unknown> | null): Promise<TimelineEventEntry[]> {
  const base = { companyId: source.companyId, projectId: source.projectId, deletedAt: null };
  const read = (field: string, extra: Record<string, unknown> = {}) =>
    Task.find({ ...base, ...extra, $and: [source.after(field), ...(visibility ? [visibility] : [])] })
      .sort(newestFirst(field))
      .limit(source.take)
      .select("_id title createdAt completedAt updatedAt createdBy updatedBy")
      .lean<TaskEventRow[]>();
  const [created, done] = await Promise.all([read("createdAt"), read("completedAt", { status: "done" })]);
  return [
    ...created.map((row): TimelineEventEntry => ({ type: "task", id: String(row._id), at: row.createdAt.toISOString(), ...by(row.createdBy), summary: label("taskCreated"), refs: { event: "created", taskId: String(row._id), title: text(row.title) } })),
    ...done.map((row): TimelineEventEntry => {
      const at = row.completedAt as Date;
      const sameAction = row.updatedAt && Math.abs(row.updatedAt.getTime() - at.getTime()) <= SAME_ACTION_MS;
      return { type: "task", id: String(row._id), at: at.toISOString(), ...by(sameAction ? row.updatedBy : null), summary: label("taskDone"), refs: { event: "done", taskId: String(row._id), title: text(row.title) } };
    }),
  ];
}

export async function documentEvents(source: EventSource): Promise<TimelineEventEntry[]> {
  const rows = await DocumentModel.find({ companyId: source.companyId, projectId: source.projectId, deletedAt: null, immutable: { $ne: true }, ...source.after("createdAt") })
    .sort(newestFirst("createdAt"))
    .limit(source.take)
    .select("_id name createdAt createdBy")
    .lean<Array<{ _id: ObjectIdT; name: string; createdAt: Date; createdBy: ObjectIdT }>>();
  return rows.map((row) => ({ type: "document", id: String(row._id), at: row.createdAt.toISOString(), ...by(row.createdBy), summary: label("documentAdded"), refs: { event: "added", documentId: String(row._id), title: text(row.name) } }));
}

export async function assignmentEvents(source: EventSource): Promise<TimelineEventEntry[]> {
  const rows = await ProjectAssignment.find({ companyId: source.companyId, projectId: source.projectId, deletedAt: null, ...source.after("createdAt") })
    .sort(newestFirst("createdAt"))
    .limit(source.take)
    .select("_id userId startDate endDate createdAt createdBy")
    .lean<Array<{ _id: ObjectIdT; userId: ObjectIdT; startDate: Date; endDate: Date; createdAt: Date; createdBy: ObjectIdT }>>();
  const people = rows.length
    ? await User.find({ _id: { $in: rows.map((row) => row.userId) }, companyId: source.companyId }).select("_id name").lean<Array<{ _id: ObjectIdT; name?: string }>>()
    : [];
  const names = new Map(people.map((user) => [String(user._id), user.name ?? null]));
  return rows.map((row) => ({
    type: "assignment",
    id: String(row._id),
    at: row.createdAt.toISOString(),
    ...by(row.createdBy),
    summary: label("assigned"),
    refs: { event: "created", personName: names.get(String(row.userId)) ?? null, startDate: row.startDate.toISOString(), endDate: row.endDate.toISOString() },
  }));
}

type CompletionEventRow = {
  _id: ObjectIdT;
  version: number;
  status: string;
  createdAt: Date;
  createdBy: ObjectIdT;
  sentAt?: Date | null;
  signature?: { signedAt?: Date | null; usedAt?: Date | null; signerName?: string | null } | null;
};

export async function completionEvents(source: EventSource): Promise<TimelineEventEntry[]> {
  const read = (field: string, extra: Record<string, unknown> = {}) =>
    CompletionReport.find({ companyId: source.companyId, projectId: source.projectId, ...extra, ...source.after(field) })
      .sort(newestFirst(field))
      .limit(source.take)
      .select("_id version status createdAt createdBy sentAt signature.signedAt signature.usedAt signature.signerName")
      .lean<CompletionEventRow[]>();
  const [created, sent, signed, refused] = await Promise.all([
    read("createdAt"),
    read("sentAt"),
    read("signature.signedAt"),
    // A refused report keeps its answer date when a new version replaces it.
    read("signature.usedAt", { "signature.signedAt": null }),
  ]);
  const entry = (row: CompletionEventRow, event: string, at: Date, actor: Pick<TimelineEventEntry, "actor" | "actorUserId">): TimelineEventEntry => ({
    type: "completion",
    id: String(row._id),
    at: at.toISOString(),
    ...actor,
    summary: label(`completion_${event}`),
    refs: { event, version: row.version },
  });
  return [
    ...created.map((row) => entry(row, "created", row.createdAt, by(row.createdBy))),
    ...sent.map((row) => entry(row, "sent", row.sentAt as Date, by(row.createdBy))),
    ...signed.map((row) => entry(row, "signed", row.signature!.signedAt as Date, byName(row.signature!.signerName))),
    ...refused.map((row) => entry(row, "refused", row.signature!.usedAt as Date, byName(null))),
  ];
}

/** Money received on the project's invoices. Only for viewers who may see invoices and the project's figures. */
export async function paymentEvents(source: EventSource): Promise<TimelineEventEntry[]> {
  const invoices = await Invoice.find({ companyId: source.companyId, projectId: source.projectId }).select("_id invoiceNumber").limit(MAX_INVOICES).lean<Array<{ _id: ObjectIdT; invoiceNumber?: string }>>();
  if (invoices.length === 0) return [];
  const numbers = new Map(invoices.map((row) => [String(row._id), row.invoiceNumber ?? null]));
  const rows = await Payment.find({ invoiceId: { $in: invoices.map((row) => row._id) }, companyId: source.companyId, status: "succeeded", ...source.after("paidAt") })
    .sort(newestFirst("paidAt"))
    .limit(source.take)
    .select("_id invoiceId amount paidAt userId source")
    .lean<Array<{ _id: ObjectIdT; invoiceId: ObjectIdT; amount: number; paidAt: Date; userId: ObjectIdT; source?: string }>>();
  return rows.map((row) => ({
    type: "payment",
    id: String(row._id),
    at: row.paidAt.toISOString(),
    // Payment.userId is the owner of the invoice, not always the person who recorded the payment.
    ...byName(null),
    summary: label("paymentReceived"),
    refs: { event: "received", invoiceId: String(row.invoiceId), number: numbers.get(String(row.invoiceId)) ?? null, amountInclTax: row.amount },
  }));
}

type AmendmentEventRow = {
  _id: ObjectIdT;
  number?: string | null;
  title: string;
  status: string;
  createdBy: ObjectIdT;
  sentAt?: Date | null;
  cancelledAt?: Date | null;
  updatedBy?: ObjectIdT | null;
  signing?: { decision?: string | null; signedAt?: Date | null; signerName?: string | null } | null;
  totals?: { netExclTax?: number | null } | null;
};

/** Sent, answered and cancelled dates of the amendments (their creation is the base entry of lib/projects/timeline.ts). */
export async function amendmentEvents(source: EventSource, canViewMoney: boolean): Promise<TimelineEventEntry[]> {
  const read = (field: string, extra: Record<string, unknown> = {}) =>
    Amendment.find({ companyId: source.companyId, projectId: source.projectId, deletedAt: null, ...extra, ...source.after(field) })
      .sort(newestFirst(field))
      .limit(source.take)
      .select("_id number title status createdBy updatedBy sentAt cancelledAt signing.decision signing.signedAt signing.signerName totals.netExclTax")
      .lean<AmendmentEventRow[]>();
  const [sent, answered, cancelled] = await Promise.all([read("sentAt"), read("signing.signedAt", { "signing.decision": { $in: ["accepted", "refused"] } }), read("cancelledAt", { status: "cancelled" })]);
  const entry = (row: AmendmentEventRow, event: string, at: Date, actor: Pick<TimelineEventEntry, "actor" | "actorUserId">): TimelineEventEntry => ({
    type: "amendment",
    id: String(row._id),
    at: at.toISOString(),
    ...actor,
    summary: createI18nKey(`amendments.timeline.${event}`),
    refs: { event, amendmentId: String(row._id), number: row.number ?? null, title: text(row.title), status: row.status, ...(canViewMoney ? { netExclTax: row.totals?.netExclTax ?? 0 } : {}) },
  });
  return [
    ...sent.map((row) => entry(row, "sent", row.sentAt as Date, by(row.createdBy))),
    ...answered.map((row) => entry(row, row.signing!.decision as string, row.signing!.signedAt as Date, byName(row.signing!.signerName))),
    ...cancelled.map((row) => entry(row, "cancelled", row.cancelledAt as Date, by(row.updatedBy))),
  ];
}
