/**
 * M06/B5: project history timeline = ProjectMedia (not deleted) + ProjectMessage (only in the threads the caller may
 * see, M06-D10; none without projectChat:view) + StockMovement (receipts and consumption of the project, with
 * materials:view) + the project's AuditLog entries (with projects:view), newest first.
 *
 * Order and cursor: one total order (at desc, _id desc) across the four sources, where `at` is capturedAt (media),
 * createdAt (messages), occurredAt (stock) and performedAt (audit). The cursor is the (at, _id) of the last item of a
 * page; every source query is `at ≤ cursor.at AND NOT (at = cursor.at AND _id ≥ cursor.id)`, sorted (at, _id) desc and
 * limited to limit + 1, served by an index ending with `_id: -1` (no SORT stage). Merging the four sorted lists and
 * keeping the first `limit` items gives stable pages: no duplicate and no gap, even when items share a timestamp.
 *
 * Money (M06-D5): stock unit costs are removed without canViewMaterialCost (stripMoney); audit values of money fields
 * (budget, *ExclTax, …) are removed without projectFinancials:view.
 * Items: { type, id, at, actor {id, name}, summary, refs }. `summary` is the user's text for media and messages, an
 * i18n key (createI18nKey) for stock and audit items. Never a storage key.
 *
 * M07/B3–B4: two more sources, each index-served and ending with _id: -1 (pinned with hint(), M06 trap):
 * progress entries (with progress:view; at = recordedAt) and amendments (with amendments:view; at = createdAt, the
 * refs.netExclTax only with projectFinancials:view).
 *
 * Client list 23 Dec 2026 §7: lib/projects/timeline-events.ts adds work orders, documents, planned people, the
 * reception report, payments and the later dates of an amendment. One record may give several entries (refs.event).
 */
import mongoose from "mongoose";

import ConnectDb from "@/db/connectDb";
import Amendment from "@/db/models/Amendment";
import Invoice from "@/db/models/Invoice";
import AuditLog from "@/db/models/AuditLog";
import Material from "@/db/models/Material";
import ProgressEntry from "@/db/models/ProgressEntry";
import ProjectMedia from "@/db/models/ProjectMedia";
import ProjectMessage from "@/db/models/ProjectMessage";
import ProjectThread from "@/db/models/ProjectThread";
import StockMovement from "@/db/models/StockMovement";
import User from "@/db/models/User";
import WorkItem from "@/db/models/WorkItem";
import { taskVisibilityFilter, type TaskAccess } from "@/db/repository/task";
import { isMoneyKey } from "@/lib/financials/strip";
import { createI18nKey } from "@/lib/i18n/messages";
import { M06_MONEY_PATHS, stripMoney } from "@/lib/projects/financial-mask";
import { amendmentEvents, assignmentEvents, completionEvents, documentEvents, paymentEvents, taskEvents, TIMELINE_EVENT_TYPES, type EventSource } from "@/lib/projects/timeline-events";

type ObjectIdT = mongoose.Types.ObjectId;

export const TIMELINE_TYPES = ["media", "message", "stock", "audit", "progress", "amendment", "invoice", ...TIMELINE_EVENT_TYPES] as const;
export type TimelineType = (typeof TIMELINE_TYPES)[number];
export const TIMELINE_STOCK_TYPES = ["receipt", "consumption", "return", "site_receipt", "site_consumption"] as const;
const AUDIT_SUMMARIES = new Set(["created", "updated", "status_changed", "deleted", "linked", "unlinked"]);
/** Client report 16 Dec 2026: a workflow step change reads « Étape du projet modifiée », not « Activité du projet ». */
/**
 * Client list 23 Dec 2026 §7: records filed on the project under a field name of their own ("clientReport",
 * "thread:<id>", …). The label names the record: « Chantier créé » is only the creation of the project itself.
 */
const AUDIT_RECORDS: Record<string, readonly string[]> = {
  clientReport: ["created", "deleted", "emailed"],
  loadingSlip: ["created"],
  retentionReleaseRequest: ["emailed"],
  thread: ["created", "updated", "archived", "restored"],
  externalParticipant: ["created", "updated", "revoked"],
  message: ["updated", "deleted"],
  planningRelease: ["updated"],
};
export function auditSummaryKey(action: string, fieldName?: string | null): string {
  const root = fieldName?.split(/[:.]/)[0] ?? "";
  if (root === "dailyReport") return "daily_report";
  const known = AUDIT_RECORDS[root];
  if (known) return known.includes(action) ? `${root}_${action}` : "other";
  if (action === "workflow.transition") return "step_changed";
  // Creating or deleting the project never carries a field name: with one, something else was created or deleted.
  if (fieldName && (action === "created" || action === "deleted")) return "other";
  return AUDIT_SUMMARIES.has(action) ? action : "other";
}
/** Audit fields whose values are money even though their name is not a money name (project budget object). */
const MONEY_FIELD_ROOTS = new Set(["budget"]);
const SUMMARY_MAX = 200;
/** Threads of one project the timeline considers (bounded; a project has a handful). */
const MAX_THREADS = 500;

export type TimelineItem = {
  type: TimelineType;
  id: string;
  at: string;
  actor: { id: string | null; name: string | null };
  summary: string;
  refs: Record<string, unknown>;
};

export type TimelineViewer = {
  userId: string;
  /** projectChat:view (messages are only read from threads visible to the caller). */
  canViewChat: boolean;
  /** projectChat:manage (sees threads it is not a member of). */
  canManageChat: boolean;
  /** materials:view (stock receipts / consumption). */
  canViewStock: boolean;
  /** projects:view (audit entries of the project). */
  canViewAudit: boolean;
  /** M06-D5 canViewMaterialCost (stock unit costs). */
  canViewMaterialCost: boolean;
  /** projectFinancials:view (money values in audit entries). */
  canViewProjectFinancials: boolean;
  /** M07/B3: progress:view (progress entries). Missing = false. */
  canViewProgress?: boolean;
  /** M07/B4: amendments:view (amendment events). Missing = false. */
  canViewAmendments?: boolean;
  /** M07/B7: invoices:view AND projectFinancials:view (issued project invoices and credit notes). Missing = false. */
  canViewInvoices?: boolean;
  /** tasks:view + the tasks the caller may see. Missing / null = none. */
  tasks?: TaskAccess | null;
  /** documents:view. Missing = false. */
  canViewDocuments?: boolean;
  /** planning:view (who is planned on the project). Missing = false. */
  canViewPlanning?: boolean;
  /** completion:view (reception report). Missing = false. */
  canViewCompletion?: boolean;
};

export type TimelineCursor = { at: Date; id: ObjectIdT };

// ── cursor + merge (pure) ────────────────────────────────────────────────────

export function encodeTimelineCursor(cursor: { at: Date | string; id: string | ObjectIdT }): string {
  const at = cursor.at instanceof Date ? cursor.at.getTime() : new Date(cursor.at).getTime();
  return Buffer.from(JSON.stringify({ t: at, i: String(cursor.id) }), "utf8").toString("base64url");
}

/** null for a malformed cursor (→ 400 in the route). */
export function decodeTimelineCursor(raw: string | null | undefined): TimelineCursor | null {
  if (!raw || !/^[A-Za-z0-9_-]{1,200}$/.test(raw)) return null;
  try {
    const parsed = JSON.parse(Buffer.from(raw, "base64url").toString("utf8")) as { t?: unknown; i?: unknown };
    if (typeof parsed.t !== "number" || !Number.isFinite(parsed.t) || typeof parsed.i !== "string" || !/^[a-f0-9]{24}$/.test(parsed.i)) return null;
    const at = new Date(parsed.t);
    if (Number.isNaN(at.getTime())) return null;
    return { at, id: new mongoose.Types.ObjectId(parsed.i) };
  } catch {
    return null;
  }
}

/** Total order of the timeline: at desc, then id desc (ObjectId hex strings compare like ObjectIds). */
export function compareTimelineItems(a: { at: string; id: string }, b: { at: string; id: string }): number {
  const diff = new Date(b.at).getTime() - new Date(a.at).getTime();
  if (diff !== 0) return diff;
  return a.id < b.id ? 1 : a.id > b.id ? -1 : 0;
}

/** Merges per-source lists (each already sorted, each holding at most limit + 1 items) into one page. */
export function mergeTimeline<T extends { at: string; id: string }>(lists: T[][], limit: number): { items: T[]; hasMore: boolean } {
  const all = lists.flat().sort(compareTimelineItems);
  // Two events of one record at the same instant share the cursor (at, id): they stay on the same page.
  let end = Math.min(limit, all.length);
  while (end > 0 && end < all.length && all[end].at === all[end - 1].at && all[end].id === all[end - 1].id) end += 1;
  return { items: all.slice(0, end), hasMore: all.length > end };
}

/** Query condition "strictly after the cursor" in (field, _id) desc order. */
export function afterCursor(field: string, cursor: TimelineCursor | null): Record<string, unknown> {
  if (!cursor) return {};
  return { [field]: { $lte: cursor.at }, $nor: [{ [field]: cursor.at, _id: { $gte: cursor.id } }] };
}

// ── thread visibility (M06-D10) ──────────────────────────────────────────────

/**
 * Threads of the project an internal user may see: projectChat:view AND project access (checked by the route) AND
 * (memberUserIds empty OR contains the user OR projectChat:manage).
 */
export async function visibleThreads(params: { companyId: ObjectIdT; projectId: ObjectIdT; viewer: Pick<TimelineViewer, "userId" | "canViewChat" | "canManageChat"> }): Promise<Array<{ _id: ObjectIdT; title: string; visibility: string }>> {
  if (!params.viewer.canViewChat) return [];
  const filter: Record<string, unknown> = { companyId: params.companyId, projectId: params.projectId };
  if (!params.viewer.canManageChat) {
    const members: Array<Record<string, unknown>> = [{ memberUserIds: { $exists: false } }, { memberUserIds: { $size: 0 } }];
    if (/^[a-f0-9]{24}$/i.test(params.viewer.userId)) members.push({ memberUserIds: new mongoose.Types.ObjectId(params.viewer.userId) });
    filter.$or = members;
  }
  return ProjectThread.find(filter).select("_id title visibility").limit(MAX_THREADS).lean<Array<{ _id: ObjectIdT; title: string; visibility: string }>>();
}

// ── sources ──────────────────────────────────────────────────────────────────

type Entry = TimelineItem & { actorUserId: string | null };

const iso = (value: Date) => value.toISOString();
const truncate = (value: string | null | undefined) => String(value ?? "").slice(0, SUMMARY_MAX);
const fileUrl = (projectId: ObjectIdT, mediaId: ObjectIdT, variant: string) => `/api/projects/${String(projectId)}/media/${String(mediaId)}/file?variant=${variant}`;

/** Query shapes of each source (exported for the index-usage tests). */
export function timelineQueries(companyId: ObjectIdT, projectId: ObjectIdT, cursor: TimelineCursor | null, threadIds: ObjectIdT[] = []) {
  return {
    media: {
      filter: { companyId, projectId, deletedAt: null, ...(cursor ? afterCursor("capturedAt", cursor) : { capturedAt: { $type: "date" } }) },
      sort: { capturedAt: -1, _id: -1 } as const,
    },
    message: {
      filter: { companyId, projectId, threadId: { $in: threadIds }, deletedAt: null, ...afterCursor("createdAt", cursor) },
      sort: { createdAt: -1, _id: -1 } as const,
      // M06 Wave 1 integration: ProjectMessage also has the thread-page index {companyId, threadId, createdAt:-1, _id:-1}
      // (B6); the planner may pick either one. Pin the project-timeline index so the plan is deterministic.
      hint: "project_message_timeline",
    },
    stock: {
      filter: { companyId, projectId, type: { $in: [...TIMELINE_STOCK_TYPES] }, ...afterCursor("occurredAt", cursor) },
      sort: { occurredAt: -1, _id: -1 } as const,
    },
    audit: {
      filter: { companyId, entityType: "project", entityId: String(projectId), ...afterCursor("performedAt", cursor) },
      sort: { performedAt: -1, _id: -1 } as const,
    },
    // M07/B3: ProgressEntry {companyId, projectId, recordedAt:-1, _id:-1} (pinned: the workItem history
    // index and the companyId index could also be picked).
    progress: {
      filter: { companyId, projectId, ...afterCursor("recordedAt", cursor) },
      sort: { recordedAt: -1, _id: -1 } as const,
      hint: "companyId_1_projectId_1_recordedAt_-1__id_-1",
    },
    // M07/B4: Amendment {companyId, projectId, createdAt:-1, _id:-1} (pinned: the status index shares the prefix).
    amendment: {
      filter: { companyId, projectId, deletedAt: null, ...afterCursor("createdAt", cursor) },
      sort: { createdAt: -1, _id: -1 } as const,
      hint: "companyId_1_projectId_1_createdAt_-1__id_-1",
    },
    // M07/B7 (lead): Invoice {companyId, projectId, date:-1, _id:-1} (pinned: the kind/date and plain project indexes
    // share the prefix). M07-D18: the project-billing documents only (advance / progress / final / credit note);
    // standard invoices linked to a project were never timeline events (M06) and stay out.
    invoice: {
      filter: { companyId, projectId, invoiceKind: { $in: ["advance", "progress", "final", "credit_note"] }, ...afterCursor("date", cursor) },
      sort: { date: -1, _id: -1 } as const,
      hint: "invoice_project_timeline",
    },
  };
}

type MediaRow = {
  _id: ObjectIdT;
  kind: string;
  phase: string;
  category: string;
  title?: string | null;
  comment?: string | null;
  original?: { originalName?: string | null; mimeType?: string | null } | null;
  thumbnail?: { storageKey?: string | null } | null;
  display?: { storageKey?: string | null } | null;
  processingStatus: string;
  capturedAt: Date;
  uploadedBy: ObjectIdT;
  workItemId?: ObjectIdT | null;
};

async function mediaEntries(companyId: ObjectIdT, projectId: ObjectIdT, cursor: TimelineCursor | null, take: number): Promise<Entry[]> {
  const query = timelineQueries(companyId, projectId, cursor).media;
  const rows = await ProjectMedia.find(query.filter)
    .sort(query.sort)
    .limit(take)
    .select("_id kind phase category title comment original.originalName original.mimeType thumbnail.storageKey display.storageKey processingStatus capturedAt uploadedBy workItemId")
    .lean<MediaRow[]>();
  return rows.map((row) => {
    const hasThumbnail = Boolean(row.thumbnail?.storageKey);
    return {
      type: "media",
      id: String(row._id),
      at: iso(row.capturedAt),
      actor: { id: String(row.uploadedBy), name: null },
      actorUserId: String(row.uploadedBy),
      summary: truncate(row.title || row.comment || row.original?.originalName || ""),
      refs: {
        mediaId: String(row._id),
        kind: row.kind,
        phase: row.phase,
        category: row.category,
        processingStatus: row.processingStatus,
        mimeType: row.original?.mimeType ?? null,
        workItemId: row.workItemId ? String(row.workItemId) : null,
        hasThumbnail,
        hasDisplay: Boolean(row.display?.storageKey),
        thumbUrl: hasThumbnail ? fileUrl(projectId, row._id, "thumb") : null,
      },
    };
  });
}

type MessageRow = {
  _id: ObjectIdT;
  threadId: ObjectIdT;
  author?: { type?: string; userId?: ObjectIdT | null; displayName?: string | null } | null;
  kind: string;
  body?: string | null;
  attachments?: unknown[];
  mediaIds?: ObjectIdT[];
  createdAt: Date;
};

async function messageEntries(companyId: ObjectIdT, projectId: ObjectIdT, cursor: TimelineCursor | null, take: number, threads: Array<{ _id: ObjectIdT; title: string; visibility: string }>): Promise<Entry[]> {
  if (threads.length === 0) return [];
  const byId = new Map(threads.map((thread) => [String(thread._id), thread]));
  const query = timelineQueries(companyId, projectId, cursor, threads.map((thread) => thread._id)).message;
  const rows = await ProjectMessage.find(query.filter).sort(query.sort).hint(query.hint).limit(take).select("_id threadId author kind body attachments.mimeType mediaIds createdAt").lean<MessageRow[]>();
  return rows.map((row) => {
    const thread = byId.get(String(row.threadId));
    const isUser = row.author?.type === "user" && row.author.userId;
    return {
      type: "message",
      id: String(row._id),
      at: iso(row.createdAt),
      actor: { id: isUser ? String(row.author!.userId) : null, name: isUser ? null : (row.author?.displayName ?? null) },
      actorUserId: isUser ? String(row.author!.userId) : null,
      summary: truncate(row.body),
      refs: {
        messageId: String(row._id),
        threadId: String(row.threadId),
        threadTitle: thread?.title ?? null,
        threadVisibility: thread?.visibility ?? null,
        kind: row.kind,
        authorType: row.author?.type ?? null,
        attachmentCount: (row.attachments ?? []).length,
        mediaIds: (row.mediaIds ?? []).map(String),
      },
    };
  });
}

type StockRow = {
  _id: ObjectIdT;
  materialId: ObjectIdT;
  type: string;
  quantity: number;
  purchaseOrderId?: ObjectIdT | null;
  requirementId?: ObjectIdT | null;
  unitCostExclTax?: number | null;
  note?: string | null;
  performedBy: ObjectIdT;
  occurredAt: Date;
};

async function stockEntries(companyId: ObjectIdT, projectId: ObjectIdT, cursor: TimelineCursor | null, take: number): Promise<Entry[]> {
  const query = timelineQueries(companyId, projectId, cursor).stock;
  const rows = await StockMovement.find(query.filter)
    .sort(query.sort)
    .limit(take)
    .select("_id materialId type quantity purchaseOrderId requirementId unitCostExclTax note performedBy occurredAt")
    .lean<StockRow[]>();
  const materialIds = [...new Set(rows.map((row) => String(row.materialId)))].map((id) => new mongoose.Types.ObjectId(id));
  const materials = materialIds.length
    ? await Material.find({ _id: { $in: materialIds }, companyId }).select("_id name unit").lean<Array<{ _id: ObjectIdT; name: string; unit: string }>>()
    : [];
  const byId = new Map(materials.map((material) => [String(material._id), material]));
  return rows.map((row) => {
    const material = byId.get(String(row.materialId));
    return {
      type: "stock",
      id: String(row._id),
      at: iso(row.occurredAt),
      actor: { id: String(row.performedBy), name: null },
      actorUserId: String(row.performedBy),
      summary: createI18nKey(`projectMedia.timeline.stock.${row.type}`),
      refs: {
        movementType: row.type,
        materialId: String(row.materialId),
        materialName: material?.name ?? null,
        unit: material?.unit ?? null,
        quantity: row.quantity,
        purchaseOrderId: row.purchaseOrderId ? String(row.purchaseOrderId) : null,
        requirementId: row.requirementId ? String(row.requirementId) : null,
        note: row.note ?? null,
        unitCostExclTax: row.unitCostExclTax ?? null,
      },
    };
  });
}

type AuditRow = { _id: ObjectIdT; action: string; fieldName?: string | null; oldValue?: unknown; newValue?: unknown; performedBy: ObjectIdT; performedAt: Date };

/** True when an audit field carries money (budget, *ExclTax, cost, …). Pure. */
export function isMoneyAuditField(fieldName: string | null | undefined): boolean {
  if (!fieldName) return false;
  const segments = fieldName.split(".");
  return MONEY_FIELD_ROOTS.has(segments[0]) || segments.some((segment) => isMoneyKey(segment));
}

const primitive = (value: unknown) => (value === null || ["string", "number", "boolean"].includes(typeof value) ? value : value instanceof Date ? value.toISOString() : undefined);

async function auditEntries(companyId: ObjectIdT, projectId: ObjectIdT, cursor: TimelineCursor | null, take: number, canViewMoney: boolean): Promise<Entry[]> {
  const query = timelineQueries(companyId, projectId, cursor).audit;
  const rows = await AuditLog.find(query.filter).sort(query.sort).limit(take).select("_id action fieldName oldValue newValue performedBy performedAt").lean<AuditRow[]>();
  return rows.map((row) => {
    const showValues = Boolean(row.fieldName) && (canViewMoney || !isMoneyAuditField(row.fieldName));
    const from = showValues ? primitive(row.oldValue) : undefined;
    const to = showValues ? primitive(row.newValue) : undefined;
    return {
      type: "audit",
      id: String(row._id),
      at: iso(row.performedAt),
      actor: { id: String(row.performedBy), name: null },
      actorUserId: String(row.performedBy),
      summary: createI18nKey(`projectMedia.timeline.audit.${auditSummaryKey(row.action, row.fieldName)}`),
      refs: { action: row.action, field: row.fieldName ?? null, ...(from !== undefined ? { from } : {}), ...(to !== undefined ? { to } : {}) },
    };
  });
}

// M07/B3 ─────────────────────────────────────────────────────────────

type ProgressRow = {
  _id: ObjectIdT;
  workItemId: ObjectIdT;
  mode: string;
  inputValue: number;
  cumulativeQuantity: number;
  cumulativePercent: number;
  previousCumulativeQuantity: number;
  recordedAt: Date;
  recordedBy: ObjectIdT;
  note?: string | null;
  mediaIds?: ObjectIdT[];
  isCorrection?: boolean;
  overrun?: boolean;
};

async function progressEntries(companyId: ObjectIdT, projectId: ObjectIdT, cursor: TimelineCursor | null, take: number): Promise<Entry[]> {
  const query = timelineQueries(companyId, projectId, cursor).progress;
  const rows = await ProgressEntry.find(query.filter)
    .sort(query.sort)
    .hint(query.hint)
    .limit(take)
    .select("_id workItemId mode inputValue cumulativeQuantity cumulativePercent previousCumulativeQuantity recordedAt recordedBy note mediaIds isCorrection overrun")
    .lean<ProgressRow[]>();
  const itemIds = [...new Set(rows.map((row) => String(row.workItemId)))].map((id) => new mongoose.Types.ObjectId(id));
  const items = itemIds.length
    ? await WorkItem.find({ _id: { $in: itemIds }, companyId, projectId }).select("_id number description unit").lean<Array<{ _id: ObjectIdT; number?: string | null; description?: string; unit?: string | null }>>()
    : [];
  const byId = new Map(items.map((item) => [String(item._id), item]));
  return rows.map((row) => {
    const item = byId.get(String(row.workItemId));
    return {
      type: "progress",
      id: String(row._id),
      at: iso(row.recordedAt),
      actor: { id: String(row.recordedBy), name: null },
      actorUserId: String(row.recordedBy),
      summary: createI18nKey("progress.timeline.recorded"),
      refs: {
        workItemId: String(row.workItemId),
        number: item?.number ?? null,
        description: truncate(item?.description),
        unit: item?.unit ?? null,
        mode: row.mode,
        inputValue: row.inputValue,
        cumulativeQuantity: row.cumulativeQuantity,
        cumulativePercent: row.cumulativePercent,
        previousCumulativeQuantity: row.previousCumulativeQuantity,
        isCorrection: Boolean(row.isCorrection),
        overrun: Boolean(row.overrun),
        note: row.note ?? null,
        mediaIds: (row.mediaIds ?? []).map(String),
      },
    };
  });
}

// M07/B4 ─────────────────────────────────────────────────────────────

type AmendmentTimelineRow = {
  _id: ObjectIdT;
  number?: string | null;
  title: string;
  status: string;
  origin?: string | null;
  createdBy: ObjectIdT;
  reportedBy?: ObjectIdT | null;
  createdAt: Date;
  totals?: { netExclTax?: number | null } | null;
};

async function amendmentEntries(companyId: ObjectIdT, projectId: ObjectIdT, cursor: TimelineCursor | null, take: number, canViewMoney: boolean): Promise<Entry[]> {
  const query = timelineQueries(companyId, projectId, cursor).amendment;
  const rows = await Amendment.find(query.filter).sort(query.sort).hint(query.hint).limit(take).select("_id number title status origin createdBy reportedBy createdAt totals.netExclTax").lean<AmendmentTimelineRow[]>();
  return rows.map((row) => {
    const actorId = String(row.reportedBy ?? row.createdBy);
    return {
      type: "amendment",
      id: String(row._id),
      at: iso(row.createdAt),
      actor: { id: actorId, name: null },
      actorUserId: actorId,
      // The later steps (sent, answered, cancelled) have their own entry at their own date.
      summary: createI18nKey(`amendments.timeline.${row.reportedBy ? "reported" : "draft"}`),
      refs: {
        event: "created",
        amendmentId: String(row._id),
        number: row.number ?? null,
        title: truncate(row.title),
        status: row.status,
        origin: row.origin ?? null,
        ...(canViewMoney ? { netExclTax: row.totals?.netExclTax ?? 0 } : {}),
      },
    };
  });
}

type InvoiceTimelineRow = {
  _id: ObjectIdT;
  invoiceNumber: string;
  invoiceKind?: string | null;
  date: Date;
  userId: ObjectIdT;
  totalExcludingTax?: number | null;
  creditNoteOfInvoiceId?: ObjectIdT | null;
};

/** M07/B7: issued invoices (any kind) and credit notes of the project; money only reaches viewers with financials. */
async function invoiceEntries(companyId: ObjectIdT, projectId: ObjectIdT, cursor: TimelineCursor | null, take: number): Promise<Entry[]> {
  const query = timelineQueries(companyId, projectId, cursor).invoice;
  const rows = await Invoice.find(query.filter)
    .sort(query.sort)
    .hint(query.hint)
    .limit(take)
    .select("_id invoiceNumber invoiceKind date userId totalExcludingTax creditNoteOfInvoiceId")
    .lean<InvoiceTimelineRow[]>();
  return rows.map((row) => {
    const kind = row.invoiceKind || "standard";
    return {
      type: "invoice",
      id: String(row._id),
      at: iso(row.date),
      actor: { id: String(row.userId), name: null },
      actorUserId: String(row.userId),
      summary: createI18nKey(`billing.timeline.${kind}`),
      refs: {
        invoiceId: String(row._id),
        number: row.invoiceNumber,
        kind,
        totalExcludingTax: row.totalExcludingTax ?? 0,
        creditNoteOfInvoiceId: row.creditNoteOfInvoiceId ? String(row.creditNoteOfInvoiceId) : null,
      },
    };
  });
}

// ── page ─────────────────────────────────────────────────────────────────────

export async function getProjectTimeline(params: {
  companyId: string | ObjectIdT;
  projectId: string | ObjectIdT;
  viewer: TimelineViewer;
  cursor: TimelineCursor | null;
  limit: number;
}): Promise<{ items: TimelineItem[]; nextCursor: string | null }> {
  await ConnectDb();
  const companyId = new mongoose.Types.ObjectId(String(params.companyId));
  const projectId = new mongoose.Types.ObjectId(String(params.projectId));
  const take = params.limit + 1;
  const threads = await visibleThreads({ companyId, projectId, viewer: params.viewer });
  const source: EventSource = { companyId, projectId, take, after: (field) => (params.cursor ? afterCursor(field, params.cursor) : { [field]: { $type: "date" } }) };
  const viewer = params.viewer;
  const lists = await Promise.all<Entry[]>([
    mediaEntries(companyId, projectId, params.cursor, take),
    messageEntries(companyId, projectId, params.cursor, take, threads),
    params.viewer.canViewStock ? stockEntries(companyId, projectId, params.cursor, take) : Promise.resolve([]),
    params.viewer.canViewAudit ? auditEntries(companyId, projectId, params.cursor, take, params.viewer.canViewProjectFinancials) : Promise.resolve([]),
    params.viewer.canViewProgress ? progressEntries(companyId, projectId, params.cursor, take) : Promise.resolve([]),
    params.viewer.canViewAmendments ? amendmentEntries(companyId, projectId, params.cursor, take, params.viewer.canViewProjectFinancials) : Promise.resolve([]),
    params.viewer.canViewInvoices && params.viewer.canViewProjectFinancials ? invoiceEntries(companyId, projectId, params.cursor, take) : Promise.resolve([]),
    viewer.canViewAmendments ? amendmentEvents(source, viewer.canViewProjectFinancials) : [],
    viewer.tasks ? taskVisibilityFilter(companyId, viewer.tasks).then((visibility) => taskEvents(source, visibility)) : [],
    viewer.canViewDocuments ? documentEvents(source) : [],
    viewer.canViewPlanning ? assignmentEvents(source) : [],
    viewer.canViewCompletion ? completionEvents(source) : [],
    viewer.canViewInvoices && viewer.canViewProjectFinancials ? paymentEvents(source) : [],
  ]);
  const page = mergeTimeline<Entry>(lists, params.limit);

  const userIds = [...new Set(page.items.map((item) => item.actorUserId).filter((id): id is string => Boolean(id)))];
  const users = userIds.length
    ? await User.find({ _id: { $in: userIds.map((id) => new mongoose.Types.ObjectId(id)) }, companyId }).select("_id name").lean<Array<{ _id: ObjectIdT; name?: string }>>()
    : [];
  const names = new Map(users.map((user) => [String(user._id), user.name ?? null]));

  const items: TimelineItem[] = page.items.map(({ actorUserId, ...item }) => ({
    ...item,
    actor: actorUserId ? { id: actorUserId, name: names.get(actorUserId) ?? null } : item.actor,
  }));
  const last = page.items[page.items.length - 1];
  return {
    items: params.viewer.canViewMaterialCost ? items : stripMoney(items, M06_MONEY_PATHS.stockMovement.map((path) => `refs.${path}`)),
    nextCursor: page.hasMore && last ? encodeTimelineCursor({ at: last.at, id: last.id }) : null,
  };
}
