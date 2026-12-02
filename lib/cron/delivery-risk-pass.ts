/**
 * M06/B4: delivery-risk pass (cron /api/cron/delivery-risks, every 2 hours from cron/reminders-scheduler.js, M06-D2).
 * For every active company with the construction feature, every live order still expected (approved / sent / partially
 * received) or closed short: flags overdue / needed_before_expected / short_delivery (lib/materials/overview.ts) and
 * stores them on PurchaseOrder.riskFlags. NEW flags (not yet in notifiedRiskFlags) are claimed atomically
 * ($addToSet guarded by $nin) and announced once ("delivery_risk") to the administrators / managers who may view
 * purchase orders. Running the pass twice never notifies twice (per order and flag). Redis-optional lock.
 */
import mongoose from "mongoose";

import ConnectDb from "@/db/connectDb";
import Company from "@/db/models/Company";
import MaterialRequirement from "@/db/models/MaterialRequirement";
import PurchaseOrder from "@/db/models/PurchaseOrder";
import Supplier from "@/db/models/Supplier";
import User from "@/db/models/User";
import { normalizeCompanyFeatureFlags, type CompanyFeatureFlags } from "@/lib/company-features";
import { withOptionalLock } from "@/lib/cron/optional-lock";
import { translate } from "@/lib/i18n/messages";
import type { PurchaseOrderRiskFlag, PurchaseOrderStatus } from "@/lib/materials/constants";
import { computePurchaseOrderRiskFlags } from "@/lib/materials/overview";
import { notifyUsers } from "@/lib/notifications/notify";
import { getEffectiveModulePermissions } from "@/lib/role-matrix";

type ObjectIdT = mongoose.Types.ObjectId;

export const DELIVERY_RISK_LOCK_KEY = "cron:delivery-risks";
const LOCK_TTL_SECONDS = 300;
const WATCHED_STATUSES: PurchaseOrderStatus[] = ["approved", "sent", "partially_received"];
const MANAGER_ROLES = ["administrator", "manager"] as const;

type OrderRow = {
  _id: ObjectIdT;
  companyId: ObjectIdT;
  number: string;
  supplierId: ObjectIdT;
  status: PurchaseOrderStatus;
  expectedDeliveryDate?: Date | null;
  riskFlags?: PurchaseOrderRiskFlag[];
  notifiedRiskFlags?: PurchaseOrderRiskFlag[];
  lines: Array<{ requirementId?: ObjectIdT | null }>;
};

export type DeliveryRiskTotals = { companies: number; orders: number; flagged: number; notified: number };

/** Administrators / managers of the company whose effective purchaseOrders right includes view. */
export async function deliveryRiskRecipients(companyId: ObjectIdT, featureFlags?: CompanyFeatureFlags): Promise<string[]> {
  const roles: string[] = [];
  for (const role of MANAGER_ROLES) {
    const permissions = await getEffectiveModulePermissions({ companyId: String(companyId), role, moduleKey: "purchaseOrders", featureFlags });
    if (permissions.canView) roles.push(role);
  }
  if (roles.length === 0) return [];
  const rows = await User.find({ companyId, role: { $in: roles }, account_status: { $ne: "suspended" }, accessRevokedAt: null, invitationStatus: { $ne: "revoked" } })
    .select("_id")
    .limit(500)
    .lean<Array<{ _id: ObjectIdT }>>();
  return rows.map((row) => String(row._id));
}

async function flagOrders(companyId: ObjectIdT, orders: OrderRow[], now: Date, featureFlags: CompanyFeatureFlags | undefined, totals: DeliveryRiskTotals): Promise<void> {
  if (orders.length === 0) return;
  const requirementIds = [...new Set(orders.flatMap((order) => order.lines.map((line) => (line.requirementId ? String(line.requirementId) : ""))).filter(Boolean))].map(
    (id) => new mongoose.Types.ObjectId(id)
  );
  const neededBy = new Map(
    (requirementIds.length
      ? await MaterialRequirement.find({ _id: { $in: requirementIds }, companyId, deletedAt: null }).select("_id neededBy").lean<Array<{ _id: ObjectIdT; neededBy?: Date | null }>>()
      : []
    ).map((row) => [String(row._id), row.neededBy ?? null])
  );
  let recipients: string[] | null = null;
  for (const order of orders) {
    totals.orders += 1;
    const flags = computePurchaseOrderRiskFlags({
      status: order.status,
      expectedDeliveryDate: order.expectedDeliveryDate,
      neededBy: order.lines.map((line) => (line.requirementId ? neededBy.get(String(line.requirementId)) : null)),
      current: order.riskFlags,
      now,
    });
    if (flags.length) totals.flagged += 1;
    const fresh = flags.filter((flag) => !(order.notifiedRiskFlags ?? []).includes(flag));
    const unchanged = flags.length === (order.riskFlags ?? []).length && flags.every((flag) => (order.riskFlags ?? []).includes(flag));
    if (fresh.length === 0) {
      if (!unchanged) await PurchaseOrder.updateOne({ _id: order._id, companyId }, { $set: { riskFlags: flags } });
      continue;
    }
    // Atomic claim: only the run that adds the new flags notifies (concurrent / repeated runs see them already there).
    const claimed = await PurchaseOrder.updateOne(
      { _id: order._id, companyId, notifiedRiskFlags: { $nin: fresh } },
      { $set: { riskFlags: flags }, $addToSet: { notifiedRiskFlags: { $each: fresh } } }
    );
    if (claimed.modifiedCount !== 1) continue;
    recipients ??= await deliveryRiskRecipients(companyId, featureFlags);
    const supplier = await Supplier.findOne({ _id: order.supplierId, companyId }).select("fullName companyName").lean<{ fullName?: string; companyName?: string } | null>();
    const supplierName = supplier?.companyName || supplier?.fullName || "";
    const result = await notifyUsers({
      companyId,
      userIds: recipients,
      type: "delivery_risk",
      entityType: "purchaseOrder",
      entityId: order._id,
      entityName: order.number,
      metadata: { number: order.number, flags: fresh },
      link: `/purchase-orders/${String(order._id)}`,
      title: (locale) => translate(locale, "purchaseOrders.notifications.deliveryRiskTitle"),
      message: (locale) =>
        translate(locale, "purchaseOrders.notifications.deliveryRiskMessage", { number: order.number, supplier: supplierName, flags: fresh.map((flag) => translate(locale, `purchaseOrders.riskFlags.${flag}`)).join(", ") }),
      push: true,
    });
    totals.notified += result.notified;
  }
}

const ORDER_FIELDS = "_id companyId number supplierId status expectedDeliveryDate riskFlags notifiedRiskFlags lines.requirementId";

/** One company: orders still expected, plus orders closed short whose flag was never announced. */
export async function runDeliveryRiskPassForCompany(params: { companyId: ObjectIdT; featureFlags?: CompanyFeatureFlags; now: Date; totals?: DeliveryRiskTotals }): Promise<DeliveryRiskTotals> {
  const totals = params.totals ?? { companies: 0, orders: 0, flagged: 0, notified: 0 };
  const companyId = params.companyId;
  const [watched, short] = await Promise.all([
    PurchaseOrder.find({ companyId, status: { $in: WATCHED_STATUSES }, deletedAt: null }).select(ORDER_FIELDS).limit(5000).lean<OrderRow[]>(),
    PurchaseOrder.find({ companyId, status: "received", deletedAt: null, riskFlags: "short_delivery", notifiedRiskFlags: { $ne: "short_delivery" } }).select(ORDER_FIELDS).limit(5000).lean<OrderRow[]>(),
  ]);
  await flagOrders(companyId, [...watched, ...short], params.now, params.featureFlags, totals);
  return totals;
}

/** Every company with the construction feature (each query starts with its companyId). */
export async function runDeliveryRiskPass(params: { now?: Date } = {}): Promise<{ ran: boolean; totals: DeliveryRiskTotals }> {
  await ConnectDb();
  const now = params.now ?? new Date();
  const outcome = await withOptionalLock(DELIVERY_RISK_LOCK_KEY, LOCK_TTL_SECONDS, async () => {
    const totals: DeliveryRiskTotals = { companies: 0, orders: 0, flagged: 0, notified: 0 };
    const companies = await Company.find({ status: "active", "featureFlags.construction": true }).select("_id featureFlags").lean<Array<{ _id: ObjectIdT; featureFlags?: Record<string, unknown> }>>();
    for (const company of companies) {
      totals.companies += 1;
      try {
        await runDeliveryRiskPassForCompany({ companyId: company._id, featureFlags: normalizeCompanyFeatureFlags(company.featureFlags), now, totals });
      } catch (error) {
        console.error("[delivery-risks] company pass failed", { companyId: String(company._id), error });
      }
    }
    return totals;
  });
  return outcome.ran ? { ran: true, totals: outcome.result } : { ran: false, totals: { companies: 0, orders: 0, flagged: 0, notified: 0 } };
}
