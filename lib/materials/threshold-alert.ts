/**
 * Client spec 21 Dec 2026 §5.2: when a stock movement takes an article UNDER its minimum (available stock before ≥
 * minimum, after < minimum), the managers of the materials module (administrators included) get a notification
 * « Stock sous le seuil minimum » with the stock in packs and a link to the materials list (red badge + « Commander »
 * / « Demander un prix » there). Only the crossing notifies: staying under the minimum does not repeat it.
 * Called after the commit (auditMovement, loading slips). Never throws.
 */
import mongoose from "mongoose";

import Company from "@/db/models/Company";
import Material from "@/db/models/Material";
import { translate } from "@/lib/i18n/messages";
import { formatPackBreakdown, hasPack, packsText, quantityWithUnit, suggestedRefill } from "@/lib/materials/packs";
import { notifyUsers } from "@/lib/notifications/notify";
import { managerIdsFor } from "@/lib/notifications/recipients";

type IdLike = string | mongoose.Types.ObjectId;
type StockState = { onHand: number; reserved: number };

export type StockCrossing = { materialId: IdLike; before: StockState; after: StockState };

const available = (state: StockState) => Math.round((state.onHand - state.reserved) * 1000) / 1000;

export async function notifyThresholdCrossings(companyIdLike: IdLike, crossings: StockCrossing[]): Promise<number> {
  try {
    const candidates = crossings.filter((entry) => available(entry.after) < available(entry.before));
    if (candidates.length === 0) return 0;
    const companyId = typeof companyIdLike === "string" ? new mongoose.Types.ObjectId(companyIdLike) : companyIdLike;
    const ids = [...new Set(candidates.map((entry) => String(entry.materialId)))].map((id) => new mongoose.Types.ObjectId(id));
    const materials = await Material.find({ _id: { $in: ids }, companyId, deletedAt: null })
      .select("_id name unit reorderLevel packaging")
      .lean<Array<{ _id: mongoose.Types.ObjectId; name: string; unit: string; reorderLevel?: number; packaging?: { label: string; contentQty: number } | null }>>();
    const byId = new Map(materials.map((row) => [String(row._id), row]));
    let managers: string[] | null = null;
    let notified = 0;
    for (const entry of candidates) {
      const material = byId.get(String(entry.materialId));
      const level = material?.reorderLevel ?? 0;
      if (!material || !(level > 0)) continue;
      const before = available(entry.before);
      const after = available(entry.after);
      if (!(before >= level && after < level)) continue;
      if (managers === null) {
        const company = await Company.findOne({ _id: companyId }).select("featureFlags").lean<{ featureFlags?: unknown } | null>();
        managers = await managerIdsFor(companyId, "materials", company?.featureFlags as never);
      }
      if (managers.length === 0) return notified;
      const packaging = material.packaging ?? null;
      const refill = suggestedRefill({ available: after, reorderLevel: level, packaging });
      const link = `/materials?lowStock=true&material=${String(material._id)}`;
      await notifyUsers({
        companyId,
        userIds: managers,
        type: "stock_below_threshold",
        entityType: "material",
        entityId: material._id,
        entityName: material.name,
        metadata: { link, available: after, reorderLevel: level, suggested: refill },
        link,
        title: (locale) => translate(locale, "purchasing.threshold.title", { name: material.name }),
        message: (locale) =>
          translate(locale, "purchasing.threshold.message", {
            name: material.name,
            stock: formatPackBreakdown(after, material.unit, packaging, locale),
            minimum: quantityWithUnit(level, material.unit, locale),
            suggested: hasPack(packaging) ? `${packsText(Math.round(refill / packaging.contentQty), packaging, locale)} (${quantityWithUnit(refill, material.unit, locale)})` : quantityWithUnit(refill, material.unit, locale),
          }),
        push: true,
      });
      notified += 1;
    }
    return notified;
  } catch (error) {
    console.error("[stock-threshold] notification failed", error);
    return 0;
  }
}
