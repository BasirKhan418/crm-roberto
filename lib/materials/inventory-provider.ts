/**
 * M06/B2 (M06 §4.4): inventory provider seam for ANCORA readiness. Business code (requirements, purchase orders)
 * talks to the ledger; an external stock system plugs in here later without touching it. Only the native "roby"
 * provider (lib/materials/stock-ledger.ts) exists. INVENTORY_PROVIDER selects it ("roby" when unset); "ancora"
 * throws InventoryProviderNotImplementedError with a clear message (docs/milestones/notes/ancora-medivoice-assessment.md).
 */
import mongoose from "mongoose";

import ConnectDb from "@/db/connectDb";
import Material from "@/db/models/Material";
import { recordMovement, type RecordedMovement } from "@/lib/materials/stock-ledger";
import { roundQty } from "@/lib/money";

export const INVENTORY_PROVIDER_NAMES = ["roby", "ancora"] as const;
export type InventoryProviderName = (typeof INVENTORY_PROVIDER_NAMES)[number];

export type Availability = { onHand: number; reserved: number; available: number };

type Actor = { companyId: string; userId: string; idempotencyKey?: string | null; note?: string | null };

export interface InventoryProvider {
  name: InventoryProviderName;
  /** Stock per material id of the company (unknown / other company's ids are absent from the result). */
  getAvailability(companyId: string, materialIds: string[]): Promise<Record<string, Availability>>;
  reserve(input: Actor & { materialId: string; requirementId: string; quantity: number }): Promise<RecordedMovement>;
  release(input: Actor & { materialId: string; requirementId: string; quantity: number }): Promise<RecordedMovement>;
  recordReceipt(
    input: Actor & { materialId: string; quantity: number; unitCostExclTax?: number | null; requirementId?: string | null; purchaseOrderId?: string | null; purchaseOrderLineId?: string | null }
  ): Promise<RecordedMovement>;
  recordConsumption(input: Actor & { materialId: string; quantity: number; projectId?: string | null; requirementId?: string | null }): Promise<RecordedMovement>;
}

export class InventoryProviderNotImplementedError extends Error {
  constructor(name: string) {
    super(`Inventory provider "${name}" is not implemented. Set INVENTORY_PROVIDER=roby (see docs/milestones/notes/ancora-medivoice-assessment.md).`);
    this.name = "InventoryProviderNotImplementedError";
  }
}

const isId = (value: string) => /^[a-f0-9]{24}$/i.test(value);

/** Native provider: the ROBY stock ledger (transactional, derived caches). */
export const robyInventoryProvider: InventoryProvider = {
  name: "roby",
  async getAvailability(companyId, materialIds) {
    const ids = [...new Set(materialIds)].filter(isId);
    if (!isId(companyId) || ids.length === 0) return {};
    await ConnectDb();
    const rows = await Material.find({ companyId: new mongoose.Types.ObjectId(companyId), _id: { $in: ids.map((id) => new mongoose.Types.ObjectId(id)) }, deletedAt: null })
      .select("_id stockOnHand stockReserved")
      .lean<Array<{ _id: mongoose.Types.ObjectId; stockOnHand?: number; stockReserved?: number }>>();
    const result: Record<string, Availability> = {};
    for (const row of rows) {
      const onHand = row.stockOnHand ?? 0;
      const reserved = row.stockReserved ?? 0;
      result[String(row._id)] = { onHand, reserved, available: roundQty(onHand - reserved) };
    }
    return result;
  },
  reserve(input) {
    return recordMovement({ ...input, type: "reservation" });
  },
  release(input) {
    return recordMovement({ ...input, type: "release" });
  },
  recordReceipt(input) {
    return recordMovement({ ...input, type: "receipt" });
  },
  recordConsumption(input) {
    return recordMovement({ ...input, type: "consumption" });
  },
};

/** Reads INVENTORY_PROVIDER at call time (never at import time). Unknown values fail loudly. */
export function getInventoryProvider(name: string = process.env.INVENTORY_PROVIDER || "roby"): InventoryProvider {
  const normalized = name.trim().toLowerCase();
  if (normalized === "roby") return robyInventoryProvider;
  throw new InventoryProviderNotImplementedError(normalized || name);
}
