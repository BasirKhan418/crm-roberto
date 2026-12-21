/**
 * Client spec 21 Dec 2026 §3.3: client progress reports (« comptes rendus d'avancement ») of a project.
 *  - generate: a draft built from the site data — overall and per main section progress (CH1), the photos since the
 *    last report (selectable), extra works / amendments in progress, days stopped by the weather (site journal),
 *    open reservations, the planned end with an estimate (« estimation »). One open draft per project (generating
 *    again returns it).
 *  - edit the draft, preview its PDF, send it through the shared send window (À + Cc); a sent report is frozen.
 *  - per project: the frequency of the reminder (never sent automatically).
 * No prices anywhere. companyId first in every query.
 */
import mongoose from "mongoose";

import ConnectDb from "@/db/connectDb";
import Amendment from "@/db/models/Amendment";
import ClientProgressReport from "@/db/models/ClientProgressReport";
import CompletionReport from "@/db/models/CompletionReport";
import Project from "@/db/models/Project";
import ProjectDailyReport from "@/db/models/ProjectDailyReport";
import ProjectMedia from "@/db/models/ProjectMedia";
import { recordAuditLog } from "@/db/repository/audit";
import { pdfOriginalFallback, pdfOriginalSource } from "@/db/repository/daily-report";
import { listDocumentSends, type DocumentSendView } from "@/db/repository/document-send";
import { getProgressSummary } from "@/db/repository/progress";
import { businessToday } from "@/lib/calendar/view";
import { CLIENT_REPORT_PHOTOS_MAX, type ClientReportFrequency, type ClientReportStatus } from "@/lib/client-reports/constants";
import { estimateLateDays, nextReportDue, sectionPercents } from "@/lib/client-reports/helpers";
import { createI18nKey, translate, type TranslationLocale } from "@/lib/i18n/messages";
import type { PdfPhotoSource } from "@/lib/pdf/render-daily-report";
import type { ProjectAccessRow } from "@/lib/projects/access";
import type { ClientReportSettingsInput, UpdateClientReportInput } from "@/validators/client-report.schema";

type IdLike = string | mongoose.Types.ObjectId;
type ObjectIdT = mongoose.Types.ObjectId;
const oid = (value: IdLike) => new mongoose.Types.ObjectId(String(value));
const iso = (value: Date | null | undefined) => (value ? new Date(value).toISOString() : null);
const day = (value: Date | null | undefined) => (value ? new Date(value).toISOString().slice(0, 10) : null);
/** Business day (Europe/Luxembourg) of the last send: `sentAt` is a timestamp, `periodTo` a UTC-midnight day. */
const sentDayOf = (row: { sentAt?: Date | null; periodTo: Date }) => (row.sentAt ? businessToday(new Date(row.sentAt)) : day(row.periodTo));

export type ClientReportFailure = { success: false; status: number; message: string; field?: string };
export type ClientReportResult<T> = { success: true; data: T } | ClientReportFailure;
const fail = (status: number, key: string, field?: string): ClientReportFailure => ({ success: false, status, message: createI18nKey(key), ...(field ? { field } : {}) });

export type ClientReportActor = { userId: string; ipAddress?: string | null };

type ReportRow = {
  _id: ObjectIdT;
  companyId: ObjectIdT;
  projectId: ObjectIdT;
  number: number;
  status: ClientReportStatus;
  periodFrom?: Date | null;
  periodTo: Date;
  globalPercent?: number;
  sections?: Array<{ workItemId?: ObjectIdT | null; label?: string; percent?: number }>;
  photoIds?: ObjectIdT[];
  extraWorks?: Array<{ amendmentId?: ObjectIdT | null; title?: string; status?: string }>;
  weatherStopDays?: number;
  reservations?: string | null;
  forecast?: { plannedEnd?: Date | null; lateDays?: number | null } | null;
  message?: string | null;
  createdBy: ObjectIdT;
  sentAt?: Date | null;
  sendId?: ObjectIdT | null;
  pdfStorageKey?: string | null;
  createdAt?: Date;
  updatedAt?: Date;
};

export type ClientReportView = {
  _id: string;
  projectId: string;
  number: number;
  status: ClientReportStatus;
  periodFrom: string | null;
  periodTo: string;
  globalPercent: number;
  sections: Array<{ workItemId: string | null; label: string; percent: number }>;
  photoIds: string[];
  extraWorks: Array<{ amendmentId: string | null; title: string; status: string }>;
  weatherStopDays: number;
  reservations: string | null;
  forecast: { plannedEnd: string | null; lateDays: number };
  message: string | null;
  sentAt: string | null;
  hasPdf: boolean;
  createdAt: string | null;
  updatedAt: string | null;
};

export function clientReportView(row: ReportRow): ClientReportView {
  return {
    _id: String(row._id),
    projectId: String(row.projectId),
    number: row.number,
    status: row.status,
    periodFrom: day(row.periodFrom),
    periodTo: day(row.periodTo) as string,
    globalPercent: row.globalPercent ?? 0,
    sections: (row.sections ?? []).map((section) => ({ workItemId: section.workItemId ? String(section.workItemId) : null, label: section.label ?? "", percent: section.percent ?? 0 })),
    photoIds: (row.photoIds ?? []).map(String),
    extraWorks: (row.extraWorks ?? []).map((work) => ({ amendmentId: work.amendmentId ? String(work.amendmentId) : null, title: work.title ?? "", status: work.status ?? "" })),
    weatherStopDays: row.weatherStopDays ?? 0,
    reservations: row.reservations ?? null,
    forecast: { plannedEnd: day(row.forecast?.plannedEnd), lateDays: row.forecast?.lateDays ?? 0 },
    message: row.message ?? null,
    sentAt: iso(row.sentAt),
    hasPdf: Boolean(row.pdfStorageKey),
    createdAt: iso(row.createdAt),
    updatedAt: iso(row.updatedAt),
  };
}

type ProjectSettingsRow = { _id: ObjectIdT; startDate?: Date | null; endDate?: Date | null; createdAt?: Date | null; clientReport?: { frequency?: ClientReportFrequency; everyDays?: number | null } | null };

export type ClientReportSettingsView = { frequency: ClientReportFrequency; everyDays: number | null; nextDue: string | null };

function settingsView(project: ProjectSettingsRow, lastSentDay: string | null): ClientReportSettingsView {
  const frequency = project.clientReport?.frequency ?? "never";
  const everyDays = project.clientReport?.everyDays ?? null;
  return { frequency, everyDays, nextDue: nextReportDue({ frequency, everyDays, lastSentDay, startDay: day(project.startDate), createdDay: project.createdAt ? businessToday(new Date(project.createdAt)) : null }) };
}

/** Photos taken in the period (newest first), the candidates of a draft. */
async function periodPhotos(companyId: ObjectIdT, projectId: ObjectIdT, from: Date | null, to: Date): Promise<ObjectIdT[]> {
  const end = new Date(to.getTime() + 86_400_000);
  const rows = await ProjectMedia.find({
    companyId,
    projectId,
    kind: "photo",
    deletedAt: null,
    $or: [
      { capturedAt: { ...(from ? { $gte: from } : {}), $lt: end } },
      { capturedAt: null, createdAt: { ...(from ? { $gte: from } : {}), $lt: end } },
    ],
  })
    .sort({ capturedAt: -1, _id: -1 })
    .limit(CLIENT_REPORT_PHOTOS_MAX)
    .select("_id")
    .lean<Array<{ _id: ObjectIdT }>>();
  return rows.map((row) => row._id);
}

/** Days of the period on which the site journal says the work stopped for the weather. */
async function weatherStopDaysOf(companyId: ObjectIdT, projectId: ObjectIdT, from: Date | null, to: Date): Promise<number> {
  return ProjectDailyReport.countDocuments({ companyId, projectId, date: { ...(from ? { $gte: from } : {}), $lte: to }, "weatherStoppage.stopped": true });
}

const OPEN_AMENDMENTS = ["reported", "draft", "sent"];

async function extraWorksOf(companyId: ObjectIdT, projectId: ObjectIdT, from: Date | null) {
  const rows = await Amendment.find({
    companyId,
    projectId,
    deletedAt: null,
    $or: [{ status: { $in: OPEN_AMENDMENTS } }, { status: "accepted", ...(from ? { updatedAt: { $gte: from } } : {}) }],
  })
    .sort({ createdAt: 1 })
    .limit(50)
    .select("_id title status")
    .lean<Array<{ _id: ObjectIdT; title?: string; status: string }>>();
  return rows.map((row) => ({ amendmentId: row._id, title: row.title ?? "", status: row.status }));
}

async function openReservationsOf(companyId: ObjectIdT, projectId: ObjectIdT): Promise<string | null> {
  const reports = await CompletionReport.find({ companyId, projectId, deletedAt: null })
    .select("reservations")
    .lean<Array<{ reservations?: Array<{ description?: string; resolvedAt?: Date | null }> }>>();
  const open = reports.flatMap((report) => report.reservations ?? []).filter((item) => !item.resolvedAt && item.description);
  return open.length ? open.map((item) => `• ${item.description}`).join("\n") : null;
}

async function lastSent(companyId: ObjectIdT, projectId: ObjectIdT) {
  return ClientProgressReport.findOne({ companyId, projectId, status: "sent", deletedAt: null }).sort({ number: -1 }).select("periodTo sentAt").lean<{ periodTo: Date; sentAt?: Date | null } | null>();
}

export async function listClientReports(params: { companyId: IdLike; projectId: IdLike }): Promise<{ items: Array<ClientReportView & { send: DocumentSendView | null; candidatePhotoIds?: string[] }>; settings: ClientReportSettingsView }> {
  await ConnectDb();
  const companyId = oid(params.companyId);
  const projectId = oid(params.projectId);
  const [rows, project, sends] = await Promise.all([
    ClientProgressReport.find({ companyId, projectId, deletedAt: null }).sort({ number: -1 }).limit(200).lean<ReportRow[]>(),
    Project.findOne({ _id: projectId, companyId }).select("startDate endDate createdAt clientReport").lean<ProjectSettingsRow | null>(),
    listDocumentSends(companyId, ["client_report"], projectId, 200),
  ]);
  const sendById = new Map(sends.map((send) => [send._id, send]));
  const last = rows.find((row) => row.status === "sent");
  // The draft offers the photos of its period (plus those already chosen), to tick in or out.
  const draft = rows.find((row) => row.status === "draft");
  const candidates = draft ? await periodPhotos(companyId, projectId, last ? (draft.periodFrom ?? null) : null, new Date(draft.periodTo)) : [];
  const candidateIds = draft ? [...new Set([...(draft.photoIds ?? []).map(String), ...candidates.map(String)])] : [];
  return {
    items: rows.map((row) => ({
      ...clientReportView(row),
      ...(row.status === "draft" ? { candidatePhotoIds: candidateIds } : {}),
      send: row.sendId ? (sendById.get(String(row.sendId)) ?? null) : null,
    })),
    settings: settingsView(project ?? { _id: projectId }, last ? sentDayOf(last) : null),
  };
}

export async function getClientReport(params: { companyId: IdLike; projectId: IdLike; reportId: string }): Promise<ReportRow | null> {
  if (!mongoose.isValidObjectId(params.reportId)) return null;
  await ConnectDb();
  return ClientProgressReport.findOne({ _id: oid(params.reportId), companyId: oid(params.companyId), projectId: oid(params.projectId), deletedAt: null }).lean<ReportRow | null>();
}

/** « Générer un compte rendu maintenant »: the open draft, or a new one built from the site data. */
export async function generateClientReport(params: { companyId: IdLike; project: ProjectAccessRow; actor: ClientReportActor; locale: TranslationLocale; now?: Date }): Promise<ClientReportResult<{ created: boolean; report: ClientReportView }>> {
  await ConnectDb();
  const companyId = oid(params.companyId);
  const projectId = params.project._id;
  const existing = await ClientProgressReport.findOne({ companyId, projectId, status: "draft", deletedAt: null }).lean<ReportRow | null>();
  if (existing) return { success: true, data: { created: false, report: clientReportView(existing) } };

  const now = params.now ?? new Date();
  const today = businessToday(now);
  const periodTo = new Date(`${today}T00:00:00.000Z`);
  const previous = await lastSent(companyId, projectId);
  // Day after the previous report, never after today (a second report on the same day covers that day).
  const periodFrom = previous ? new Date(Math.min(new Date(previous.periodTo).getTime() + 86_400_000, periodTo.getTime())) : (params.project.startDate ?? null);
  const [summary, photos, weatherStopDays, extraWorks, reservations] = await Promise.all([
    getProgressSummary({ companyId, projectId, canViewFinancials: true }),
    periodPhotos(companyId, projectId, previous ? periodFrom : null, periodTo),
    weatherStopDaysOf(companyId, projectId, periodFrom, periodTo),
    extraWorksOf(companyId, projectId, periodFrom),
    openReservationsOf(companyId, projectId),
  ]);
  const sections = sectionPercents(summary.items, translate(params.locale, "clientReports.otherWorks"));
  const globalPercent = Math.round(summary.totals.percentComplete * 10) / 10;
  const plannedEnd = params.project.endDate ?? null;
  const lateDays = estimateLateDays({ startDay: day(params.project.startDate), plannedEndDay: day(plannedEnd), today, percent: globalPercent });

  for (let attempt = 0; attempt < 3; attempt += 1) {
    const last = await ClientProgressReport.findOne({ companyId, projectId, deletedAt: null }).sort({ number: -1 }).select("number").lean<{ number: number } | null>();
    try {
      const created = await ClientProgressReport.create({
        companyId,
        projectId,
        number: (last?.number ?? 0) + 1,
        status: "draft",
        periodFrom,
        periodTo,
        globalPercent,
        sections: sections.map((section) => ({ ...section, workItemId: section.workItemId ? oid(section.workItemId) : null })),
        photoIds: photos,
        extraWorks,
        weatherStopDays,
        reservations,
        forecast: { plannedEnd, lateDays },
        message: null,
        createdBy: oid(params.actor.userId),
      });
      const row = created.toObject() as ReportRow;
      await recordAuditLog({ entityType: "project", entityId: String(projectId), companyId: String(companyId), action: "created", fieldName: "clientReport", newValue: { number: row.number, reportId: String(row._id) }, performedBy: params.actor.userId, ipAddress: params.actor.ipAddress ?? null });
      return { success: true, data: { created: true, report: clientReportView(row) } };
    } catch (error) {
      if ((error as { code?: number } | null)?.code !== 11000) throw error;
      const draft = await ClientProgressReport.findOne({ companyId, projectId, status: "draft", deletedAt: null }).lean<ReportRow | null>();
      if (draft) return { success: true, data: { created: false, report: clientReportView(draft) } };
    }
  }
  return fail(409, "clientReports.conflict");
}

/** Edits of a draft; photos must be live photos of the project. A sent report → 409. */
export async function updateClientReport(params: { companyId: IdLike; projectId: IdLike; reportId: string; input: UpdateClientReportInput; actor: ClientReportActor }): Promise<ClientReportResult<ClientReportView>> {
  await ConnectDb();
  const companyId = oid(params.companyId);
  const projectId = oid(params.projectId);
  const row = await getClientReport(params);
  if (!row) return fail(404, "clientReports.notFound");
  if (row.status !== "draft") return fail(409, "clientReports.alreadySent");
  const input = params.input;
  const set: Record<string, unknown> = { updatedBy: oid(params.actor.userId) };
  if (input.photoIds !== undefined) {
    const ids = [...new Set(input.photoIds.map((id) => id.toLowerCase()))];
    const count = ids.length ? await ProjectMedia.countDocuments({ _id: { $in: ids.map(oid) }, companyId, projectId, kind: "photo", deletedAt: null }) : 0;
    if (count !== ids.length) return fail(400, "clientReports.validation.invalidPhotos", "photoIds");
    set.photoIds = ids.map(oid);
  }
  if (input.message !== undefined) set.message = input.message;
  if (input.reservations !== undefined) set.reservations = input.reservations;
  if (input.weatherStopDays !== undefined) set.weatherStopDays = input.weatherStopDays;
  if (input.globalPercent !== undefined) set.globalPercent = input.globalPercent;
  if (input.sections !== undefined) {
    const known = new Map((row.sections ?? []).map((section, index) => [index, section]));
    set.sections = input.sections.map((section, index) => ({ workItemId: known.get(index)?.workItemId ?? null, label: section.label, percent: section.percent }));
  }
  if (input.extraWorks !== undefined) {
    const known = new Map((row.extraWorks ?? []).map((work) => [String(work.amendmentId ?? ""), work]));
    set.extraWorks = input.extraWorks.map((work) => ({ amendmentId: work.amendmentId && known.has(work.amendmentId.toLowerCase()) ? oid(work.amendmentId) : null, title: work.title, status: work.status ?? "" }));
  }
  if (input.forecast !== undefined) {
    set.forecast = { plannedEnd: input.forecast.plannedEnd ? new Date(`${input.forecast.plannedEnd}T00:00:00.000Z`) : null, lateDays: input.forecast.lateDays };
  }
  const updated = await ClientProgressReport.findOneAndUpdate({ _id: row._id, companyId, status: "draft", deletedAt: null }, { $set: set }, { returnDocument: "after" }).lean<ReportRow | null>();
  if (!updated) return fail(409, "clientReports.alreadySent");
  return { success: true, data: clientReportView(updated) };
}

/** Drafts only (409). A never-sent draft is removed, so its number is free again. */
export async function deleteClientReport(params: { companyId: IdLike; projectId: IdLike; reportId: string; actor: ClientReportActor }): Promise<ClientReportResult<{ _id: string }>> {
  await ConnectDb();
  const row = await getClientReport(params);
  if (!row) return fail(404, "clientReports.notFound");
  if (row.status !== "draft") return fail(409, "clientReports.alreadySent");
  await ClientProgressReport.deleteOne({ _id: row._id, companyId: oid(params.companyId), status: "draft" });
  await recordAuditLog({ entityType: "project", entityId: String(row.projectId), companyId: String(params.companyId), action: "deleted", fieldName: "clientReport", oldValue: { number: row.number, reportId: String(row._id) }, performedBy: params.actor.userId, ipAddress: params.actor.ipAddress ?? null });
  return { success: true, data: { _id: String(row._id) } };
}

/** Freezes a report once its e-mails left. */
export async function markClientReportSent(params: { companyId: IdLike; reportId: ObjectIdT; actorId: string; sendId: string; pdfStorageKey: string; now?: Date }): Promise<ReportRow | null> {
  const now = params.now ?? new Date();
  return ClientProgressReport.findOneAndUpdate(
    { _id: params.reportId, companyId: oid(params.companyId), status: "draft", deletedAt: null },
    { $set: { status: "sent", sentAt: now, sentBy: oid(params.actorId), sendId: oid(params.sendId), pdfStorageKey: params.pdfStorageKey } },
    { returnDocument: "after" },
  ).lean<ReportRow | null>();
}

/** The photos of a report as PDF sources (in the report's order). */
export async function clientReportPhotos(companyId: IdLike, projectId: IdLike, ids: readonly ObjectIdT[]): Promise<Array<PdfPhotoSource & { name: string }>> {
  if (ids.length === 0) return [];
  type Media = { _id: ObjectIdT; title?: string | null; original?: { originalName?: string | null; storageKey?: string | null; mimeType?: string | null; sizeBytes?: number | null }; display?: { storageKey?: string | null } };
  const rows = await ProjectMedia.find({ _id: { $in: [...ids] }, companyId: oid(companyId), projectId: oid(projectId), kind: "photo", deletedAt: null })
    .select("_id title original.originalName original.storageKey original.mimeType original.sizeBytes display.storageKey")
    .lean<Media[]>();
  const byId = new Map(rows.map((row) => [String(row._id), row]));
  return ids
    .map((id) => byId.get(String(id)))
    .filter((row): row is Media => Boolean(row))
    .map((row, index) => ({
      displayKey: row.display?.storageKey ?? null,
      fallback: pdfOriginalFallback(row.original),
      original: pdfOriginalSource(row.original),
      name: row.title || row.original?.originalName || `#${index + 1}`,
    }));
}

/** Per project: how often to remind the team (never sent automatically). */
export async function updateClientReportSettings(params: { companyId: IdLike; projectId: IdLike; input: ClientReportSettingsInput; actor: ClientReportActor }): Promise<ClientReportResult<ClientReportSettingsView>> {
  await ConnectDb();
  const companyId = oid(params.companyId);
  const projectId = oid(params.projectId);
  const everyDays = params.input.frequency === "custom" ? params.input.everyDays ?? null : null;
  const project = await Project.findOneAndUpdate(
    { _id: projectId, companyId, deletedAt: null },
    { $set: { "clientReport.frequency": params.input.frequency, "clientReport.everyDays": everyDays, "clientReport.lastDueNotice": null } },
    { returnDocument: "after" },
  )
    .select("startDate endDate createdAt clientReport")
    .lean<ProjectSettingsRow | null>();
  if (!project) return fail(404, "projects.notFound");
  const previous = await lastSent(companyId, projectId);
  return { success: true, data: settingsView(project, previous ? sentDayOf(previous) : null) };
}
