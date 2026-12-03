/**
 * M06/B1 (M06-D4): storage key of a rendered purchase-order PDF:
 *   companies/<companyId>/purchase-orders/<purchaseOrderId>/<number>.pdf
 * Re-sending a PO renders again under the same key (the PDF is derived data, not an uploaded original).
 */
import { companyStoragePrefix } from "@/lib/storage/keys";

export function buildPurchaseOrderPdfKey(params: { companyId: unknown; purchaseOrderId: unknown; number: string }): string {
  const purchaseOrderId = String(params.purchaseOrderId ?? "");
  if (!/^[a-f\d]{24}$/i.test(purchaseOrderId)) throw new Error("Invalid purchaseOrderId for a PDF key");
  const safeNumber = String(params.number ?? "").replace(/[^A-Za-z0-9-]+/g, "-").replace(/^-+|-+$/g, "") || "purchase-order";
  return `${companyStoragePrefix(params.companyId, "purchase-orders")}${purchaseOrderId}/${safeNumber}.pdf`;
}
