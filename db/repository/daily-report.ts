/**
 * Site journal (« Journal de chantier »): daily site reports of a project. companyId first, always.
 *
 * - One report per project and day (unique index). PUT of a day = upsert: the first save creates the draft (author =
 *   the caller), later saves update it. The write is one findOneAndUpdate on { …, status: "draft" } with upsert, so a
 *   VALIDATED report is never changed: the upsert then hits the unique index (E11000) and the caller gets 409 locked.
 * - Days: today or earlier (Luxembourg); a future day → 400 field "date".
 * - References: staff users of the company (their names are snapshotted), work items of THIS project (not deleted),
 *   live ProjectMedia of THIS project (photos from the M06 uploader / storage). Anything else → 400 on the field.
 * - Validate: draft → validated (who / when), locked. Unlock: validated → draft, progress:manage only (403 otherwise).
 * - Delete: drafts only (validated → 409), by their author or a progress:manage holder (403 otherwise). Hard delete.
 * - AuditLog entityType "dailyReport": created / updated / validated / status_changed (unlock) / deleted / exported.
 * Route permissions (progress module, construction feature) and the project gate (field staff on their projects
 * only) are applied by the routes (app/api/projects/[id]/daily-reports/**).
 */
import mongoose from "mongoose";

import ConnectDb from "@/db/connectDb";
import Project from "@/db/models/Project";
import ProjectDailyReport from "@/db/models/ProjectDailyReport";
import ProjectMedia from "@/db/models/ProjectMedia";
import User from "@/db/models/User";
import WorkItem from "@/db/models/WorkItem";
import { recordAuditLog, type AuditAction } from "@/db/repository/audit";
import {
  serializeMedia,
  type ProjectMediaRow,
  type ProjectMediaView,
} from "@/db/repository/project-media";
import { emitActivityChanged } from "@/lib/activity-events";
import { recoverStuckMedia } from "@/lib/media/recover";
import {
  addDays,
  businessToday,
  dayDate,
  zonedDay,
  zonedWallTimeToUtc,
} from "@/lib/calendar/view";
import {
  DAILY_REPORT_PDF_ORIGINAL_MAX_BYTES,
  type DailyReportStatus,
  type DailyReportWeather,
} from "@/lib/daily-reports/constants";
import {
  canDeleteReport,
  canEditReport,
  canUnlockReport,
  checkRange,
  cleanText,
  hasProblems,
  isFutureDay,
  staffCount,
} from "@/lib/daily-reports/helpers";
import { createI18nKey } from "@/lib/i18n/messages";
import type { UpsertDailyReportInput } from "@/validators/daily-report.schema";
import { recordProgressBatch } from "@/db/repository/progress";
import { planReportProgress } from "@/lib/daily-reports/progress-sync";
import type { ProjectAccessRow } from "@/lib/projects/access";
import type { CompanyFeatureFlags } from "@/lib/company-feature-keys";

type ObjectIdT = mongoose.Types.ObjectId;
type IdLike = string | ObjectIdT;
export type DailyReportFailure = {
  success: false;
  status: number;
  message: string;
  field?: string;
};
export type DailyReportResult<T> =
  { success: true; data: T } | DailyReportFailure;

export type DailyReportActor = {
  userId: string;
  canManage: boolean;
  ipAddress?: string | null;
};

const oid = (value: IdLike): ObjectIdT =>
  typeof value === "string" ? new mongoose.Types.ObjectId(value) : value;
const isId = (value: unknown): value is string =>
  typeof value === "string" && /^[a-f\d]{24}$/i.test(value);
const iso = (value: Date | null | undefined) =>
  value ? new Date(value).toISOString() : null;
const dayOf = (value: Date) => new Date(value).toISOString().slice(0, 10);
const uniqueIds = (ids: readonly string[]) => [
  ...new Set(ids.map((id) => id.toLowerCase())),
];
const fail = (
  status: number,
  key: string,
  field?: string,
): DailyReportFailure => ({
  success: false,
  status,
  message: createI18nKey(key),
  ...(field ? { field } : {}),
});

export type DailyReportRow = {
  _id: ObjectIdT;
  companyId: ObjectIdT;
  projectId: ObjectIdT;
  date: Date;
  weather?: {
    condition?: DailyReportWeather | null;
    temperatureMin?: number | null;
    temperatureMax?: number | null;
  } | null;
  weatherStoppage?: { stopped?: boolean | null; hours?: number | null } | null;
  staff?: Array<{ userId: ObjectIdT; name?: string | null }>;
  subcontractors?: Array<{ name: string; headcount: number }>;
  workDone?: string | null;
  workItemIds?: ObjectIdT[];
  progressLines?: Array<{ workItemId: ObjectIdT; quantity?: number | null; completed?: boolean }>;
  appliedProgress?: Array<{ workItemId: ObjectIdT; quantity?: number; completed?: boolean; previousPercent?: number | null }>;
  problems?: string | null;
  deliveries?: string | null;
  visitors?: string | null;
  mediaIds?: ObjectIdT[];
  /** Client report 18 Dec 2026 I13: same-day photos the author removed from this report. */
  excludedMediaIds?: ObjectIdT[];
  status: DailyReportStatus;
  authorId: ObjectIdT;
  updatedBy?: ObjectIdT | null;
  validatedAt?: Date | null;
  validatedBy?: ObjectIdT | null;
  unlockedAt?: Date | null;
  unlockedBy?: ObjectIdT | null;
  createdAt?: Date;
  updatedAt?: Date;
};

type Person = { _id: string; name: string } | null;

export type DailyReportView = {
  _id: string;
  projectId: string;
  /** "YYYY-MM-DD". */
  date: string;
  weather: {
    condition: DailyReportWeather | null;
    temperatureMin: number | null;
    temperatureMax: number | null;
  };
  weatherStoppage: { stopped: boolean; hours: number | null };
  staff: Array<{ userId: string; name: string }>;
  subcontractors: Array<{ name: string; headcount: number }>;
  staffCount: { company: number; subcontractors: number; total: number };
  workDone: string | null;
  workItems: Array<{ _id: string; number: string | null; description: string; unit: string | null }>;
  /** Client spec 21 Dec 2026 §3.2: today's quantity / « terminé » per work item (applied to progress at validation). */
  progressLines: Array<{ workItemId: string; quantity: number | null; completed: boolean }>;
  problems: string | null;
  deliveries: string | null;
  visitors: string | null;
  hasProblems: boolean;
  mediaIds: string[];
  /** Client report 18 Dec 2026 I13: photos of that day removed from the report in the form (never merged back). */
  excludedMediaIds: string[];
  /** Client report 17 Dec 2026 I13/R27: photos of the report = linked media + the project's photos of that day. */
  photoCount: number;
  status: DailyReportStatus;
  author: Person;
  updatedBy: Person;
  validatedAt: string | null;
  validatedBy: Person;
  unlockedAt: string | null;
  unlockedBy: Person;
  createdAt: string | null;
  updatedAt: string | null;
  /** What the caller may do now. */
  can: { edit: boolean; validate: boolean; unlock: boolean; delete: boolean };
};

export type DailyReportDetail = DailyReportView & {
  photos: ProjectMediaView[];
};

// ── serialization ────────────────────────────────────────────────────────────

async function enrich(
  companyId: ObjectIdT,
  rows: DailyReportRow[],
  actor: DailyReportActor,
): Promise<DailyReportView[]> {
  if (rows.length === 0) return [];
  const userIds = uniqueIds(
    rows
      .flatMap((row) => [
        row.authorId,
        row.updatedBy,
        row.validatedBy,
        row.unlockedBy,
      ])
      .filter(Boolean)
      .map(String),
  ).filter(isId);
  const workItemIds = uniqueIds(
    rows.flatMap((row) => row.workItemIds ?? []).map(String),
  );
  const [users, workItems, dayPhotos] = await Promise.all([
    userIds.length
      ? User.find({ _id: { $in: userIds.map(oid) }, companyId })
          .select("_id name")
          .lean<Array<{ _id: ObjectIdT; name?: string }>>()
      : Promise.resolve([]),
    workItemIds.length
      ? WorkItem.find({ _id: { $in: workItemIds.map(oid) }, companyId })
          .select("_id number description unit")
          .lean<
            Array<{
              _id: ObjectIdT;
              number?: string | null;
              description?: string;
              unit?: string | null;
            }>
          >()
      : Promise.resolve([]),
    sameDayPhotosOfRows(companyId, rows, "_id capturedAt createdAt"),
  ]);
  const names = new Map(
    users.map((user) => [String(user._id), user.name ?? ""]),
  );
  const items = new Map(workItems.map((item) => [String(item._id), item]));
  const photoCountOf = (row: DailyReportRow) => {
    const excluded = excludedSet(row);
    return new Set([
      ...(row.mediaIds ?? []).map(String),
      ...(dayPhotos.get(photoGroupKey(row.projectId, dayOf(row.date))) ?? [])
        .map((item) => String(item._id))
        .filter((id) => !excluded.has(id)),
    ]).size;
  };
  const person = (id: ObjectIdT | null | undefined): Person =>
    id ? { _id: String(id), name: names.get(String(id)) ?? "" } : null;
  return rows.map((row) => {
    const rules = { status: row.status, authorId: String(row.authorId) };
    return {
      _id: String(row._id),
      projectId: String(row.projectId),
      date: dayOf(row.date),
      weather: {
        condition: row.weather?.condition ?? null,
        temperatureMin: row.weather?.temperatureMin ?? null,
        temperatureMax: row.weather?.temperatureMax ?? null,
      },
      weatherStoppage: {
        stopped: row.weatherStoppage?.stopped === true,
        hours: row.weatherStoppage?.stopped
          ? (row.weatherStoppage?.hours ?? null)
          : null,
      },
      staff: (row.staff ?? []).map((member) => ({
        userId: String(member.userId),
        name: member.name ?? "",
      })),
      subcontractors: (row.subcontractors ?? []).map((sub) => ({
        name: sub.name,
        headcount: sub.headcount,
      })),
      staffCount: staffCount(row),
      workDone: row.workDone ?? null,
      workItems: (row.workItemIds ?? [])
        .map((id) => items.get(String(id)))
        .filter((item): item is NonNullable<typeof item> => Boolean(item))
        .map((item) => ({
          _id: String(item._id),
          number: item.number ?? null,
          description: item.description ?? "",
          unit: item.unit ?? null,
        })),
      progressLines: (row.progressLines ?? []).map((line) => ({
        workItemId: String(line.workItemId),
        quantity: typeof line.quantity === "number" ? line.quantity : null,
        completed: Boolean(line.completed),
      })),
      problems: row.problems ?? null,
      deliveries: row.deliveries ?? null,
      visitors: row.visitors ?? null,
      hasProblems: hasProblems(row),
      mediaIds: (row.mediaIds ?? []).map(String),
      excludedMediaIds: (row.excludedMediaIds ?? []).map(String),
      photoCount: photoCountOf(row),
      status: row.status,
      author: person(row.authorId),
      updatedBy: person(row.updatedBy),
      validatedAt: iso(row.validatedAt),
      validatedBy: person(row.validatedBy),
      unlockedAt: iso(row.unlockedAt),
      unlockedBy: person(row.unlockedBy),
      createdAt: iso(row.createdAt),
      updatedAt: iso(row.updatedAt),
      can: {
        edit: canEditReport(rules),
        validate: row.status === "draft",
        unlock: canUnlockReport(rules, actor),
        delete: canDeleteReport(rules, actor),
      },
    };
  });
}

async function audit(
  row: Pick<DailyReportRow, "_id" | "companyId" | "projectId" | "date">,
  action: AuditAction,
  actor: DailyReportActor,
  extra: { fieldName?: string; oldValue?: unknown; newValue?: unknown } = {},
) {
  await recordAuditLog({
    entityType: "dailyReport",
    entityId: String(row._id),
    companyId: String(row.companyId),
    action,
    performedBy: actor.userId,
    fieldName: extra.fieldName ?? null,
    oldValue: extra.oldValue ?? null,
    newValue: {
      projectId: String(row.projectId),
      date: dayOf(row.date),
      ...(extra.newValue && typeof extra.newValue === "object"
        ? (extra.newValue as Record<string, unknown>)
        : {}),
    },
    ipAddress: actor.ipAddress ?? null,
    source: "api",
  }).catch((error) => console.error("[daily-report] audit failed", error));
  // Échanges › Historique lists the project's audit entries: a report written or validated shows there with its day.
  if (action === "created" || action === "validated") {
    await recordAuditLog({
      entityType: "project",
      entityId: String(row.projectId),
      companyId: String(row.companyId),
      action: action === "created" ? "created" : "updated",
      performedBy: actor.userId,
      fieldName: action === "created" ? "dailyReport.created" : "dailyReport.validated",
      oldValue: null,
      newValue: dayOf(row.date),
      ipAddress: actor.ipAddress ?? null,
      source: "api",
    }).catch((error) => console.error("[daily-report] project audit failed", error));
  }
  emitActivityChanged({
    userId: actor.userId,
    type:
      action === "created"
        ? "created"
        : action === "deleted"
          ? "deleted"
          : "updated",
  });
}

// ── reads ────────────────────────────────────────────────────────────────────

/** Reports of a project between two days (inclusive), newest day first. Range rules: lib/daily-reports/helpers.ts. */
export async function listDailyReports(params: {
  companyId: IdLike;
  projectId: IdLike;
  from: string;
  to: string;
  actor: DailyReportActor;
}): Promise<DailyReportResult<DailyReportView[]>> {
  const range = checkRange(params.from, params.to);
  if (!range.ok)
    return fail(
      400,
      range.reason === "tooLong"
        ? "dailyReports.validation.rangeTooLong"
        : "dailyReports.validation.invalidRange",
      "from",
    );
  await ConnectDb();
  const companyId = oid(params.companyId);
  const rows = await ProjectDailyReport.find({
    companyId,
    projectId: oid(params.projectId),
    date: { $gte: dayDate(range.from), $lte: dayDate(range.to) },
  })
    .sort({ date: -1 })
    .lean<DailyReportRow[]>();
  return { success: true, data: await enrich(companyId, rows, params.actor) };
}

async function findRow(
  companyId: ObjectIdT,
  projectId: ObjectIdT,
  day: string,
): Promise<DailyReportRow | null> {
  return ProjectDailyReport.findOne({
    companyId,
    projectId,
    date: dayDate(day),
  }).lean<DailyReportRow | null>();
}

// ── same-day photos (Client report 17 Dec 2026 I13/R27) ──────────────────────
// A report shows its linked media (mediaIds) AND the project's photos taken that day (capturedAt, else createdAt, in
// the Luxembourg business day), e.g. added in Documents › Photos. Deduplicated, ordered by time.

type TimedMedia = { _id: ObjectIdT; capturedAt?: Date | null; createdAt?: Date | null };

const photoGroupKey = (projectId: IdLike, day: string) => `${String(projectId)}|${day}`;
const mediaTime = (item: TimedMedia) =>
  new Date(item.capturedAt ?? item.createdAt ?? 0).getTime();
const byTime = (a: TimedMedia, b: TimedMedia) =>
  mediaTime(a) - mediaTime(b) || String(a._id).localeCompare(String(b._id));

/** UTC bounds [start, end) of Luxembourg days from…to (inclusive). */
function businessDayBounds(from: string, to: string) {
  return {
    start: zonedWallTimeToUtc(from, "00:00"),
    end: zonedWallTimeToUtc(addDays(to, 1), "00:00"),
  };
}

/**
 * Live photos of a project taken between two Luxembourg days (inclusive). Both branches of the $or use the
 * { companyId, projectId, capturedAt } index (capturedAt null = an item without a capture date, then createdAt).
 */
async function sameDayPhotos<T extends TimedMedia>(
  companyId: ObjectIdT,
  projectId: IdLike,
  from: string,
  to: string,
  select?: string,
): Promise<T[]> {
  const { start, end } = businessDayBounds(from, to);
  const query = ProjectMedia.find({
    companyId,
    projectId: oid(projectId),
    kind: "photo",
    deletedAt: null,
    $or: [
      { capturedAt: { $gte: start, $lt: end } },
      { capturedAt: null, createdAt: { $gte: start, $lt: end } },
    ],
  }).sort({ capturedAt: 1, _id: 1 });
  if (select) query.select(select);
  return query.lean<T[]>();
}

/** Same-day photos of report rows, grouped by photoGroupKey(projectId, day). One query per project. */
async function sameDayPhotosOfRows<T extends TimedMedia>(
  companyId: ObjectIdT,
  rows: Array<Pick<DailyReportRow, "projectId" | "date">>,
  select?: string,
): Promise<Map<string, T[]>> {
  const groups = new Map<string, T[]>();
  const days = new Map<string, { projectId: ObjectIdT; days: string[] }>();
  for (const row of rows) {
    const key = String(row.projectId);
    const entry = days.get(key) ?? { projectId: row.projectId, days: [] };
    entry.days.push(dayOf(row.date));
    days.set(key, entry);
  }
  await Promise.all(
    [...days.values()].map(async (entry) => {
      const sorted = [...entry.days].sort();
      const wanted = new Set(sorted);
      const items = await sameDayPhotos<T>(
        companyId,
        entry.projectId,
        sorted[0],
        sorted[sorted.length - 1],
        select,
      );
      for (const item of items) {
        const day = zonedDay(new Date(item.capturedAt ?? item.createdAt ?? 0));
        if (!wanted.has(day)) continue;
        const key = photoGroupKey(entry.projectId, day);
        groups.set(key, [...(groups.get(key) ?? []), item]);
      }
    }),
  );
  return groups;
}

/** Client report 18 Dec 2026 I13: ids of the same-day photos removed from a report (a linked id always wins). */
function excludedSet(row: Pick<DailyReportRow, "mediaIds" | "excludedMediaIds">): Set<string> {
  const linked = new Set((row.mediaIds ?? []).map(String));
  return new Set((row.excludedMediaIds ?? []).map(String).filter((id) => !linked.has(id)));
}

/**
 * Linked media + same-day photos, without duplicates, ordered by time. Client report 18 Dec 2026 I13: a same-day
 * photo removed from the report (`excluded`) is not merged back.
 */
function mergePhotos<T extends TimedMedia>(linked: T[], sameDay: T[], excluded: ReadonlySet<string> = new Set()): T[] {
  const byId = new Map<string, T>();
  for (const item of linked) byId.set(String(item._id), item);
  for (const item of sameDay) {
    const id = String(item._id);
    if (!excluded.has(id) || byId.has(id)) byId.set(id, item);
  }
  return [...byId.values()].sort(byTime);
}

async function photosOf(
  companyId: ObjectIdT,
  row: DailyReportRow,
): Promise<ProjectMediaView[]> {
  const ids = row.mediaIds ?? [];
  const day = dayOf(row.date);
  const [linked, sameDay] = await Promise.all([
    ids.length
      ? ProjectMedia.find({
          companyId,
          projectId: row.projectId,
          _id: { $in: ids },
          deletedAt: null,
        }).lean<ProjectMediaRow[]>()
      : Promise.resolve([] as ProjectMediaRow[]),
    sameDayPhotos<ProjectMediaRow>(companyId, row.projectId, day, day),
  ]);
  const photos = mergePhotos(linked, sameDay, excludedSet(row));
  // Client report 18 Dec 2026 I13: photos the worker never processed are taken over by the web process.
  await recoverStuckMedia({ companyId, rows: photos }).catch((error) =>
    console.error("[daily-report] media recovery failed", error),
  );
  return serializeMedia(companyId, photos);
}

/** The report of one day (with its photos), or null. */
export async function getDailyReport(params: {
  companyId: IdLike;
  projectId: IdLike;
  day: string;
  actor: DailyReportActor;
}): Promise<DailyReportDetail | null> {
  await ConnectDb();
  const companyId = oid(params.companyId);
  const row = await findRow(companyId, oid(params.projectId), params.day);
  if (!row) return null;
  const [view] = await enrich(companyId, [row], params.actor);
  return { ...view, photos: await photosOf(companyId, row) };
}

// ── writes ───────────────────────────────────────────────────────────────────

async function checkReferences(
  companyId: ObjectIdT,
  projectId: ObjectIdT,
  input: UpsertDailyReportInput,
): Promise<
  | { ok: true; staff: Array<{ userId: ObjectIdT; name: string }> }
  | { ok: false; failure: DailyReportFailure }
> {
  const staffIds = uniqueIds(input.staffUserIds);
  const workItemIds = reportWorkItemIds(input);
  const mediaIds = uniqueIds(input.mediaIds);
  const [users, workItemCount, mediaCount] = await Promise.all([
    staffIds.length
      ? User.find({ _id: { $in: staffIds.map(oid) }, companyId })
          .select("_id name")
          .lean<Array<{ _id: ObjectIdT; name?: string }>>()
      : Promise.resolve([]),
    workItemIds.length
      ? WorkItem.countDocuments({
          _id: { $in: workItemIds.map(oid) },
          companyId,
          projectId,
          deletedAt: null,
        })
      : Promise.resolve(0),
    mediaIds.length
      ? ProjectMedia.countDocuments({
          _id: { $in: mediaIds.map(oid) },
          companyId,
          projectId,
          deletedAt: null,
        })
      : Promise.resolve(0),
  ]);
  if (users.length !== staffIds.length)
    return {
      ok: false,
      failure: fail(
        400,
        "dailyReports.validation.invalidStaff",
        "staffUserIds",
      ),
    };
  if (workItemCount !== workItemIds.length)
    return {
      ok: false,
      failure: fail(
        400,
        "dailyReports.validation.invalidWorkItems",
        "workItemIds",
      ),
    };
  if (mediaCount !== mediaIds.length)
    return {
      ok: false,
      failure: fail(400, "dailyReports.validation.invalidMedia", "mediaIds"),
    };
  const names = new Map(
    users.map((user) => [String(user._id), user.name ?? ""]),
  );
  // Keep the order chosen in the form.
  return {
    ok: true,
    staff: staffIds.map((id) => ({
      userId: oid(id),
      name: names.get(id) ?? "",
    })),
  };
}

/** §3.2: lines that say something (a quantity > 0 or « terminé »), one per work item (the last one wins). */
function activeProgressLines(input: Pick<UpsertDailyReportInput, "progressLines">) {
  const byItem = new Map<string, { workItemId: string; quantity: number | null; completed: boolean }>();
  for (const line of input.progressLines ?? []) {
    const quantity = typeof line.quantity === "number" && line.quantity > 0 ? line.quantity : null;
    if (!line.completed && quantity === null) continue;
    byItem.set(line.workItemId.toLowerCase(), { workItemId: line.workItemId.toLowerCase(), quantity, completed: Boolean(line.completed) });
  }
  return [...byItem.values()];
}

/** Linked work items: those ticked + those with a progress line. */
function reportWorkItemIds(input: Pick<UpsertDailyReportInput, "workItemIds" | "progressLines">) {
  return uniqueIds([...input.workItemIds, ...activeProgressLines(input).map((line) => line.workItemId)]);
}

const isDuplicateKey = (error: unknown) =>
  (error as { code?: number } | null)?.code === 11000;

/**
 * Creates the day's draft or updates it (upsert by day). Validated → 409 dailyReports.locked. 201-like `created`
 * tells the route which status to answer.
 */
export async function upsertDailyReport(params: {
  companyId: IdLike;
  projectId: IdLike;
  day: string;
  input: UpsertDailyReportInput;
  actor: DailyReportActor;
  now?: Date;
}): Promise<DailyReportResult<{ created: boolean; report: DailyReportView }>> {
  const now = params.now ?? new Date();
  if (isFutureDay(params.day, businessToday(now)))
    return fail(400, "dailyReports.validation.futureDate", "date");
  await ConnectDb();
  const companyId = oid(params.companyId);
  const projectId = oid(params.projectId);
  const project = await Project.findOne({ _id: projectId, companyId, deletedAt: null }).select("status").lean<{ status?: string | null }>();
  if (!project) return fail(404, "projects.notFound");
  // Client report I4: no new daily report on a cancelled chantier (existing ones stay readable).
  if (project.status === "cancelled") return fail(409, "projects.cancelledNoWork");
  const references = await checkReferences(companyId, projectId, params.input);
  if (!references.ok) return references.failure;

  const input = params.input;
  const set = {
    weather: {
      condition: input.weather.condition ?? null,
      temperatureMin: input.weather.temperatureMin ?? null,
      temperatureMax: input.weather.temperatureMax ?? null,
    },
    weatherStoppage: {
      stopped: input.weatherStoppage.stopped,
      hours: input.weatherStoppage.stopped
        ? (input.weatherStoppage.hours ?? null)
        : null,
    },
    staff: references.staff,
    subcontractors: input.subcontractors.map((sub) => ({
      name: sub.name.trim(),
      headcount: sub.headcount,
    })),
    workDone: cleanText(input.workDone),
    workItemIds: reportWorkItemIds(input).map(oid),
    progressLines: activeProgressLines(input).map((line) => ({ workItemId: oid(line.workItemId), quantity: line.completed ? null : line.quantity, completed: line.completed })),
    problems: cleanText(input.problems),
    deliveries: cleanText(input.deliveries),
    visitors: cleanText(input.visitors),
    mediaIds: uniqueIds(input.mediaIds).map(oid),
    // Client report 18 Dec 2026 I13: photos of that day removed in the form stay removed (a linked id wins).
    excludedMediaIds: uniqueIds(input.excludedMediaIds ?? [])
      .filter((id) => !uniqueIds(input.mediaIds).includes(id))
      .map(oid),
    updatedBy: oid(params.actor.userId),
  };
  const filter = {
    companyId,
    projectId,
    date: dayDate(params.day),
    status: "draft",
  };
  const existing = await findRow(companyId, projectId, params.day);
  if (existing && existing.status !== "draft")
    return fail(409, "dailyReports.locked");

  let row: DailyReportRow | null = null;
  // A concurrent first save of the same day makes one upsert fail on the unique index: retry once as an update.
  for (let attempt = 0; attempt < 2 && !row; attempt += 1) {
    try {
      row = await ProjectDailyReport.findOneAndUpdate(
        filter,
        { $set: set, $setOnInsert: { authorId: oid(params.actor.userId) } },
        {
          upsert: true,
          returnDocument: "after",
          setDefaultsOnInsert: true,
          runValidators: true,
        },
      ).lean<DailyReportRow | null>();
    } catch (error) {
      if (!isDuplicateKey(error)) throw error;
      const current = await findRow(companyId, projectId, params.day);
      if (current && current.status !== "draft")
        return fail(409, "dailyReports.locked");
    }
  }
  if (!row) return fail(409, "dailyReports.locked");
  const created = !existing;
  const counts = staffCount(row);
  await audit(row, created ? "created" : "updated", params.actor, {
    newValue: {
      weather: row.weather?.condition ?? null,
      staff: counts.total,
      photos: (row.mediaIds ?? []).length,
      problems: hasProblems(row),
    },
  });
  const [view] = await enrich(companyId, [row], params.actor);
  return { success: true, data: { created, report: view } };
}

/**
 * Client spec 21 Dec 2026 §3.2: before a report is validated, its « Travaux réalisés » lines go into the project's
 * progress (one batch, all-or-nothing: an invalid line — overrun refused, below the invoiced quantity — keeps the
 * report a draft and answers its message). What was counted is remembered on the report (appliedProgress), so
 * validating again after an unlock writes only the difference. Recorded on the report's day when the actor may
 * backdate, otherwise now (the note names the day).
 */
export async function applyDailyReportProgress(params: {
  companyId: IdLike;
  project: ProjectAccessRow;
  day: string;
  actor: DailyReportActor & { name: string };
  note: string;
  featureFlags?: CompanyFeatureFlags;
  now?: Date;
}): Promise<DailyReportResult<{ entries: number }>> {
  await ConnectDb();
  const companyId = oid(params.companyId);
  const projectId = oid(String(params.project._id));
  const row = await findRow(companyId, projectId, params.day);
  if (!row) return fail(404, "dailyReports.notFound");
  if (row.status !== "draft") return fail(409, "dailyReports.alreadyValidated");
  const lines = (row.progressLines ?? []).map((line) => ({ workItemId: String(line.workItemId), quantity: typeof line.quantity === "number" ? line.quantity : null, completed: Boolean(line.completed) }));
  const applied = (row.appliedProgress ?? []).map((line) => ({ workItemId: String(line.workItemId), quantity: line.quantity ?? 0, completed: Boolean(line.completed), previousPercent: typeof line.previousPercent === "number" ? line.previousPercent : null }));
  if (lines.length === 0 && applied.length === 0) return { success: true, data: { entries: 0 } };
  const ids = uniqueIds([...lines, ...applied].map((line) => line.workItemId));
  const items = await WorkItem.find({ _id: { $in: ids.map(oid) }, companyId, projectId, deletedAt: null, kind: "item" })
    .select("_id contractQuantity completedQuantity completedPercent")
    .lean<Array<{ _id: ObjectIdT; contractQuantity?: number; completedQuantity?: number; completedPercent?: number }>>();
  const plan = planReportProgress({
    lines,
    applied,
    items: new Map(items.map((item) => [String(item._id), { contractQuantity: item.contractQuantity ?? 0, completedQuantity: item.completedQuantity ?? 0, completedPercent: item.completedPercent ?? 0 }])),
  });
  if (plan.entries.length > 0) {
    const now = params.now ?? new Date();
    const record = (recordedAt: string | undefined) =>
      recordProgressBatch({
        companyId,
        project: params.project,
        actor: { userId: params.actor.userId, name: params.actor.name, canManage: params.actor.canManage },
        input: { entries: plan.entries, recordedAt, note: params.note },
        featureFlags: params.featureFlags,
        ipAddress: params.actor.ipAddress ?? null,
        now,
      });
    const backdate = params.day !== businessToday(now) && params.actor.canManage;
    let result = await record(backdate ? params.day : undefined);
    if (!result.success && backdate && result.message === createI18nKey("progress.backdateNotAllowed")) result = await record(undefined);
    if (!result.success) return { success: false, status: result.status, message: result.message, field: "progressLines" };
  }
  await ProjectDailyReport.updateOne(
    { _id: row._id, companyId, status: "draft" },
    { $set: { appliedProgress: plan.applied.map((line) => ({ ...line, workItemId: oid(line.workItemId) })) } },
  );
  return { success: true, data: { entries: plan.entries.length } };
}

/** draft → validated (locked). Missing → 404; already validated → 409. */
export async function validateDailyReport(params: {
  companyId: IdLike;
  projectId: IdLike;
  day: string;
  actor: DailyReportActor;
  now?: Date;
}): Promise<DailyReportResult<DailyReportView>> {
  await ConnectDb();
  const companyId = oid(params.companyId);
  const projectId = oid(params.projectId);
  const now = params.now ?? new Date();
  const row = await ProjectDailyReport.findOneAndUpdate(
    { companyId, projectId, date: dayDate(params.day), status: "draft" },
    {
      $set: {
        status: "validated",
        validatedAt: now,
        validatedBy: oid(params.actor.userId),
      },
    },
    { returnDocument: "after" },
  ).lean<DailyReportRow | null>();
  if (!row) {
    const existing = await findRow(companyId, projectId, params.day);
    return existing
      ? fail(409, "dailyReports.alreadyValidated")
      : fail(404, "dailyReports.notFound");
  }
  await audit(row, "validated", params.actor, {
    fieldName: "status",
    oldValue: "draft",
    newValue: { status: "validated" },
  });
  const [view] = await enrich(companyId, [row], params.actor);
  return { success: true, data: view };
}

/** validated → draft, progress:manage only (403). Missing → 404; not validated → 409. */
export async function unlockDailyReport(params: {
  companyId: IdLike;
  projectId: IdLike;
  day: string;
  actor: DailyReportActor;
  now?: Date;
}): Promise<DailyReportResult<DailyReportView>> {
  if (!params.actor.canManage) return fail(403, "dailyReports.unlockForbidden");
  await ConnectDb();
  const companyId = oid(params.companyId);
  const projectId = oid(params.projectId);
  const now = params.now ?? new Date();
  const before = await findRow(companyId, projectId, params.day);
  if (!before) return fail(404, "dailyReports.notFound");
  const row = await ProjectDailyReport.findOneAndUpdate(
    { _id: before._id, companyId, status: "validated" },
    {
      $set: {
        status: "draft",
        validatedAt: null,
        validatedBy: null,
        unlockedAt: now,
        unlockedBy: oid(params.actor.userId),
      },
    },
    { returnDocument: "after" },
  ).lean<DailyReportRow | null>();
  if (!row) return fail(409, "dailyReports.notValidated");
  await audit(row, "status_changed", params.actor, {
    fieldName: "status",
    oldValue: {
      status: "validated",
      validatedAt: iso(before.validatedAt),
      validatedBy: before.validatedBy ? String(before.validatedBy) : null,
    },
    newValue: { status: "draft" },
  });
  const [view] = await enrich(companyId, [row], params.actor);
  return { success: true, data: view };
}

/** Drafts only (409), by their author or a manager (403). Missing → 404. */
export async function deleteDailyReport(params: {
  companyId: IdLike;
  projectId: IdLike;
  day: string;
  actor: DailyReportActor;
}): Promise<DailyReportResult<{ _id: string; date: string }>> {
  await ConnectDb();
  const companyId = oid(params.companyId);
  const projectId = oid(params.projectId);
  const row = await findRow(companyId, projectId, params.day);
  if (!row) return fail(404, "dailyReports.notFound");
  if (row.status !== "draft") return fail(409, "dailyReports.locked");
  if (
    !canDeleteReport(
      { status: row.status, authorId: String(row.authorId) },
      params.actor,
    )
  )
    return fail(403, "dailyReports.deleteForbidden");
  const deleted = await ProjectDailyReport.deleteOne({
    _id: row._id,
    companyId,
    status: "draft",
  });
  // Validated between the read and the delete.
  if (deleted.deletedCount !== 1) return fail(409, "dailyReports.locked");
  await audit(row, "deleted", params.actor, {
    oldValue: { status: row.status, authorId: String(row.authorId) },
  });
  return {
    success: true,
    data: { _id: String(row._id), date: dayOf(row.date) },
  };
}

// ── PDF inputs ───────────────────────────────────────────────────────────────

export type DailyReportPdfSource = {
  project: {
    _id: ObjectIdT;
    number: string | null;
    name: string | null;
    siteAddress: {
      street?: string | null;
      postalCode?: string | null;
      city?: string | null;
    } | null;
  };
  reports: Array<
    DailyReportView & {
      photos: Array<{
        displayKey: string | null;
        /**
         * Client report 17 Dec 2026 I13/R27: the original object, when the display rendition is not ready yet and the
         * original is a JPEG / PNG small enough to embed (DAILY_REPORT_PDF_ORIGINAL_MAX_BYTES). Null otherwise.
         */
        fallback: { key: string; mimeType: "image/jpeg" | "image/png" } | null;
        /**
         * Client report 18 Dec 2026 I13: the original image whatever its type or size (HEIC, WebP, large JPEG): the
         * PDF converts it (lib/pdf/render-daily-report.ts) when neither the rendition nor `fallback` can be embedded,
         * so a photo is never left out because the worker did not run. Null for a non-image original.
         */
        original: { key: string; mimeType: string; sizeBytes: number | null } | null;
        name: string;
      }>;
    }
  >;
};

/**
 * Client report 17 Dec 2026 I13/R27: the original of a photo can stand in for its display rendition in the PDF when
 * it is a JPEG / PNG of at most DAILY_REPORT_PDF_ORIGINAL_MAX_BYTES (other formats, e.g. HEIC, need the worker).
 */
export function pdfOriginalFallback(
  original:
    | { storageKey?: string | null; mimeType?: string | null; sizeBytes?: number | null }
    | null
    | undefined,
): { key: string; mimeType: "image/jpeg" | "image/png" } | null {
  const key = original?.storageKey;
  const mime = (original?.mimeType ?? "").toLowerCase();
  const mimeType =
    mime === "image/jpeg" || mime === "image/jpg"
      ? "image/jpeg"
      : mime === "image/png"
        ? "image/png"
        : null;
  const size = original?.sizeBytes;
  if (!key || !mimeType) return null;
  if (typeof size !== "number" || size <= 0 || size > DAILY_REPORT_PDF_ORIGINAL_MAX_BYTES) return null;
  return { key, mimeType };
}

/** Client report 18 Dec 2026 I13: the original image of a photo, to be converted for the PDF (any image type). */
export function pdfOriginalSource(
  original:
    | { storageKey?: string | null; mimeType?: string | null; sizeBytes?: number | null }
    | null
    | undefined,
): { key: string; mimeType: string; sizeBytes: number | null } | null {
  const key = original?.storageKey;
  const mimeType = (original?.mimeType ?? "").toLowerCase();
  if (!key || !mimeType.startsWith("image/")) return null;
  return { key, mimeType, sizeBytes: typeof original?.sizeBytes === "number" ? original.sizeBytes : null };
}

/** Reports of the range (oldest first) with their photos' display keys, for the PDF. Range rules as the list. */
export async function loadDailyReportsForPdf(params: {
  companyId: IdLike;
  projectId: IdLike;
  from: string;
  to: string;
  actor: DailyReportActor;
  limit: number;
}): Promise<DailyReportResult<DailyReportPdfSource>> {
  const range = checkRange(params.from, params.to);
  if (!range.ok)
    return fail(
      400,
      range.reason === "tooLong"
        ? "dailyReports.validation.rangeTooLong"
        : "dailyReports.validation.invalidRange",
      "from",
    );
  await ConnectDb();
  const companyId = oid(params.companyId);
  const projectId = oid(params.projectId);
  const [project, rows] = await Promise.all([
    Project.findOne({ _id: projectId, companyId, deletedAt: null })
      .select("_id number name siteAddress")
      .lean<{
        _id: ObjectIdT;
        number?: string | null;
        name?: string | null;
        siteAddress?: DailyReportPdfSource["project"]["siteAddress"];
      } | null>(),
    ProjectDailyReport.find({
      companyId,
      projectId,
      date: { $gte: dayDate(range.from), $lte: dayDate(range.to) },
    })
      .sort({ date: 1 })
      .limit(params.limit)
      .lean<DailyReportRow[]>(),
  ]);
  if (!project) return fail(404, "projects.notFound");
  if (rows.length === 0) return fail(404, "dailyReports.notFound");
  type PdfMedia = TimedMedia & {
    title?: string | null;
    original?: {
      originalName?: string | null;
      storageKey?: string | null;
      mimeType?: string | null;
      sizeBytes?: number | null;
    };
    display?: { storageKey?: string | null };
  };
  const pdfSelect =
    "_id title original.originalName original.storageKey original.mimeType original.sizeBytes display.storageKey capturedAt createdAt";
  const mediaIds = rows.flatMap((row) => row.mediaIds ?? []);
  const [media, dayPhotos] = await Promise.all([
    mediaIds.length
      ? ProjectMedia.find({
          companyId,
          projectId,
          _id: { $in: mediaIds },
          kind: "photo",
          deletedAt: null,
        })
          .select(pdfSelect)
          .lean<PdfMedia[]>()
      : Promise.resolve([] as PdfMedia[]),
    sameDayPhotosOfRows<PdfMedia>(companyId, rows, pdfSelect),
  ]);
  const byId = new Map(media.map((item) => [String(item._id), item]));
  const views = await enrich(companyId, rows, params.actor);
  const reports = views.map((view, index) => ({
    ...view,
    photos: mergePhotos(
      (rows[index].mediaIds ?? [])
        .map((id) => byId.get(String(id)))
        .filter((item): item is PdfMedia => Boolean(item)),
      dayPhotos.get(photoGroupKey(projectId, view.date)) ?? [],
      excludedSet(rows[index]),
    ).map((item, position) => ({
      displayKey: item.display?.storageKey ?? null,
      fallback: pdfOriginalFallback(item.original),
      original: pdfOriginalSource(item.original),
      name: item.title || item.original?.originalName || `#${position + 1}`,
    })),
  }));
  for (const row of rows)
    await audit(row, "exported", params.actor, { fieldName: "pdf" });
  return {
    success: true,
    data: {
      project: {
        _id: project._id,
        number: project.number ?? null,
        name: project.name ?? null,
        siteAddress: project.siteAddress ?? null,
      },
      reports,
    },
  };
}
