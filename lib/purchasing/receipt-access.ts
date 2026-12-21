/**
 * Client spec 21 Dec 2026 §5.5: who may record a goods receipt. purchaseOrders:edit (office) — every visible order;
 * else the site lead / field staff (materials:view) — only orders delivered to one of THEIR sites (never the depot).
 */
import type { NextResponse } from "next/server";

import type { PurchaseOrderActor } from "@/db/repository/purchase-order";
import { authorizeCompanyRoute } from "@/lib/company-route-access";
import { purchaseOrderActor, type GrantedAccess } from "@/lib/materials/api";
import { isFieldStaffRole } from "@/lib/projects/access";

export type ReceiptAccess = { ok: true; auth: GrantedAccess; actor: PurchaseOrderActor; siteOnly: boolean } | { ok: false; response: NextResponse };

export async function authorizeGoodsReceipt(): Promise<ReceiptAccess> {
  const office = await authorizeCompanyRoute({ moduleKey: "purchaseOrders", action: "edit", feature: "construction" });
  if (office.success) return { ok: true, auth: office, actor: await purchaseOrderActor(office), siteOnly: false };
  const field = await authorizeCompanyRoute({ moduleKey: "materials", action: "view", feature: "construction" });
  if (!field.success || !isFieldStaffRole(field.user.role)) return { ok: false, response: office.response };
  const actor = await purchaseOrderActor(field, false);
  if (!actor.projectIds) return { ok: false, response: office.response };
  return { ok: true, auth: field, actor, siteOnly: true };
}
