/**
 * M07/B3: progress per work item (append-only ProgressEntry + WorkItem caches). companyId first, always.
 *
 * - Every value goes through normaliseProgress (lib/construction/project-finance.ts): percent or quantity → cumulative
 *   quantity / percent, isCorrection, overrun (CompanySettings.billing.allowProgressOverrun), never below
 *   WorkItem.invoicedQuantity (BELOW_INVOICED 409). FinanceError → HTTP via lib/construction/finance-http.ts.
 * - The entry and the WorkItem caches (completedQuantity, completedPercent, lastProgressAt, status) are written in the
 *   SAME transaction, so the caches always equal the last entry; a concurrent write on the same item makes the
 *   transaction retry and re-read (previousCumulativeQuantity is never stale). Status: not_started → in_progress →
 *   done at 100 % (a correction moves it back); "removed" items refuse progress (409) and are never touched.
 * - "Last entry" = greatest (recordedAt, _id): a chosen date may not be before the item's lastProgressAt (400); an
 *   undated entry ("now") is never before it (a concurrent save that committed first moves it to that instant).
 *   recordedAt defaults to now; only progress:manage holders may backdate it, by at most 30 days (400 otherwise).
 * - The batch ("end of day") is all-or-nothing: one invalid entry aborts the transaction and nothing is saved.
 * - mediaIds must be live ProjectMedia of THIS project and company (400 otherwise).
 * - Notification "progress_recorded" to the project supervisor + progress:manage holders (not the actor), at most
 *   one per project per 30 minutes (lib/notifications/throttle.ts). AuditLog entityType "progress".
 * Money (summary) is computed by computeProjectFinancials and only returned with projectFinancials:view.
 */
import mongoose, { type ClientSession } from "mongoose";

import ConnectDb from "@/db/connectDb";
import Amendment from "@/db/models/Amendment";
import ProgressEntry from "@/db/models/ProgressEntry";
import ProjectMedia from "@/db/models/ProjectMedia";
import User from "@/db/models/User";
import WorkItem from "@/db/models/WorkItem";
import AuditLog from "@/db/models/AuditLog";
import { emitActivityChanged } from "@/lib/activity-events";
import { businessToday, dayDate, isDayString } from "@/lib/calendar/view";
import type { CompanyFeatureFlags } from "@/lib/company-features";
import { PROGRESS_BACKDATE_MAX_DAYS, type ProgressMode } from "@/lib/construction/constants";
import { invalidateConstructionDashboard } from "@/lib/construction/dashboard-cache";
import { financeErrorHttp } from "@/lib/construction/finance-http";
import { computeProjectFinancials, isFinanceError, normaliseProgress, originalQuantityOf, type FinanceWorkItem, type NormalisedProgress } from "@/lib/construction/project-finance";
import { getBillingSettings } from "@/lib/construction/settings";
import { createI18nKey, translate } from "@/lib/i18n/messages";
import { projectReadOnlyFailure } from "@/lib/projects/write-guard";
import { notifyUsers } from "@/lib/notifications/notify";
import { managerIdsFor } from "@/lib/notifications/recipients";
import { claimNotificationSlot } from "@/lib/notifications/throttle";
import { advanceProjectStep } from "@/db/repository/project-auto-step";
import type { ProjectAccessRow } from "@/lib/projects/access";
import { buildPagination, type PaginationMeta } from "@/utils/api/query";
import type { BatchProgressInput, ProgressHistoryQuery, RecordProgressInput } from "@/validators/progress.schema";
import { withDisplayNumbers } from "@/lib/work-items/display-numbers";

type ObjectIdT = mongoose.Types.ObjectId;
type IdLike = string | ObjectIdT;
export type ProgressFailure = { success: false; status: number; message: string; field?: string; details?: Record<string, unknown> };
export type ProgressResult<T> = { success: true; data: T } | ProgressFailure;

const DAY_MS = 24 * 60 * 60 * 1000;
/** Clock tolerance: a recordedAt this close to "now" is not a backdate (field staff phones). */
const CLOCK_TOLERANCE_MS = 5 * 60 * 1000;
export const PROGRESS_NOTIFY_WINDOW_MS = 30 * 60 * 1000;

const oid = (value: IdLike): ObjectIdT => (typeof value === "string" ? new mongoose.Types.ObjectId(value) : value);
const isId = (value: unknown): value is string => typeof value === "string" && /^[a-f\d]{24}$/i.test(value);
const iso = (value: Date | string | null | undefined) => (value ? new Date(value).toISOString() : null);
const fail = (status: number, key: string, field?: string, details?: Record<string, unknown>): ProgressFailure => ({
  success: false,
  status,
  message: createI18nKey(key),
  ...(field ? { field } : {}),
  ...(details ? { details } : {}),
});

/** Thrown inside a transaction to abort it with an HTTP failure. */
class ProgressAbort extends Error {
  constructor(readonly failure: ProgressFailure) {
    super(failure.message);
  }
}

export type ProgressActor = { userId: string; name: string; canManage: boolean };

type WorkItemRow = {
  _id: ObjectIdT;
  companyId: ObjectIdT;
  projectId: ObjectIdT;
  kind: string;
  number?: string | null;
  description: string;
  unit?: string | null;
  level?: number | null;
  parentId?: ObjectIdT | null;
  order: number;
  contractQuantity?: number | null;
  originalContractQuantity?: number | null;
  source?: string | null;
  unitPriceExcludingTax?: number | null;
  vatRate?: number | null;
  completedQuantity?: number | null;
  completedPercent?: number | null;
  invoicedQuantity?: number | null;
  lastProgressAt?: Date | null;
  status: string;
};

type EntryRow = {
  _id: ObjectIdT;
  projectId: ObjectIdT;
  workItemId: ObjectIdT;
  mode: ProgressMode;
  inputValue: number;
  cumulativeQuantity: number;
  cumulativePercent: number;
  previousCumulativeQuantity: number;
  recordedAt: Date;
  recordedBy: ObjectIdT;
  note?: string | null;
  mediaIds?: ObjectIdT[];
  isCorrection: boolean;
  overrun: boolean;
  createdAt?: Date;
};

export type ProgressEntryView = {
  _id: string;
  projectId: string;
  workItemId: string;
  mode: ProgressMode;
  inputValue: number;
  cumulativeQuantity: number;
  cumulativePercent: number;
  previousCumulativeQuantity: number;
  recordedAt: string;
  recordedBy: { _id: string; name: string } | null;
  note: string | null;
  mediaIds: string[];
  isCorrection: boolean;
  overrun: boolean;
  createdAt: string | null;
};

/** Work-item progress fields returned after a write (no money). */
export type WorkItemProgressView = {
  _id: string;
  number: string | null;
  description: string;
  unit: string | null;
  contractQuantity: number;
  completedQuantity: number;
  completedPercent: number;
  invoicedQuantity: number;
  lastProgressAt: string | null;
  status: string;
};

function entryView(row: EntryRow, names: Map<string, string>): ProgressEntryView {
  const by = String(row.recordedBy);
  return {
    _id: String(row._id),
    projectId: String(row.projectId),
    workItemId: String(row.workItemId),
    mode: row.mode,
    inputValue: row.inputValue,
    cumulativeQuantity: row.cumulativeQuantity,
    cumulativePercent: row.cumulativePercent,
    previousCumulativeQuantity: row.previousCumulativeQuantity,
    recordedAt: new Date(row.recordedAt).toISOString(),
    recordedBy: names.has(by) ? { _id: by, name: names.get(by) as string } : null,
    note: row.note ?? null,
    mediaIds: (row.mediaIds ?? []).map(String),
    isCorrection: Boolean(row.isCorrection),
    overrun: Boolean(row.overrun),
    createdAt: iso(row.createdAt),
  };
}

function workItemProgressView(row: WorkItemRow): WorkItemProgressView {
  return {
    _id: String(row._id),
    number: row.number ?? null,
    description: row.description,
    unit: row.unit ?? null,
    contractQuantity: row.contractQuantity ?? 0,
    completedQuantity: row.completedQuantity ?? 0,
    completedPercent: row.completedPercent ?? 0,
    invoicedQuantity: row.invoicedQuantity ?? 0,
    lastProgressAt: iso(row.lastProgressAt),
    status: row.status,
  };
}

async function userNames(companyId: ObjectIdT, ids: string[]): Promise<Map<string, string>> {
  const valid = [...new Set(ids)].filter(isId);
  if (valid.length === 0) return new Map();
  const rows = await User.find({ _id: { $in: valid.map(oid) }, companyId }).select("_id name").lean<Array<{ _id: ObjectIdT; name?: string }>>();
  return new Map(rows.map((row) => [String(row._id), row.name ?? ""]));
}

/** Status after progress (M07-D2): never called for removed items. */
export function progressStatus(normalised: Pick<NormalisedProgress, "cumulativeQuantity" | "cumulativePercent">): "not_started" | "in_progress" | "done" {
  if (normalised.cumulativePercent >= 100) return "done";
  return normalised.cumulativeQuantity > 0 ? "in_progress" : "not_started";
}

/**
 * recordedAt of a new entry. Missing → now. A day "YYYY-MM-DD" is 00:00 UTC of that Luxembourg day (lib/calendar).
 * Future → 400; earlier than now − 5 min → only for progress:manage, at most 30 days back (400 otherwise).
 */
export function resolveRecordedAt(raw: string | null | undefined, canManage: boolean, now: Date): { ok: true; at: Date; explicit: boolean } | { ok: false; failure: ProgressFailure } {
  if (!raw) return { ok: true, at: now, explicit: false };
  const at = isDayString(raw) ? dayDate(raw) : new Date(raw);
  if (Number.isNaN(at.getTime())) return { ok: false, failure: fail(400, "progress.validation.invalidDate", "recordedAt") };
  const today = businessToday(now);
  const isToday = isDayString(raw) && raw === today;
  if (!isToday && at.getTime() > now.getTime() + CLOCK_TOLERANCE_MS) return { ok: false, failure: fail(400, "progress.validation.futureDate", "recordedAt") };
  // A day string for today means "today": record it now (00:00 UTC would be a backdate of a few hours).
  if (isToday) return { ok: true, at: now, explicit: false };
  if (at.getTime() >= now.getTime() - CLOCK_TOLERANCE_MS) return { ok: true, at, explicit: true };
  if (!canManage || now.getTime() - at.getTime() > PROGRESS_BACKDATE_MAX_DAYS * DAY_MS) {
    return { ok: false, failure: fail(400, "progress.backdateNotAllowed", "recordedAt") };
  }
  return { ok: true, at, explicit: true };
}

/** mediaIds must be live media of this project and company. */
async function assertProjectMedia(companyId: ObjectIdT, projectId: ObjectIdT, ids: readonly string[] | undefined, field: string): Promise<ProgressFailure | null> {
  const unique = [...new Set((ids ?? []).map((id) => id.toLowerCase()))];
  if (unique.length === 0) return null;
  const count = await ProjectMedia.countDocuments({ _id: { $in: unique.map(oid) }, companyId, projectId, deletedAt: null });
  return count === unique.length ? null : fail(400, "progress.validation.invalidMedia", field);
}

/** `correction`: the caller knows this entry corrects an earlier one (a site journal validated again, §3.2). */
type PlannedEntry = { workItemId: string; mode: ProgressMode; value: number; field: string; correction?: boolean };

/**
 * One transaction: loads the items (in the session), normalises every value, inserts the entries, updates the caches.
 * Any failure aborts the whole transaction (ProgressAbort).
 */
async function writeEntries(params: {
  companyId: ObjectIdT;
  projectId: ObjectIdT;
  actor: ProgressActor;
  planned: PlannedEntry[];
  recordedAt: Date;
  /**
   * false = "now": an entry committed meanwhile with a later timestamp (concurrent save, retried transaction) moves
   * this one to that instant, so it stays the last entry; true = a chosen date (never moved; before the last → 400).
   */
  explicitDate: boolean;
  note: string | null;
  mediaIds: ObjectIdT[];
  allowOverrun: boolean;
  /** Single-item route: an unknown item is a 404 (path param); in a batch it is a 400 on the entry. */
  unknownStatus: 400 | 404;
}): Promise<{ entries: EntryRow[]; items: WorkItemRow[] }> {
  await ConnectDb();
  const session = await mongoose.startSession();
  try {
    let result: { entries: EntryRow[]; items: WorkItemRow[] } = { entries: [], items: [] };
    await session.withTransaction(async () => {
      result = await writeEntriesInSession(session, params);
    });
    return result;
  } finally {
    await session.endSession();
  }
}

async function writeEntriesInSession(
  session: ClientSession,
  params: Parameters<typeof writeEntries>[0]
): Promise<{ entries: EntryRow[]; items: WorkItemRow[] }> {
  const ids = params.planned.map((entry) => oid(entry.workItemId));
  const rows = await WorkItem.find({ _id: { $in: ids }, companyId: params.companyId, projectId: params.projectId, deletedAt: null })
    .session(session)
    .lean<WorkItemRow[]>();
  const byId = new Map(rows.map((row) => [String(row._id), row]));

  const entryDocs: Array<Record<string, unknown>> = [];
  const updates: Array<{ row: WorkItemRow; normalised: NormalisedProgress; recordedAt: Date }> = [];
  for (const planned of params.planned) {
    const row = byId.get(planned.workItemId.toLowerCase());
    const itemField = params.unknownStatus === 404 ? undefined : planned.field.replace(/\.value$/, ".workItemId");
    if (!row || (row.kind && row.kind !== "item")) throw new ProgressAbort(fail(params.unknownStatus, "progress.workItemNotFound", itemField));
    if (row.status === "removed") throw new ProgressAbort(fail(409, "progress.workItemRemoved", itemField));
    let recordedAt = params.recordedAt;
    if (row.lastProgressAt && recordedAt.getTime() < new Date(row.lastProgressAt).getTime()) {
      if (params.explicitDate) throw new ProgressAbort(fail(400, "progress.validation.beforeLastEntry", "recordedAt"));
      recordedAt = new Date(row.lastProgressAt);
    }
    let normalised: NormalisedProgress;
    try {
      normalised = normaliseProgress({
        mode: planned.mode,
        inputValue: planned.value,
        contractQuantity: row.contractQuantity ?? 0,
        previousCumulative: row.completedQuantity ?? 0,
        invoicedQuantity: row.invoicedQuantity ?? 0,
        allowOverrun: params.allowOverrun,
      });
    } catch (error) {
      if (!isFinanceError(error)) throw error;
      const mapped = financeErrorHttp(error.code, "progress");
      throw new ProgressAbort(fail(mapped.status, mapped.messageKey, planned.field, { code: error.code, ...error.details }));
    }
    entryDocs.push({
      _id: new mongoose.Types.ObjectId(),
      companyId: params.companyId,
      projectId: params.projectId,
      workItemId: row._id,
      mode: planned.mode,
      inputValue: planned.value,
      cumulativeQuantity: normalised.cumulativeQuantity,
      cumulativePercent: normalised.cumulativePercent,
      previousCumulativeQuantity: Math.max(0, row.completedQuantity ?? 0),
      recordedAt,
      recordedBy: oid(params.actor.userId),
      note: params.note,
      mediaIds: params.mediaIds,
      isCorrection: normalised.isCorrection || planned.correction === true,
      overrun: normalised.overrun,
    });
    updates.push({ row, normalised, recordedAt });
  }

  const created = (await ProgressEntry.insertMany(entryDocs, { session })) as unknown as Array<{ toObject: () => EntryRow }>;
  await WorkItem.bulkWrite(
    updates.map(({ row, normalised, recordedAt }) => ({
      updateOne: {
        // status ≠ removed again inside the transaction (a concurrent amendment may have removed it).
        filter: { _id: row._id, companyId: params.companyId, projectId: params.projectId, status: { $ne: "removed" } },
        update: {
          $set: {
            completedQuantity: normalised.cumulativeQuantity,
            completedPercent: normalised.cumulativePercent,
            lastProgressAt: recordedAt,
            status: progressStatus(normalised),
            updatedBy: oid(params.actor.userId),
          },
        },
      },
    })),
    { session }
  );
  const items = updates.map(({ row, normalised, recordedAt }) => ({
    ...row,
    completedQuantity: normalised.cumulativeQuantity,
    completedPercent: normalised.cumulativePercent,
    lastProgressAt: recordedAt,
    status: progressStatus(normalised),
  }));
  return { entries: created.map((doc) => doc.toObject()), items };
}

async function afterWrite(params: {
  companyId: ObjectIdT;
  project: ProjectAccessRow;
  actor: ProgressActor;
  entries: EntryRow[];
  featureFlags?: CompanyFeatureFlags;
  ipAddress?: string | null;
  now: Date;
}): Promise<void> {
  await invalidateConstructionDashboard(params.companyId); // M08/B3: dashboard version bump (never throws).
  // Client report B8: the first progress entered starts the job (never throws, only moves forward).
  if (params.entries.some((entry) => Number(entry.cumulativeQuantity) > 0)) {
    await advanceProjectStep({ companyId: params.companyId, projectId: params.project._id, target: "in_progress", userId: params.actor.userId });
  }
  // One insert for the whole batch (a 300-entry "end of day" save stays fast). Never blocks the answer.
  await AuditLog.insertMany(
    params.entries.map((entry) => ({
      entityType: "progress",
      entityId: String(entry._id),
      companyId: params.companyId,
      action: "created",
      fieldName: "cumulativeQuantity",
      oldValue: entry.previousCumulativeQuantity,
      newValue: { workItemId: String(entry.workItemId), projectId: String(entry.projectId), mode: entry.mode, inputValue: entry.inputValue, cumulativeQuantity: entry.cumulativeQuantity, cumulativePercent: entry.cumulativePercent, isCorrection: entry.isCorrection, overrun: entry.overrun },
      performedBy: oid(params.actor.userId),
      ipAddress: params.ipAddress ?? null,
      source: "api",
      performedAt: params.now,
    }))
  ).catch((error) => console.error("[progress] audit failed", error));
  emitActivityChanged({ userId: params.actor.userId, type: "updated" });
  await notifyProgress(params).catch((error) => console.error("[progress] notification failed", error));
}

/** progress_recorded: at most one per project per 30 minutes (atomic claim), to the supervisor + progress managers. */
export async function notifyProgress(params: { companyId: ObjectIdT; project: ProjectAccessRow; actor: ProgressActor; featureFlags?: CompanyFeatureFlags; now: Date }): Promise<boolean> {
  const claimed = await claimNotificationSlot({ companyId: params.companyId, key: `progress_recorded:${String(params.project._id)}`, windowMs: PROGRESS_NOTIFY_WINDOW_MS, now: params.now });
  if (!claimed) return false;
  const managers = await managerIdsFor(params.companyId, "progress", params.featureFlags);
  const projectLabel = `${params.project.number ?? ""} · ${params.project.name ?? ""}`.trim();
  await notifyUsers({
    companyId: params.companyId,
    userIds: [params.project.supervisorId ? String(params.project.supervisorId) : null, ...managers],
    excludeUserId: params.actor.userId,
    type: "progress_recorded",
    entityType: "progress",
    entityId: params.project._id,
    entityName: projectLabel,
    metadata: { projectId: String(params.project._id) },
    link: `/projects/${String(params.project._id)}?tab=progress`,
    title: (locale) => translate(locale, "progress.notification.recordedTitle", { number: params.project.number ?? "" }),
    message: (locale) => translate(locale, "progress.notification.recordedMessage", { name: params.actor.name || "", project: projectLabel }),
    push: true,
  });
  return true;
}

function abortToFailure(error: unknown): ProgressFailure {
  if (error instanceof ProgressAbort) return error.failure;
  throw error;
}

export async function recordProgress(params: {
  companyId: IdLike;
  project: ProjectAccessRow;
  workItemId: string;
  actor: ProgressActor;
  input: RecordProgressInput;
  featureFlags?: CompanyFeatureFlags;
  ipAddress?: string | null;
  now?: Date;
}): Promise<ProgressResult<{ entry: ProgressEntryView; workItem: WorkItemProgressView }>> {
  // Client report 18 Dec 2026 I4: nothing more is recorded on a cancelled or closed chantier (shared guard).
  const readOnly = projectReadOnlyFailure(params.project);
  if (readOnly) return readOnly;
  await ConnectDb();
  const companyId = oid(params.companyId);
  if (!isId(params.workItemId)) return fail(404, "progress.workItemNotFound");
  const now = params.now ?? new Date();
  const at = resolveRecordedAt(params.input.recordedAt, params.actor.canManage, now);
  if (!at.ok) return at.failure;
  const mediaFailure = await assertProjectMedia(companyId, params.project._id, params.input.mediaIds, "mediaIds");
  if (mediaFailure) return mediaFailure;
  const settings = await getBillingSettings(companyId);

  let written: { entries: EntryRow[]; items: WorkItemRow[] };
  try {
    written = await writeEntries({
      companyId,
      projectId: params.project._id,
      actor: params.actor,
      planned: [{ workItemId: params.workItemId, mode: params.input.mode, value: params.input.value, field: "value" }],
      recordedAt: at.at,
      explicitDate: at.explicit,
      note: params.input.note ?? null,
      mediaIds: [...new Set((params.input.mediaIds ?? []).map((id) => id.toLowerCase()))].map(oid),
      allowOverrun: settings.allowProgressOverrun,
      unknownStatus: 404,
    });
  } catch (error) {
    return abortToFailure(error);
  }
  await afterWrite({ companyId, project: params.project, actor: params.actor, entries: written.entries, featureFlags: params.featureFlags, ipAddress: params.ipAddress, now });
  const names = await userNames(companyId, [params.actor.userId]);
  return { success: true, data: { entry: entryView(written.entries[0], names), workItem: workItemProgressView(written.items[0]) } };
}

export async function recordProgressBatch(params: {
  companyId: IdLike;
  project: ProjectAccessRow;
  actor: ProgressActor;
  /** Internal callers may flag an entry as a correction (never read from the request body: the schema strips it). */
  input: Omit<BatchProgressInput, "entries"> & { entries: Array<BatchProgressInput["entries"][number] & { correction?: boolean }> };
  featureFlags?: CompanyFeatureFlags;
  ipAddress?: string | null;
  now?: Date;
}): Promise<ProgressResult<{ entries: ProgressEntryView[]; workItems: WorkItemProgressView[] }>> {
  const readOnly = projectReadOnlyFailure(params.project); // client report 18 Dec 2026 I4
  if (readOnly) return readOnly;
  await ConnectDb();
  const companyId = oid(params.companyId);
  const now = params.now ?? new Date();
  const at = resolveRecordedAt(params.input.recordedAt, params.actor.canManage, now);
  if (!at.ok) return at.failure;
  const settings = await getBillingSettings(companyId);

  let written: { entries: EntryRow[]; items: WorkItemRow[] };
  try {
    written = await writeEntries({
      companyId,
      projectId: params.project._id,
      actor: params.actor,
      planned: params.input.entries.map((entry, index) => ({ workItemId: entry.workItemId, mode: entry.mode, value: entry.value, field: `entries.${index}.value`, correction: entry.correction === true })),
      recordedAt: at.at,
      explicitDate: at.explicit,
      note: params.input.note ?? null,
      mediaIds: [],
      allowOverrun: settings.allowProgressOverrun,
      unknownStatus: 400,
    });
  } catch (error) {
    return abortToFailure(error);
  }
  await afterWrite({ companyId, project: params.project, actor: params.actor, entries: written.entries, featureFlags: params.featureFlags, ipAddress: params.ipAddress, now });
  const names = await userNames(companyId, [params.actor.userId]);
  return { success: true, data: { entries: written.entries.map((entry) => entryView(entry, names)), workItems: written.items.map(workItemProgressView) } };
}

/** History of one work item of the project, newest first ((recordedAt, _id) desc, index-served). */
export function progressHistoryQuery(companyId: ObjectIdT, workItemId: ObjectIdT) {
  return { filter: { companyId, workItemId }, sort: { recordedAt: -1, _id: -1 } as const };
}

export async function listProgressHistory(params: {
  companyId: IdLike;
  projectId: ObjectIdT;
  workItemId: string;
  query: ProgressHistoryQuery;
}): Promise<ProgressResult<{ items: ProgressEntryView[]; pagination: PaginationMeta; workItem: WorkItemProgressView }>> {
  await ConnectDb();
  const companyId = oid(params.companyId);
  if (!isId(params.workItemId)) return fail(404, "progress.workItemNotFound");
  const item = await WorkItem.findOne({ _id: oid(params.workItemId), companyId, projectId: params.projectId, deletedAt: null }).lean<WorkItemRow | null>();
  // M07/T3: sections / notes carry no progress — 404 like POST (writeEntriesInSession), not an empty history.
  if (!item || (item.kind && item.kind !== "item")) return fail(404, "progress.workItemNotFound");
  const query = progressHistoryQuery(companyId, item._id);
  const skip = (params.query.page - 1) * params.query.limit;
  const [rows, total] = await Promise.all([
    ProgressEntry.find(query.filter).sort(query.sort).skip(skip).limit(params.query.limit).lean<EntryRow[]>(),
    ProgressEntry.countDocuments(query.filter),
  ]);
  const names = await userNames(companyId, rows.map((row) => String(row.recordedBy)));
  return {
    success: true,
    data: { items: rows.map((row) => entryView(row, names)), pagination: buildPagination(params.query.page, params.query.limit, total), workItem: workItemProgressView(item) },
  };
}

// ── summary ──────────────────────────────────────────────────────────────────

export type ProgressSummaryItem = {
  _id: string;
  kind: string;
  number: string | null;
  description: string;
  unit: string | null;
  level: number;
  parentId: string | null;
  order: number;
  source: string;
  status: string;
  contractQuantity: number;
  /** Quantity of the signed quote (0 for an item born from an amendment). */
  originalQuantity: number;
  completedQuantity: number;
  completedPercent: number;
  invoicedQuantity: number;
  lastProgressAt: string | null;
  /** Money (cents), only with projectFinancials:view. */
  contractValue?: number;
  completedValue?: number;
  invoicedValue?: number;
  notInvoicedValue?: number;
};

export type ProgressSummary = {
  items: ProgressSummaryItem[];
  totals: { percentComplete: number; itemCount: number; W?: number; CT?: number };
};

/** Work items of a project in order (index { companyId, projectId, order }). */
export function projectWorkItemsQuery(companyId: ObjectIdT, projectId: ObjectIdT) {
  return { filter: { companyId, projectId, deletedAt: null }, sort: { order: 1 } as const };
}

export function toFinanceWorkItem(row: WorkItemRow): FinanceWorkItem {
  return {
    id: String(row._id),
    kind: row.kind,
    status: row.status,
    source: row.source ?? "quote",
    number: row.number ?? null,
    description: row.description,
    unit: row.unit ?? null,
    contractQuantity: row.contractQuantity ?? 0,
    originalContractQuantity: row.originalContractQuantity ?? null,
    unitPriceExclTax: row.unitPriceExcludingTax ?? 0,
    vatRate: row.vatRate ?? 0,
    completedQuantity: row.completedQuantity ?? 0,
    invoicedQuantity: row.invoicedQuantity ?? 0,
  };
}

export async function getProgressSummary(params: { companyId: IdLike; projectId: ObjectIdT; canViewFinancials: boolean }): Promise<ProgressSummary> {
  await ConnectDb();
  const companyId = oid(params.companyId);
  const query = projectWorkItemsQuery(companyId, params.projectId);
  const [stored, amendments] = await Promise.all([
    WorkItem.find(query.filter).sort(query.sort).limit(5000).lean<WorkItemRow[]>(),
    Amendment.find({ companyId, projectId: params.projectId, status: "accepted", deletedAt: null }).select("_id status totals.netExclTax").lean<Array<{ _id: ObjectIdT; status: string; totals?: { netExclTax?: number } }>>(),
  ]);
  // Client report 16 Dec 2026: original works of an older project without numbers show their display numbers.
  const rows = withDisplayNumbers(stored);
  const financials = computeProjectFinancials({
    workItems: rows.map(toFinanceWorkItem),
    amendments: amendments.map((row) => ({ id: String(row._id), status: row.status, netExclTax: row.totals?.netExclTax ?? 0 })),
    invoices: [],
    creditNotes: [],
    payments: [],
  });
  const perItem = new Map(financials.perWorkItem.map((entry) => [entry.workItemId, entry]));
  const items: ProgressSummaryItem[] = rows.map((row) => {
    const item: ProgressSummaryItem = {
      _id: String(row._id),
      kind: row.kind ?? "item",
      number: row.number ?? null,
      description: row.description,
      unit: row.unit ?? null,
      level: row.level ?? 0,
      parentId: row.parentId ? String(row.parentId) : null,
      order: row.order,
      source: row.source ?? "quote",
      status: row.status,
      contractQuantity: row.contractQuantity ?? 0,
      originalQuantity: originalQuantityOf(toFinanceWorkItem(row)),
      completedQuantity: row.completedQuantity ?? 0,
      completedPercent: row.completedPercent ?? 0,
      invoicedQuantity: row.invoicedQuantity ?? 0,
      lastProgressAt: iso(row.lastProgressAt),
    };
    const money = perItem.get(String(row._id));
    if (params.canViewFinancials && money) {
      item.contractValue = money.contractValue;
      item.completedValue = money.completedValue;
      item.invoicedValue = money.invoicedValue;
      item.notInvoicedValue = money.notInvoicedValue;
    }
    return item;
  });
  const totals: ProgressSummary["totals"] = { percentComplete: financials.percentComplete, itemCount: rows.filter((row) => (row.kind ?? "item") === "item").length };
  if (params.canViewFinancials) {
    totals.W = financials.W;
    totals.CT = financials.CT;
  }
  return { items, totals };
}
