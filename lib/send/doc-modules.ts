/**
 * Client spec 21 Dec 2026 §1.3 (G3): which module a document's send history belongs to (route permission).
 */
import type { RoleMatrixModuleKey } from "@/db/repository/role-matrix";
import type { SendDocType } from "@/lib/send/recipients";

export const SEND_DOC_MODULE: Record<SendDocType, RoleMatrixModuleKey> = {
  quote: "quotes",
  invoice: "invoices",
  reminder: "invoices",
  decompte: "invoices",
  retention_release: "invoices",
  amendment: "amendments",
  purchase_order: "purchaseOrders",
  price_request: "purchaseOrders",
  tender_response: "tenders",
  client_report: "projects",
  site_sheet: "projects",
};

/** A history asked for a document type also shows its related sends (an invoice shows its reminders and décomptes). */
export const SEND_HISTORY_GROUP: Partial<Record<SendDocType, SendDocType[]>> = {
  invoice: ["invoice", "reminder", "decompte"],
};
