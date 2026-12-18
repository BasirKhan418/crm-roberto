/**
 * Garage sector: the vehicle of a quote, an invoice or a repair order, resolved in the route BEFORE the document is
 * written (a vehicle of another client, or an archived / unknown one, answers 400 and nothing is saved).
 *
 * - `vehicleId` absent from the request → the document keeps its vehicle (`unchanged`), except when the client
 *   changes: a vehicle of the previous client is then removed.
 * - `vehicleId: null` → no vehicle.
 * - `vehicleMileageKm` → mileage read for this document (kept in the snapshot, and on the vehicle when newer).
 */
import mongoose from "mongoose";
import { NextResponse } from "next/server";

import ConnectDb from "@/db/connectDb";
import Project from "@/db/models/Project";
import { resolveVehicleLink, type VehicleLink } from "@/db/repository/vehicle";
import { createI18nKey } from "@/lib/i18n/messages";
import { failureResponse } from "@/lib/projects/http";

/** Statuses of a repair order still open for new documents (same set as the workshop board). */
const OPEN_ORDER_STATUSES = ["draft", "planned", "in_progress", "on_hold"];

type Input = { vehicleId?: string | null; vehicleMileageKm?: number | null };

export type DocumentVehicle = { kind: "unchanged" } | { kind: "set"; link: VehicleLink };

/** Strips the vehicle keys from a validated payload (the repositories never see them). */
export function withoutVehicleKeys<T extends Input>(payload: T): Omit<T, "vehicleId" | "vehicleMileageKm"> {
  const { vehicleId: _vehicleId, vehicleMileageKm: _mileage, ...rest } = payload;
  void _vehicleId;
  void _mileage;
  return rest;
}

export async function documentVehicle(params: {
  companyId: mongoose.Types.ObjectId;
  clientId: string | mongoose.Types.ObjectId;
  input: Input;
  /** The document's current vehicle and client (updates). */
  current?: { vehicleId?: mongoose.Types.ObjectId | string | null; clientId?: mongoose.Types.ObjectId | string | null; mileageKm?: number | null } | null;
  source: { kind: "quote" | "invoice" | "project"; id?: mongoose.Types.ObjectId | string | null };
}): Promise<{ ok: true; value: DocumentVehicle } | { ok: false; response: NextResponse }> {
  const { input, current } = params;
  const clientChanged = Boolean(current?.clientId) && String(current?.clientId) !== String(params.clientId);
  let vehicleId: string | null | undefined = input.vehicleId;
  if (vehicleId === undefined) {
    if (!current) return { ok: true, value: { kind: "set", link: { vehicleId: null, vehicleSnapshot: null } } };
    if (clientChanged && current.vehicleId) return { ok: true, value: { kind: "set", link: { vehicleId: null, vehicleSnapshot: null } } };
    if (input.vehicleMileageKm === undefined || !current.vehicleId) return { ok: true, value: { kind: "unchanged" } };
    vehicleId = String(current.vehicleId);
  }
  const result = await resolveVehicleLink({
    companyId: params.companyId,
    clientId: params.clientId,
    vehicleId,
    mileageKm: input.vehicleMileageKm === undefined && current?.vehicleId && String(current.vehicleId) === vehicleId ? current.mileageKm ?? null : input.vehicleMileageKm ?? null,
    source: params.source,
  });
  if (!result.success) return { ok: false, response: failureResponse(result) };
  return { ok: true, value: { kind: "set", link: result.data } };
}

/** The $set of a resolved vehicle (empty when unchanged). */
export function vehicleSet(value: DocumentVehicle): Record<string, unknown> {
  return value.kind === "set" ? { vehicleId: value.link.vehicleId, vehicleSnapshot: value.link.vehicleSnapshot } : {};
}

/**
 * The repair order (project) a new quote / invoice belongs to: a non-deleted project of the company and of the same
 * client (400 projects.linkOtherClient / projects.linkNotFound otherwise).
 */
export async function documentProject(params: {
  companyId: mongoose.Types.ObjectId;
  clientId: string | mongoose.Types.ObjectId;
  projectId: string | null | undefined;
  /**
   * Garage report 18 Dec 2026 (G4): the vehicle of the new document. Without a repair order in the request, the
   * document joins the vehicle's repair order when this client's vehicle has exactly ONE open order (a quote made
   * from the vehicle page lands in its file). Several or none: nothing is guessed.
   */
  vehicleId?: string | null;
}): Promise<{ ok: true; projectId: mongoose.Types.ObjectId | null } | { ok: false; response: NextResponse }> {
  if (!params.projectId) {
    if (!params.vehicleId || !mongoose.Types.ObjectId.isValid(params.vehicleId)) return { ok: true, projectId: null };
    await ConnectDb();
    const open = await Project.find({
      companyId: params.companyId,
      clientId: new mongoose.Types.ObjectId(String(params.clientId)),
      vehicleId: new mongoose.Types.ObjectId(params.vehicleId),
      deletedAt: null,
      status: { $in: OPEN_ORDER_STATUSES },
    })
      .select("_id")
      .limit(2)
      .lean<Array<{ _id: mongoose.Types.ObjectId }>>();
    return { ok: true, projectId: open.length === 1 ? open[0]._id : null };
  }
  await ConnectDb();
  const project = await Project.findOne({ _id: new mongoose.Types.ObjectId(params.projectId), companyId: params.companyId, deletedAt: null })
    .select("_id clientId")
    .lean<{ _id: mongoose.Types.ObjectId; clientId: mongoose.Types.ObjectId } | null>();
  if (!project) return { ok: false, response: failureResponse({ status: 400, message: createI18nKey("projects.linkNotFound"), field: "projectId" }) };
  if (String(project.clientId) !== String(params.clientId)) {
    return { ok: false, response: failureResponse({ status: 400, message: createI18nKey("projects.linkOtherClient"), field: "projectId" }) };
  }
  return { ok: true, projectId: project._id };
}
