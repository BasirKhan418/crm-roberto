/**
 * Client spec 21 Dec 2026 §3.5 — « bon de chargement »: the site lead records what leaves the depot for a project
 * (consumption movements, stock out) or what comes back (return movements, stock in). All lines in ONE transaction:
 * either the whole slip is recorded or nothing (not enough stock on one line → the slip is refused, the depot stock
 * is unchanged). Quantities typed in packs (palettes, rolls…) are converted with the material's pack content.
 * Server-only.
 */
import mongoose, { type ClientSession } from "mongoose";

import LoadingSlip, { type LoadingSlipDirection } from "@/db/models/LoadingSlip";
import Material from "@/db/models/Material";
import MaterialRequirement from "@/db/models/MaterialRequirement";
import StockMovement from "@/db/models/StockMovement";
import User from "@/db/models/User";
import { recordAuditLog } from "@/db/repository/audit";
import { LOADING_SLIP_KEY, projectMaterialFlows, returnLayers } from "@/db/repository/project-material-flow";
import { invalidateConstructionDashboard } from "@/lib/construction/dashboard-cache";
import { createI18nKey } from "@/lib/i18n/messages";
import { ledgerFailure, type HttpFailure } from "@/lib/materials/http";
import type { MaterialRequirementStatus } from "@/lib/materials/constants";
import { takeFromLayers } from "@/lib/materials/project-flow";
import { deriveRequirementStatus, inTransaction, isLedgerError, recordMovementInSession, remainingNeed, type RecordMovementInput, type RequirementQuantities } from "@/lib/materials/stock-ledger";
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

/** What is on the project now per material: loaded or delivered there, minus what came back or was used. */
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
  // Client report 24 Dec 2026 P1-09: on site = loaded at the depot + delivered there by the suppliers − returned − used,
  // the same figures as « Matériaux » and « Contrôle matériel ».
  const flows = [...(await projectMaterialFlows({ companyId, projectId }))].filter(([, flow]) => flow.onSite > 0);
  const materials = flows.length ? await Material.find({ _id: { $in: flows.map(([id]) => oid(id)) }, companyId }).select("name unit").lean<Array<{ _id: ObjectIdT; name: string; unit?: string }>>() : [];
  const labels = new Map(materials.map((row) => [String(row._id), row]));
  return {
    items: rows.map((row) => view(row, users)),
    onSite: flows
      .map(([materialId, flow]) => ({ materialId, name: labels.get(materialId)?.name ?? "", unit: labels.get(materialId)?.unit ?? "", quantity: flow.onSite }))
      .sort((a, b) => a.name.localeCompare(b.name, "fr")),
  };
}

class ReturnTooMuch extends Error {
  constructor(readonly index: number) {
    super("return too much");
  }
}

type Part = Pick<RecordMovementInput, "type" | "quantity" | "requirementId" | "unitCostExclTax" | "origin">;
type NeedRow = { _id: ObjectIdT; requiredQty: number; reservedQty?: number; consumedQty?: number; siteQty?: number; status: MaterialRequirementStatus };
type PartParams = { session: ClientSession; companyId: ObjectIdT; projectId: ObjectIdT; materialId: ObjectIdT; quantity: number };

const needsOf = (params: PartParams) =>
  MaterialRequirement.find({ companyId: params.companyId, projectId: params.projectId, materialId: params.materialId, deletedAt: null, status: { $ne: "cancelled" } })
    .sort({ createdAt: 1, _id: 1 })
    .session(params.session)
    .lean<NeedRow[]>();

/** What leaves the depot serves the needs of the project first (their reservation, then what they still miss). */
async function loadParts(params: PartParams): Promise<Part[]> {
  const parts: Part[] = [];
  let left = params.quantity;
  for (const need of await needsOf(params)) {
    const wanted = roundQty((need.reservedQty ?? 0) + remainingNeed({ requiredQty: need.requiredQty, reservedQty: need.reservedQty ?? 0, consumedQty: need.consumedQty ?? 0, siteQty: need.siteQty ?? 0 }));
    const quantity = roundQty(Math.min(left, wanted));
    if (quantity <= 0) continue;
    parts.push({ type: "consumption", quantity, requirementId: need._id });
    left = roundQty(left - quantity);
  }
  if (left > 0) parts.push({ type: "consumption", quantity: left });
  return parts;
}

/**
 * What comes back: first what was loaded at the depot, then what the suppliers delivered on site, each at the price
 * the project paid (P1-10). null when the site does not hold that much.
 */
async function returnParts(params: PartParams): Promise<Part[] | null> {
  const flow = (await projectMaterialFlows({ companyId: params.companyId, projectId: params.projectId, materialIds: [params.materialId], session: params.session })).get(String(params.materialId));
  if (!flow || params.quantity > flow.onSite) return null;
  const layers = await returnLayers(params);
  const fromDepot = roundQty(Math.min(params.quantity, flow.fromDepot));
  const parts: Part[] = [];
  // The needs served by the loads get their quantity back.
  const served = await StockMovement.aggregate<{ _id: ObjectIdT; quantity: number }>([
    { $match: { companyId: params.companyId, projectId: params.projectId, materialId: params.materialId, requirementId: { $ne: null }, idempotencyKey: LOADING_SLIP_KEY } },
    { $group: { _id: "$requirementId", quantity: { $sum: { $cond: [{ $eq: ["$type", "return"] }, { $multiply: ["$quantity", -1] }, "$quantity"] } } } },
  ]).session(params.session);
  const needs = new Map((await needsOf(params)).map((need) => [String(need._id), need.consumedQty ?? 0]));
  const open = served.map((row) => ({ id: row._id, left: roundQty(Math.min(row.quantity, needs.get(String(row._id)) ?? 0)) })).filter((row) => row.left > 0);
  for (const layer of takeFromLayers(layers.depot, fromDepot)) {
    let left = layer.quantity;
    while (left > 0) {
      const need = open.find((row) => row.left > 0);
      const quantity = need ? roundQty(Math.min(left, need.left)) : left;
      parts.push({ type: "return", quantity, unitCostExclTax: layer.unitCost, origin: "depot", ...(need ? { requirementId: need.id } : {}) });
      if (need) need.left = roundQty(need.left - quantity);
      left = roundQty(left - quantity);
    }
  }
  const fromSite = roundQty(params.quantity - fromDepot);
  if (fromSite > 0) for (const layer of takeFromLayers(layers.site, fromSite)) parts.push({ type: "return", quantity: layer.quantity, unitCostExclTax: layer.unitCost, origin: "site" });
  return parts;
}

/** Goods delivered on site for a need and taken back to the depot no longer cover it. */
async function giveBackSiteQuantity(session: ClientSession, params: { companyId: ObjectIdT; projectId: ObjectIdT; materialId: ObjectIdT; quantity: number }): Promise<void> {
  let left = roundQty(params.quantity);
  if (left <= 0) return;
  const rows = await MaterialRequirement.find({ companyId: params.companyId, projectId: params.projectId, materialId: params.materialId, deletedAt: null, siteQty: { $gt: 0 } })
    .session(session)
    .lean<Array<RequirementQuantities & { _id: ObjectIdT }>>();
  for (const row of rows) {
    const part = roundQty(Math.min(left, row.siteQty ?? 0));
    if (part <= 0) break;
    const siteQty = roundQty((row.siteQty ?? 0) - part);
    await MaterialRequirement.updateOne({ _id: row._id, companyId: params.companyId }, { $set: { siteQty, status: deriveRequirementStatus({ ...row, siteQty }) } }, { session });
    left = roundQty(left - part);
  }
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
  const slipId = new mongoose.Types.ObjectId();
  const note = params.input.note?.trim() || null;
  let slip: SlipRow;
  const crossings: StockCrossing[] = [];
  try {
    slip = await inTransaction(async (session) => {
      crossings.length = 0;
      const last = await LoadingSlip.findOne({ companyId }).sort({ number: -1 }).select("number").session(session).lean<{ number: number } | null>();
      const stored: Array<SlipRow["lines"][number] & { movementId: ObjectIdT }> = [];
      const movementNote = note ? `BC ${(last?.number ?? 0) + 1} · ${note}`.slice(0, 500) : `BC ${(last?.number ?? 0) + 1}`;
      for (const [index, line] of lines.entries()) {
        const parts =
          params.input.direction === "out"
            ? await loadParts({ session, companyId, projectId, materialId: line.material._id, quantity: line.quantity })
            : await returnParts({ session, companyId, projectId, materialId: line.material._id, quantity: line.quantity });
        if (!parts) throw new ReturnTooMuch(index);
        let movementId: ObjectIdT | null = null;
        for (const [position, part] of parts.entries()) {
          const recorded = await recordMovementInSession(session, {
            companyId,
            materialId: line.material._id,
            projectId,
            ...part,
            note: movementNote,
            userId: params.actorId,
            // The first movement of a line keeps the key slips always had.
            idempotencyKey: `loading-slip:${slipId}:${index}${position > 0 ? `:${position}` : ""}`,
          });
          crossings.push({ materialId: line.material._id, before: recorded.before, after: recorded.stock });
          movementId ??= recorded.movement._id;
        }
        if (params.input.direction === "return") await giveBackSiteQuantity(session, { companyId, projectId, materialId: line.material._id, quantity: parts.filter((part) => part.origin === "site").reduce((sum, part) => sum + part.quantity, 0) });
        stored.push({ materialId: line.material._id, name: line.material.name, unit: line.material.unit, quantity: line.quantity, unitInput: line.unitInput, packCount: line.packCount, movementId: movementId as ObjectIdT });
      }
      const [created] = await LoadingSlip.create(
        [{ _id: slipId, companyId, projectId, number: (last?.number ?? 0) + 1, direction: params.input.direction, lines: stored, note, createdBy: oid(params.actorId) }],
        { session }
      );
      return created.toObject() as unknown as SlipRow;
    });
  } catch (error) {
    if (error instanceof ReturnTooMuch) return { success: false, status: 409, message: createI18nKey("loadingSlips.validation.returnTooMuch"), field: `lines.${error.index}.quantity` };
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
