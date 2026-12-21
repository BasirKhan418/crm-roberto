/**
 * Client spec 21 Dec 2026 §3.5 — « bon de chargement »: the site lead records what leaves the depot for a project
 * (consumption movements, stock out) or what comes back (return movements, stock in). All lines in ONE transaction:
 * either the whole slip is recorded or nothing (not enough stock on one line → the slip is refused, the depot stock
 * is unchanged). Quantities typed in packs (palettes, rolls…) are converted with the material's pack content.
 * Server-only.
 */
import mongoose from "mongoose";

import LoadingSlip, { type LoadingSlipDirection } from "@/db/models/LoadingSlip";
import Material from "@/db/models/Material";
import StockMovement from "@/db/models/StockMovement";
import User from "@/db/models/User";
import { recordAuditLog } from "@/db/repository/audit";
import { invalidateConstructionDashboard } from "@/lib/construction/dashboard-cache";
import { createI18nKey } from "@/lib/i18n/messages";
import { ledgerFailure, type HttpFailure } from "@/lib/materials/http";
import { inTransaction, isLedgerError, recordMovementInSession } from "@/lib/materials/stock-ledger";
import { notifyThresholdCrossings, type StockCrossing } from "@/lib/materials/threshold-alert";
import { roundQty } from "@/lib/money";
import type { CreateLoadingSlipInput } from "@/validators/loading-slip.schema";

type ObjectIdT = mongoose.Types.ObjectId;
type IdLike = string | ObjectIdT;
const oid = (value: IdLike): ObjectIdT => (typeof value === "string" ? new mongoose.Types.ObjectId(value) : value);

type MaterialRow = { _id: ObjectIdT; name: string; unit: string; packaging?: { label?: string | null; contentQty?: number | null } | null; stockOnHand?: number; stockReserved?: number };

export type LoadingSlipView = {
  _id: string;
  number: number;
  direction: LoadingSlipDirection;
  note: string | null;
  createdAt: string;
  createdBy: { _id: string; name: string } | null;
  lines: Array<{ materialId: string; name: string; unit: string; quantity: number; unitInput: "base" | "pack"; packCount: number | null }>;
};

/** What is on the project now per material: everything loaded for it minus what came back (≥ 0). */
export type OnSiteRow = { materialId: string; name: string; unit: string; quantity: number };

type SlipRow = {
  _id: ObjectIdT;
  number: number;
  direction: LoadingSlipDirection;
  note?: string | null;
  createdAt: Date;
  createdBy: ObjectIdT;
  lines: Array<{ materialId: ObjectIdT; name: string; unit?: string; quantity: number; unitInput?: "base" | "pack"; packCount?: number | null }>;
};

function view(row: SlipRow, users: Map<string, string>): LoadingSlipView {
  return {
    _id: String(row._id),
    number: row.number,
    direction: row.direction,
    note: row.note ?? null,
    createdAt: new Date(row.createdAt).toISOString(),
    createdBy: users.has(String(row.createdBy)) ? { _id: String(row.createdBy), name: users.get(String(row.createdBy)) ?? "" } : null,
    lines: row.lines.map((line) => ({ materialId: String(line.materialId), name: line.name, unit: line.unit ?? "", quantity: line.quantity, unitInput: line.unitInput ?? "base", packCount: line.packCount ?? null })),
  };
}

async function namesOf(ids: ObjectIdT[]): Promise<Map<string, string>> {
  if (ids.length === 0) return new Map();
  const rows = await User.find({ _id: { $in: ids } }).select("name").lean<Array<{ _id: ObjectIdT; name?: string }>>();
  return new Map(rows.map((row) => [String(row._id), row.name ?? ""]));
}

export async function listLoadingSlips(companyIdLike: IdLike, projectIdLike: IdLike): Promise<{ items: LoadingSlipView[]; onSite: OnSiteRow[] }> {
  const companyId = oid(companyIdLike);
  const projectId = oid(projectIdLike);
  const rows = await LoadingSlip.find({ companyId, projectId }).sort({ createdAt: -1, _id: -1 }).limit(100).lean<SlipRow[]>();
  const users = await namesOf([...new Set(rows.map((row) => String(row.createdBy)))].map(oid));
  // On site = what the slips took out minus what they brought back (from all slips of the project, not only the 100 shown).
  const net = await LoadingSlip.aggregate<{ _id: ObjectIdT; name: string; unit: string; quantity: number }>([
    { $match: { companyId, projectId } },
    { $unwind: "$lines" },
    { $group: { _id: "$lines.materialId", name: { $last: "$lines.name" }, unit: { $last: "$lines.unit" }, quantity: { $sum: { $cond: [{ $eq: ["$direction", "out"] }, "$lines.quantity", { $multiply: ["$lines.quantity", -1] }] } } } },
  ]);
  return {
    items: rows.map((row) => view(row, users)),
    onSite: net
      .map((row) => ({ materialId: String(row._id), name: row.name, unit: row.unit ?? "", quantity: roundQty(Math.max(0, row.quantity)) }))
      .filter((row) => row.quantity > 0)
      .sort((a, b) => a.name.localeCompare(b.name, "fr")),
  };
}

export type CreateLoadingSlipResult = { success: true; item: LoadingSlipView } | HttpFailure;

export async function createLoadingSlip(params: { companyId: IdLike; projectId: IdLike; actorId: string; input: CreateLoadingSlipInput; ipAddress?: string | null }): Promise<CreateLoadingSlipResult> {
  const companyId = oid(params.companyId);
  const projectId = oid(params.projectId);
  const ids = [...new Set(params.input.lines.map((line) => line.materialId))];
  if (ids.length !== params.input.lines.length) return { success: false, status: 400, message: createI18nKey("loadingSlips.validation.duplicateMaterial"), field: "lines" };
  const materials = await Material.find({ _id: { $in: ids.map(oid) }, companyId, deletedAt: null }).select("name unit packaging stockOnHand stockReserved").lean<MaterialRow[]>();
  const byId = new Map(materials.map((row) => [String(row._id), row]));
  const lines: Array<{ material: MaterialRow; quantity: number; unitInput: "base" | "pack"; packCount: number | null }> = [];
  for (const [index, line] of params.input.lines.entries()) {
    const material = byId.get(line.materialId);
    if (!material) return { success: false, status: 404, message: createI18nKey("materials.notFound"), field: `lines.${index}.materialId` };
    if (line.unitInput === "pack") {
      const content = material.packaging?.contentQty ?? 0;
      if (!(content > 0)) return { success: false, status: 400, message: createI18nKey("loadingSlips.validation.noPack"), field: `lines.${index}.unitInput` };
      lines.push({ material, quantity: roundQty(line.quantity * content), unitInput: "pack", packCount: line.quantity });
    } else {
      lines.push({ material, quantity: line.quantity, unitInput: "base", packCount: null });
    }
  }
  // A return can only bring back what the slips took to this project.
  if (params.input.direction === "return") {
    const { onSite } = await listLoadingSlips(companyId, projectId);
    const available = new Map(onSite.map((row) => [row.materialId, row.quantity]));
    for (const [index, line] of lines.entries()) {
      if (line.quantity > (available.get(String(line.material._id)) ?? 0)) {
        return { success: false, status: 409, message: createI18nKey("loadingSlips.validation.returnTooMuch"), field: `lines.${index}.quantity` };
      }
    }
  }

  const slipId = new mongoose.Types.ObjectId();
  const type = params.input.direction === "out" ? "consumption" : "return";
  const note = params.input.note?.trim() || null;
  let slip: SlipRow;
  const crossings: StockCrossing[] = [];
  try {
    slip = await inTransaction(async (session) => {
      crossings.length = 0;
      const last = await LoadingSlip.findOne({ companyId }).sort({ number: -1 }).select("number").session(session).lean<{ number: number } | null>();
      const stored: Array<SlipRow["lines"][number] & { movementId: ObjectIdT }> = [];
      for (const [index, line] of lines.entries()) {
        const recorded = await recordMovementInSession(session, {
          companyId,
          materialId: line.material._id,
          type,
          quantity: line.quantity,
          projectId,
          note: note ? `BC ${(last?.number ?? 0) + 1} · ${note}`.slice(0, 500) : `BC ${(last?.number ?? 0) + 1}`,
          userId: params.actorId,
          idempotencyKey: `loading-slip:${slipId}:${index}`,
        });
        crossings.push({ materialId: line.material._id, before: recorded.before, after: recorded.stock });
        stored.push({ materialId: line.material._id, name: line.material.name, unit: line.material.unit, quantity: line.quantity, unitInput: line.unitInput, packCount: line.packCount, movementId: recorded.movement._id });
      }
      const [created] = await LoadingSlip.create(
        [{ _id: slipId, companyId, projectId, number: (last?.number ?? 0) + 1, direction: params.input.direction, lines: stored, note, createdBy: oid(params.actorId) }],
        { session }
      );
      return created.toObject() as unknown as SlipRow;
    });
  } catch (error) {
    if (isLedgerError(error)) {
      const failure = ledgerFailure(error);
      // Name the line whose stock is short (the client reads which product is missing).
      if (error.code === "INSUFFICIENT_AVAILABLE") {
        const short = lines.findIndex((line) => line.quantity > roundQty((line.material.stockOnHand ?? 0) - (line.material.stockReserved ?? 0)));
        if (short >= 0) {
          const material = lines[short].material;
          return {
            success: false,
            status: 409,
            message: createI18nKey("loadingSlips.validation.notEnoughStock", { name: material.name, available: roundQty((material.stockOnHand ?? 0) - (material.stockReserved ?? 0)), unit: material.unit }),
            field: `lines.${short}.quantity`,
          };
        }
      }
      return failure;
    }
    if ((error as { code?: number })?.code === 11000) return { success: false, status: 409, message: createI18nKey("loadingSlips.conflict") };
    throw error;
  }
  await invalidateConstructionDashboard(companyId);
  // Client spec 21 Dec 2026 §5.2: a loading slip that takes an article under its minimum alerts the managers.
  await notifyThresholdCrossings(companyId, crossings);
  await recordAuditLog({
    companyId: String(companyId),
    performedBy: params.actorId,
    action: "created",
    entityType: "project",
    entityId: String(projectId),
    fieldName: "loadingSlip",
    newValue: `${params.input.direction} #${slip.number} (${lines.length})`,
    ipAddress: params.ipAddress ?? null,
  }).catch(() => undefined);
  const users = await namesOf([oid(params.actorId)]);
  return { success: true, item: view(slip, users) };
}

/** Movements written by a slip (tests / support). */
export async function loadingSlipMovements(companyId: IdLike, slipId: IdLike) {
  return StockMovement.find({ companyId: oid(companyId), idempotencyKey: { $regex: `^loading-slip:${String(slipId)}:` } }).lean();
}
