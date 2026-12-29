/**
 * Garage sector (automotive requirements §6): the vehicle reception report of a repair order (one per order).
 * - draft: saved as a whole (PUT), any time before the signature;
 * - on-site signature (the customer signs on the workshop tablet / phone): the PDF is rendered from the draft, ONE
 *   conditional claim (status draft + unchanged updatedAt) freezes it with the PDF sha256, then the signature and PDF are
 *   stored, the PDF archived as one immutable Document of the order and the customer, the mileage recorded on the
 *   vehicle, the order's arrival set when empty and the order moved from "scheduled" to "received" when it waits there;
 * - the signed PDF is checked against its sha256 on every download (completion-report pattern).
 * Every query is filtered by companyId; the project always comes from the route's access check.
 */
import { createHash } from "crypto";

import mongoose from "mongoose";

import ConnectDb from "@/db/connectDb";
import Client from "@/db/models/Client";
import DocumentModel from "@/db/models/Document";
import Project from "@/db/models/Project";
import ProjectMedia from "@/db/models/ProjectMedia";
import Vehicle from "@/db/models/Vehicle";
import VehicleReception from "@/db/models/VehicleReception";
import { recordAuditLog } from "@/db/repository/audit";
import { resolveVehicleLink } from "@/db/repository/vehicle";
import { transitionRecord } from "@/db/repository/workflow";
import { emitActivityChanged } from "@/lib/activity-events";
import { receptionStorageKey } from "@/lib/construction/keys";
import { RECEPTION_PDF_PHOTOS_MAX, type ReceptionStatus } from "@/lib/garage/constants";
import { createI18nKey, translate, type TranslationLocale } from "@/lib/i18n/messages";
import { renderVehicleReceptionPdf } from "@/lib/pdf/render-vehicle-reception";
import { recordSecurityEvent } from "@/lib/security/security-event";
import { parseSignatureDataUrl } from "@/lib/signing/signature-image";
import { getStorageDriver } from "@/lib/storage/driver";
import { StoredFileMissingError } from "@/lib/storage/missing-file";
import type { ReceptionDraftInput, ReceptionSignInput } from "@/validators/vehicle-reception.schema";

type ObjectIdT = mongoose.Types.ObjectId;
type Failure = { success: false; status: number; message: string; field?: string };
export type ReceptionResult<T> = { success: true; data: T } | Failure;

const fail = (status: number, key: string, field?: string): Failure => ({ success: false, status, message: createI18nKey(key), ...(field ? { field } : {}) });
const oid = (value: string | ObjectIdT) => (typeof value === "string" ? new mongoose.Types.ObjectId(value) : value);
const iso = (value: Date | null | undefined) => (value ? new Date(value).toISOString() : null);

/** The project as the route's access check returns it (lib/projects/access.ts ProjectAccessRow). */
export type ReceptionProject = { _id: ObjectIdT; companyId: ObjectIdT; clientId?: ObjectIdT | null; number?: string | null; name?: string | null };
export type ReceptionActor = { userId: string; role: string; locale: TranslationLocale; ip: string | null; userAgent: string | null };

type DamageRow = { _id: ObjectIdT; zone: string; kind: string; description?: string | null; mediaIds?: ObjectIdT[] };

export type ReceptionRow = {
  _id: ObjectIdT;
  companyId: ObjectIdT;
  projectId: ObjectIdT;
  clientId: ObjectIdT;
  vehicleId?: ObjectIdT | null;
  status: ReceptionStatus;
  arrivalAt?: Date | null;
  mileageKm?: number | null;
  fuelEighths?: number | null;
  batteryPercent?: number | null;
  warningLights?: string[];
  reportedIssues?: string | null;
  requestedServices?: string | null;
  damages?: DamageRow[];
  accessories?: string[];
  belongings?: string | null;
  keysCount?: number | null;
  keysLocation?: string | null;
  expectedPickupAt?: Date | null;
  notes?: string | null;
  signature?: { signerName?: string | null; signerEmail?: string | null; signatureStorageKey?: string | null; signedAt?: Date | null; collectedBy?: ObjectIdT | null; ip?: string | null; userAgent?: string | null } | null;
  pdfStorageKey?: string | null;
  pdfSha256?: string | null;
  documentId?: ObjectIdT | null;
  createdBy: ObjectIdT;
  updatedBy?: ObjectIdT | null;
  createdAt?: Date;
  updatedAt?: Date;
};

/** API shape: storage keys and the signature's IP / user agent never leave the server. */
export function serializeReception(row: ReceptionRow) {
  return {
    _id: String(row._id),
    projectId: String(row.projectId),
    clientId: String(row.clientId),
    vehicleId: row.vehicleId ? String(row.vehicleId) : null,
    status: row.status,
    arrivalAt: iso(row.arrivalAt),
    mileageKm: row.mileageKm ?? null,
    fuelEighths: row.fuelEighths ?? null,
    batteryPercent: row.batteryPercent ?? null,
    warningLights: row.warningLights ?? [],
    reportedIssues: row.reportedIssues ?? null,
    requestedServices: row.requestedServices ?? null,
    damages: (row.damages ?? []).map((damage) => ({ _id: String(damage._id), zone: damage.zone, kind: damage.kind, description: damage.description ?? null, mediaIds: (damage.mediaIds ?? []).map(String) })),
    accessories: row.accessories ?? [],
    belongings: row.belongings ?? null,
    keysCount: row.keysCount ?? null,
    keysLocation: row.keysLocation ?? null,
    expectedPickupAt: iso(row.expectedPickupAt),
    notes: row.notes ?? null,
    signature: row.status === "signed" ? { signerName: row.signature?.signerName ?? null, signerEmail: row.signature?.signerEmail ?? null, signedAt: iso(row.signature?.signedAt) } : null,
    hasPdf: Boolean(row.pdfSha256),
    documentId: row.documentId ? String(row.documentId) : null,
    updatedAt: iso(row.updatedAt),
  };
}
export type ReceptionView = ReturnType<typeof serializeReception>;

async function findReception(companyId: ObjectIdT, projectId: ObjectIdT): Promise<ReceptionRow | null> {
  return VehicleReception.findOne({ companyId, projectId }).lean<ReceptionRow | null>();
}

export async function getReception(params: { companyId: ObjectIdT; project: ReceptionProject }): Promise<ReceptionView | null> {
  await ConnectDb();
  const row = await findReception(params.companyId, params.project._id);
  return row ? serializeReception(row) : null;
}

/** Media ids of the order only (a damage photo must belong to the repair order). */
async function orderMediaIds(companyId: ObjectIdT, projectId: ObjectIdT, ids: string[]): Promise<Set<string>> {
  if (ids.length === 0) return new Set();
  const rows = await ProjectMedia.find({ companyId, projectId, _id: { $in: ids.map(oid) }, deletedAt: null }).select("_id").lean<Array<{ _id: ObjectIdT }>>();
  return new Set(rows.map((row) => String(row._id)));
}

/** Saves the draft (created on first save, with the order's customer and vehicle). Signed → 409. */
export async function saveReceptionDraft(params: { companyId: ObjectIdT; project: ReceptionProject; userId: string; input: ReceptionDraftInput }): Promise<ReceptionResult<ReceptionView>> {
  await ConnectDb();
  const { companyId, project, input } = params;
  const order = await Project.findOne({ _id: project._id, companyId, deletedAt: null }).select("clientId vehicleId repairOrder").lean<{ clientId: ObjectIdT; vehicleId?: ObjectIdT | null; repairOrder?: { arrivalAt?: Date | null; pickupAt?: Date | null } | null } | null>();
  if (!order) return fail(404, "projects.notFound");
  const existing = await findReception(companyId, project._id);
  if (existing?.status === "signed") return fail(409, "garage.reception.errors.signed");

  const mediaIds = [...new Set((input.damages ?? []).flatMap((damage) => damage.mediaIds ?? []))];
  const known = await orderMediaIds(companyId, project._id, mediaIds);
  if (mediaIds.some((id) => !known.has(id))) return fail(400, "garage.reception.errors.mediaNotFound", "damages");

  const set: Record<string, unknown> = {
    vehicleId: order.vehicleId ?? null,
    clientId: order.clientId,
    updatedBy: oid(params.userId),
  };
  const assign = <K extends keyof ReceptionDraftInput>(key: K, fallback: unknown = null) => {
    if (input[key] !== undefined) set[key] = input[key] ?? fallback;
  };
  (["arrivalAt", "mileageKm", "fuelEighths", "batteryPercent", "reportedIssues", "requestedServices", "belongings", "keysCount", "keysLocation", "expectedPickupAt", "notes"] as const).forEach((key) => assign(key));
  if (input.warningLights !== undefined) set.warningLights = [...new Set(input.warningLights)];
  if (input.accessories !== undefined) set.accessories = [...new Set(input.accessories)];
  if (input.damages !== undefined) {
    set.damages = input.damages.map((damage) => ({ zone: damage.zone, kind: damage.kind, description: damage.description ?? null, mediaIds: [...new Set(damage.mediaIds ?? [])].map(oid) }));
  }
  // A new report starts with the order's planned arrival and collection.
  const onInsert: Record<string, unknown> = { companyId, projectId: project._id, status: "draft", createdBy: oid(params.userId) };
  if (!existing) {
    if (set.arrivalAt === undefined) onInsert.arrivalAt = order.repairOrder?.arrivalAt ?? new Date();
    if (set.expectedPickupAt === undefined) onInsert.expectedPickupAt = order.repairOrder?.pickupAt ?? null;
  }
  const saved = await VehicleReception.findOneAndUpdate({ companyId, projectId: project._id, status: "draft" }, { $set: set, $setOnInsert: onInsert }, { upsert: true, returnDocument: "after" }).lean<ReceptionRow | null>();
  if (!saved) return fail(409, "garage.reception.errors.signed");
  if (!existing) {
    await recordAuditLog({ entityType: "vehicleReception", entityId: String(saved._id), companyId: String(companyId), action: "created", performedBy: params.userId, newValue: { projectId: String(project._id) } });
  }
  return { success: true, data: serializeReception(saved) };
}

async function pdfContext(row: ReceptionRow) {
  const companyId = row.companyId;
  const [project, client, vehicle, media] = await Promise.all([
    Project.findOne({ _id: row.projectId, companyId }).select("number name vehicleSnapshot").lean<{ number?: string; name?: string; vehicleSnapshot?: Record<string, unknown> | null } | null>(),
    Client.findOne({ _id: row.clientId, companyId }).select("fullName companyName email phone address").lean<{ fullName?: string; companyName?: string; email?: string | null; phone?: string | null; address?: string | null } | null>(),
    row.vehicleId ? Vehicle.findOne({ _id: row.vehicleId, companyId }).select("plate vin make model version colour").lean<Record<string, string | null | undefined> | null>() : null,
    ProjectMedia.find({ companyId, projectId: row.projectId, deletedAt: null, category: { $in: ["reception", "existing_damage"] } })
      .sort({ capturedAt: 1, createdAt: 1 })
      .limit(RECEPTION_PDF_PHOTOS_MAX * 2)
      .select("_id category title original.originalName display.storageKey")
      .lean<Array<{ _id: ObjectIdT; category: string; title?: string | null; original?: { originalName?: string | null }; display?: { storageKey?: string | null } }>>(),
  ]);
  const text = (value: unknown) => (typeof value === "string" && value.trim() ? value.trim() : null);
  const snapshot = (project?.vehicleSnapshot ?? {}) as Record<string, unknown>;
  return {
    project: { number: project?.number ?? null, name: project?.name ?? null },
    client: {
      name: client?.companyName || client?.fullName || "",
      email: client?.email ?? null,
      rows: [client?.address, client?.phone, client?.email].map(text).filter((value): value is string => Boolean(value)),
    },
    vehicle: {
      plate: text(vehicle?.plate) ?? text(snapshot.plate),
      vin: text(vehicle?.vin) ?? text(snapshot.vin),
      label: [text(vehicle?.make) ?? text(snapshot.make), text(vehicle?.model) ?? text(snapshot.model), text(vehicle?.version)].filter(Boolean).join(" ") || null,
      colour: text(vehicle?.colour),
    },
    photos: media.map((item, index) => ({ displayKey: item.display?.storageKey ?? null, name: item.title || item.original?.originalName || `#${index + 1}`, category: item.category })),
  };
}

/** Test seam: called after the PDF is rendered and before the claim (concurrency tests). */
export const receptionSignHooks: { beforeClaim: null | (() => Promise<void>) } = { beforeClaim: null };

export async function signReceptionOnsite(params: { companyId: ObjectIdT; project: ReceptionProject; actor: ReceptionActor; input: ReceptionSignInput; now?: Date }): Promise<ReceptionResult<ReceptionView>> {
  await ConnectDb();
  const { companyId, project, actor, input } = params;
  const now = params.now ?? new Date();
  const report = await findReception(companyId, project._id);
  if (!report) return fail(404, "garage.reception.errors.notFound");
  if (report.status === "signed") return fail(409, "garage.reception.errors.signed");
  const signature = await parseSignatureDataUrl(input.signatureDataUrl);
  if (!signature.ok) return fail(400, "garage.reception.errors.invalidSignature", "signatureDataUrl");

  const context = await pdfContext(report);
  const pdf = await renderVehicleReceptionPdf({
    locale: actor.locale,
    reception: report,
    context,
    signature: { png: signature.png, signerName: input.signerName, signedAt: now, ip: actor.ip, userAgent: actor.userAgent },
  });
  const sha256 = createHash("sha256").update(pdf).digest("hex");
  const pdfKey = receptionStorageKey({ companyId, projectId: report.projectId, receptionId: report._id, file: "reception.pdf" });
  const signatureKey = receptionStorageKey({ companyId, projectId: report.projectId, receptionId: report._id, file: "signature.png" });

  if (receptionSignHooks.beforeClaim) await receptionSignHooks.beforeClaim();

  // THE claim: one winner; what is signed is exactly what was rendered (updatedAt unchanged since it was read).
  const claimed = await VehicleReception.findOneAndUpdate(
    { _id: report._id, companyId, status: "draft", updatedAt: report.updatedAt, pdfSha256: null },
    {
      $set: {
        status: "signed",
        "signature.signerName": input.signerName,
        "signature.signerEmail": input.signerEmail ?? null,
        "signature.signatureStorageKey": signatureKey,
        "signature.signedAt": now,
        "signature.collectedBy": oid(actor.userId),
        "signature.ip": actor.ip,
        "signature.userAgent": actor.userAgent?.slice(0, 500) ?? null,
        pdfStorageKey: pdfKey,
        pdfSha256: sha256,
        updatedBy: oid(actor.userId),
      },
    },
    { returnDocument: "after" }
  ).lean<ReceptionRow | null>();
  if (!claimed) {
    const current = await VehicleReception.findOne({ _id: report._id, companyId }).select("status").lean<{ status: ReceptionStatus } | null>();
    return fail(409, current?.status === "signed" ? "garage.reception.errors.signed" : "garage.reception.errors.changed");
  }

  try {
    const storage = getStorageDriver();
    await storage.putObject({ key: signatureKey, body: signature.png, contentType: "image/png" });
    await storage.putObject({ key: pdfKey, body: pdf, contentType: "application/pdf" });
  } catch (error) {
    // Nothing was signed if the PDF could not be stored: put the report back as a draft.
    await VehicleReception.updateOne({ _id: report._id, companyId, pdfSha256: sha256 }, { $set: { status: "draft", signature: report.signature ?? {}, pdfStorageKey: null, pdfSha256: null } });
    throw error;
  }

  const fileName = `reception-${context.project.number ?? String(report._id)}.pdf`.replace(/[^\w.-]+/g, "-");
  let documentId: ObjectIdT | null = null;
  try {
    const name = translate(actor.locale, "garage.reception.archiveName", { order: [context.project.number, context.vehicle.plate].filter(Boolean).join(" · ") }).slice(0, 200);
    const version = { version: 1, storageKey: pdfKey, fileName, mimeType: "application/pdf", size: pdf.length, sha256, uploadedBy: oid(actor.userId), uploadedAt: now, note: null };
    const doc = await DocumentModel.create({
      companyId,
      name,
      category: "report",
      supplierId: null,
      projectId: report.projectId,
      clientId: report.clientId,
      versions: [version],
      currentVersion: 1,
      tags: [],
      immutable: true,
      createdBy: oid(actor.userId),
      updatedBy: oid(actor.userId),
    });
    documentId = doc._id as ObjectIdT;
    await VehicleReception.updateOne({ _id: report._id, companyId, documentId: null }, { $set: { documentId } }, { timestamps: false });
    await recordAuditLog({ entityType: "document", entityId: String(doc._id), companyId: String(companyId), action: "created", performedBy: actor.userId, newValue: { name, category: "report", fileName, sha256, immutable: true, vehicleReceptionId: String(report._id) }, source: "system" });
  } catch (error) {
    console.error("[reception] archiving the signed PDF failed", error);
  }

  await afterSignature({ companyId, report: claimed, actor });
  await recordAuditLog({
    entityType: "vehicleReception",
    entityId: String(report._id),
    companyId: String(companyId),
    action: "approved",
    performedBy: actor.userId,
    fieldName: "sign_onsite",
    oldValue: { status: "draft" },
    newValue: { status: "signed", signerName: input.signerName, pdfSha256: sha256 },
    ipAddress: actor.ip,
  });
  emitActivityChanged({ userId: actor.userId, type: "updated" });
  return { success: true, data: serializeReception({ ...claimed, documentId }) };
}

/**
 * After the signature (never fails the signature): mileage on the vehicle (and on the order when it has none), the
 * order's arrival when empty, and the move from "scheduled" to "received" when the order waits there.
 */
async function afterSignature(params: { companyId: ObjectIdT; report: ReceptionRow; actor: ReceptionActor }) {
  const { companyId, report, actor } = params;
  try {
    const order = await Project.findOne({ _id: report.projectId, companyId }).select("workflowStep repairOrder vehicleId vehicleSnapshot.mileageKm").lean<{
      workflowStep?: string | null;
      vehicleId?: ObjectIdT | null;
      vehicleSnapshot?: { mileageKm?: number | null } | null;
      repairOrder?: { arrivalAt?: Date | null } | null;
    } | null>();
    if (!order) return;
    const set: Record<string, unknown> = {};
    if (report.vehicleId && report.mileageKm != null) {
      const link = await resolveVehicleLink({ companyId, clientId: report.clientId, vehicleId: String(report.vehicleId), mileageKm: report.mileageKm, source: { kind: "project", id: report.projectId } });
      // The order's vehicle details take the mileage read at reception (unless a higher reading is already there).
      const current = order.vehicleSnapshot?.mileageKm ?? null;
      if (link.success && String(order.vehicleId ?? "") === String(report.vehicleId) && (current == null || current < report.mileageKm)) {
        set["vehicleSnapshot.mileageKm"] = report.mileageKm;
      }
    }
    if (!order.repairOrder?.arrivalAt && report.arrivalAt) set["repairOrder.arrivalAt"] = report.arrivalAt;
    if (Object.keys(set).length > 0) {
      if (!order.repairOrder) {
        set.repairOrder = { priority: "normal", diagnosis: null, arrivalAt: report.arrivalAt ?? null, expectedCompletionAt: null, pickupAt: null, resourceId: null };
        delete set["repairOrder.arrivalAt"];
      }
      await Project.updateOne({ _id: report.projectId, companyId }, { $set: set });
    }
    // Garage QA report 18 Dec 2026 (G1): an order without a step yet (older than the workflow) is moved as well.
    if (!order.workflowStep || order.workflowStep === "scheduled") {
      const moved = await transitionRecord({
        companyId,
        entity: "project",
        recordId: String(report.projectId),
        to: "received",
        userId: actor.userId,
        role: actor.role,
        hasEditPermission: true,
        comment: translate(actor.locale, "garage.reception.transitionComment"),
        ipAddress: actor.ip,
      });
      if (!moved.success) console.warn("[reception] could not move the repair order to received", moved.message);
    }
  } catch (error) {
    console.error("[reception] after-signature updates failed", error);
  }
}

/** The signed PDF after its sha256 check (mismatch / missing → SecurityEvent + 500). */
export async function verifiedReceptionPdf(params: { companyId: ObjectIdT; projectId: ObjectIdT; actorUserId: string; ip: string | null }): Promise<ReceptionResult<{ row: ReceptionRow; key: string; fileName: string }>> {
  await ConnectDb();
  const row = await findReception(params.companyId, params.projectId);
  if (!row) return fail(404, "garage.reception.errors.notFound");
  if (row.status !== "signed" || !row.pdfStorageKey || !row.pdfSha256) return fail(409, "garage.reception.errors.notSigned");
  if (!(await getStorageDriver().exists(row.pdfStorageKey))) throw new StoredFileMissingError(row.pdfStorageKey);
  let actual: string | null = null;
  try {
    const stream = await getStorageDriver().getObjectStream(row.pdfStorageKey);
    const hash = createHash("sha256");
    for await (const chunk of stream) hash.update(chunk as Buffer);
    actual = hash.digest("hex");
  } catch {
    actual = null;
  }
  if (actual !== row.pdfSha256) {
    await recordSecurityEvent({ type: "pdf_hash_mismatch", companyId: String(row.companyId), entityType: "vehicleReception", entityId: String(row._id), performedBy: params.actorUserId, ipAddress: params.ip, details: { expected: row.pdfSha256, actual, missing: actual === null } });
    return fail(500, "garage.reception.errors.pdfIntegrity");
  }
  await recordAuditLog({ entityType: "vehicleReception", entityId: String(row._id), companyId: String(row.companyId), action: "downloaded", performedBy: params.actorUserId, fieldName: "pdf", ipAddress: params.ip });
  return { success: true, data: { row, key: row.pdfStorageKey, fileName: `reception-${String(row._id)}.pdf` } };
}
