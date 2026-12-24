/**
 * Client spec 21 Dec 2026 §5.5: « Réception de marchandises » on the phone. The site lead has signed the supplier's
 * paper delivery note (outside the CRM); here they record, quickly: the open order, a photo of that delivery note
 * (required), complete / missing / damaged + a remark, the quantities received and their finger signature.
 * Effects: the order becomes « Livré » / « Livré partiellement » (stock ledger receipts, depot or site), the photo is
 * filed with the order (supplier invoice check), and the managers get « Matériaux arrivés – chantier X ». Server-only.
 */
import mongoose from "mongoose";

import Company from "@/db/models/Company";
import Project from "@/db/models/Project";
import PurchaseOrder from "@/db/models/PurchaseOrder";
import Supplier from "@/db/models/Supplier";
import { findPurchaseOrder, recordReceipt, type PurchaseOrderActor, type ReceiptOutcome } from "@/db/repository/purchase-order";
import { createI18nKey, translate } from "@/lib/i18n/messages";
import type { HttpFailure } from "@/lib/materials/http";
import { remainingOnLine } from "@/lib/materials/po-totals";
import { notifyUsers } from "@/lib/notifications/notify";
import { managerIdsFor } from "@/lib/notifications/recipients";
import { getStorageDriver } from "@/lib/storage/driver";
import { companyStoragePrefix } from "@/lib/storage/keys";
import type { TenantScope } from "@/lib/tenant";

type ObjectIdT = mongoose.Types.ObjectId;

export const RECEIPT_CONDITIONS = ["complete", "missing", "damaged"] as const;
export type ReceiptCondition = (typeof RECEIPT_CONDITIONS)[number];
export const RECEIPT_PHOTO_MAX_BYTES = 15 * 1024 * 1024;
const SIGNATURE_MAX_BYTES = 600 * 1024;
const PHOTO_TYPES: Record<string, string> = { "image/jpeg": "jpg", "image/png": "png", "image/webp": "webp", "image/heic": "heic", "image/heif": "heif", "application/pdf": "pdf" };

const fail = (status: number, key: string, field?: string): HttpFailure => ({ success: false, status, message: createI18nKey(key), ...(field ? { field } : {}) });
const isId = (value: unknown): value is string => typeof value === "string" && /^[a-f0-9]{24}$/i.test(value);

export type GoodsReceiptForm = {
  photo: File | null;
  signature: string;
  condition: string;
  remark: string;
  signedByName: string;
  lines: string;
  receiptId: string;
  /** Managers only: more than what is left to deliver. */
  allowOverDelivery?: boolean;
};

export function readGoodsReceiptForm(form: FormData): GoodsReceiptForm {
  const text = (name: string) => {
    const value = form.get(name);
    return typeof value === "string" ? value : "";
  };
  const photo = form.get("photo");
  return {
    photo: photo instanceof File && photo.size > 0 ? photo : null,
    signature: text("signature"),
    condition: text("condition"),
    remark: text("remark").trim().slice(0, 1000),
    signedByName: text("signedByName").trim().slice(0, 200),
    lines: text("lines"),
    receiptId: text("receiptId"),
    allowOverDelivery: text("allowOverDelivery") === "true",
  };
}

function parseLines(raw: string): Array<{ lineId: string; quantity: number }> | null {
  if (!raw.trim()) return [];
  try {
    const parsed = JSON.parse(raw) as unknown;
    if (!Array.isArray(parsed) || parsed.length > 100) return null;
    const lines: Array<{ lineId: string; quantity: number }> = [];
    for (const entry of parsed) {
      const lineId = (entry as { lineId?: unknown })?.lineId;
      const quantity = Number((entry as { quantity?: unknown })?.quantity);
      if (!isId(lineId) || !Number.isFinite(quantity) || quantity < 0 || quantity > 1_000_000_000) return null;
      if (quantity > 0) lines.push({ lineId, quantity: Math.round(quantity * 1000) / 1000 });
    }
    return lines;
  } catch {
    return null;
  }
}

function signatureBytes(dataUrl: string): Buffer | null {
  const match = /^data:image\/png;base64,([A-Za-z0-9+/=]+)$/.exec(dataUrl.trim());
  if (!match) return null;
  const bytes = Buffer.from(match[1], "base64");
  // PNG magic number; an empty canvas still gives a valid (blank) PNG, the client refuses it before sending.
  if (bytes.length < 100 || bytes.length > SIGNATURE_MAX_BYTES || bytes.subarray(0, 8).toString("hex") !== "89504e470d0a1a0a") return null;
  return bytes;
}

export async function recordGoodsReceipt(params: {
  companyId: ObjectIdT;
  scope: TenantScope;
  actor: PurchaseOrderActor;
  orderId: string;
  form: GoodsReceiptForm;
  /** Field staff: only the orders delivered to one of their sites. */
  siteOnly?: boolean;
  ipAddress?: string | null;
}): Promise<{ success: true; data: ReceiptOutcome } | HttpFailure> {
  const { form } = params;
  const order = await findPurchaseOrder(params.companyId, params.actor, params.orderId);
  if (!order || (params.siteOnly && !order.projectId)) return fail(404, "purchaseOrders.notFound");
  if (order.status !== "sent" && order.status !== "partially_received") return fail(409, "purchasing.receipt.notOpen");
  if (!(RECEIPT_CONDITIONS as readonly string[]).includes(form.condition)) return fail(400, "purchasing.receipt.conditionRequired", "condition");
  if (!form.photo) return fail(400, "purchasing.receipt.photoRequired", "photo");
  const extension = PHOTO_TYPES[form.photo.type];
  if (!extension) return fail(400, "purchasing.receipt.photoType", "photo");
  if (form.photo.size > RECEIPT_PHOTO_MAX_BYTES) return fail(400, "purchasing.receipt.photoTooLarge", "photo");
  const signature = signatureBytes(form.signature);
  if (!signature) return fail(400, "purchasing.receipt.signatureRequired", "signature");
  const parsedLines = parseLines(form.lines);
  if (parsedLines === null) return fail(400, "purchasing.receipt.invalidLines", "lines");
  // « Complet » without quantities = everything still to deliver.
  const lines = parsedLines.length
    ? parsedLines
    : form.condition === "complete"
      ? order.lines.map((line) => ({ lineId: String(line._id), quantity: remainingOnLine(line) })).filter((line) => line.quantity > 0)
      : [];
  if (lines.length === 0) return fail(400, "purchasing.receipt.nothingReceived", "lines");
  if (form.remark.length === 0 && form.condition !== "complete") return fail(400, "purchasing.receipt.remarkRequired", "remark");

  const receiptId = isId(form.receiptId) ? new mongoose.Types.ObjectId(form.receiptId) : new mongoose.Types.ObjectId();
  const folder = `${companyStoragePrefix(params.companyId, "purchase-orders")}${String(order._id)}/receipts/${String(receiptId)}/`;
  const photoKey = `${folder}bon-de-livraison.${extension}`;
  const signatureKey = `${folder}signature.png`;
  const storage = getStorageDriver();
  await storage.putObject({ key: photoKey, body: Buffer.from(await form.photo.arrayBuffer()), contentType: form.photo.type });
  await storage.putObject({ key: signatureKey, body: signature, contentType: "image/png" });
  const result = await recordReceipt({
    companyId: params.companyId,
    scope: params.scope,
    actor: params.actor,
    id: params.orderId,
    input: { receiptId: String(receiptId), lines, note: form.remark || null, ...(form.allowOverDelivery && params.actor.canManage ? { allowOverDelivery: true } : {}) },
    extras: {
      condition: form.condition as ReceiptCondition,
      remark: form.remark || null,
      photo: { storageKey: photoKey, fileName: `bon-de-livraison-${order.number}.${extension}`, mimeType: form.photo.type },
      signatureKey,
      signedByName: form.signedByName || null,
    },
    ipAddress: params.ipAddress,
  });
  if (!result.success) {
    await storage.deleteObject(photoKey).catch(() => undefined);
    await storage.deleteObject(signatureKey).catch(() => undefined);
    return result;
  }
  if (!result.data.duplicate) await notifyArrival({ companyId: params.companyId, orderId: order._id, number: order.number, supplierId: order.supplierId, projectId: order.projectId ?? null, condition: form.condition as ReceiptCondition, status: result.data.order.status });
  return result;
}

/** « Matériaux arrivés – chantier X » (or « – dépôt ») to the managers of the purchase orders (administrators included). */
async function notifyArrival(params: { companyId: ObjectIdT; orderId: ObjectIdT; number: string; supplierId: ObjectIdT; projectId: ObjectIdT | null; condition: ReceiptCondition; status: string }) {
  try {
    const [company, project, supplier] = await Promise.all([
      Company.findOne({ _id: params.companyId }).select("featureFlags").lean<{ featureFlags?: unknown } | null>(),
      params.projectId ? Project.findOne({ _id: params.projectId, companyId: params.companyId }).select("number name").lean<{ number?: string; name?: string } | null>() : null,
      Supplier.findOne({ _id: params.supplierId, companyId: params.companyId }).select("fullName companyName").lean<{ fullName?: string; companyName?: string } | null>(),
    ]);
    const managers = await managerIdsFor(params.companyId, "purchaseOrders", company?.featureFlags as never);
    if (managers.length === 0) return;
    const place = project ? [project.number, project.name].filter(Boolean).join(" · ") : null;
    const link = `/purchase-orders/${String(params.orderId)}`;
    await notifyUsers({
      companyId: params.companyId,
      userIds: managers,
      type: "materials_arrived",
      entityType: "purchaseOrder",
      entityId: params.orderId,
      entityName: params.number,
      metadata: { link, number: params.number, projectId: params.projectId ? String(params.projectId) : null, condition: params.condition, status: params.status },
      link,
      title: (locale) => (place ? translate(locale, "purchasing.receipt.arrivedTitleSite", { place }) : translate(locale, "purchasing.receipt.arrivedTitleDepot")),
      message: (locale) =>
        translate(locale, "purchasing.receipt.arrivedMessage", {
          number: params.number,
          supplier: supplier?.companyName || supplier?.fullName || "",
          condition: translate(locale, `purchasing.receipt.conditions.${params.condition}`),
          status: translate(locale, `purchaseOrders.ui.statusLabel.${params.status}`),
        }),
      push: true,
    });
  } catch (error) {
    console.error("[goods-receipt] notification failed", error);
  }
}

/** The receipt's photo / signature storage key (served by the routes, never returned). */
export async function receiptFile(params: { companyId: ObjectIdT; actor: Pick<PurchaseOrderActor, "projectIds">; orderId: string; receiptId: string; kind: "photo" | "signature" }): Promise<{ key: string; fileName: string; contentType: string } | null> {
  if (!isId(params.receiptId)) return null;
  const order = await findPurchaseOrder(params.companyId, params.actor, params.orderId);
  const receipt = (order?.receipts ?? []).find((entry) => String(entry._id) === params.receiptId.toLowerCase()) as
    | { photo?: { storageKey: string; fileName?: string; mimeType?: string } | null; signatureKey?: string | null }
    | undefined;
  if (!receipt) return null;
  if (params.kind === "photo") return receipt.photo?.storageKey ? { key: receipt.photo.storageKey, fileName: receipt.photo.fileName ?? "bon-de-livraison", contentType: receipt.photo.mimeType ?? "application/octet-stream" } : null;
  return receipt.signatureKey ? { key: receipt.signatureKey, fileName: "signature.png", contentType: "image/png" } : null;
}

export type OpenOrderForReceipt = {
  _id: string;
  number: string;
  status: string;
  supplierName: string;
  projectId: string | null;
  projectLabel: string | null;
  deliveryTarget: "depot" | "project" | null;
  expectedDeliveryDate: string | null;
  lines: Array<{ _id: string; description: string; unit: string; quantity: number; receivedQty: number; remaining: number }>;
};

/** The orders still to deliver (Commandé / Livré partiellement) for the receipt picker; no money. */
export async function listOpenOrdersForReceipt(params: { companyId: ObjectIdT; actor: Pick<PurchaseOrderActor, "projectIds">; projectId?: string | null; siteOnly: boolean }): Promise<OpenOrderForReceipt[]> {
  const filter: Record<string, unknown> = { companyId: params.companyId, deletedAt: null, status: { $in: ["sent", "partially_received"] } };
  const allowed = params.actor.projectIds;
  if (params.projectId && isId(params.projectId)) {
    if (allowed && !allowed.some((id) => String(id) === params.projectId!.toLowerCase())) return [];
    filter.projectId = new mongoose.Types.ObjectId(params.projectId);
  } else if (allowed) {
    filter.projectId = params.siteOnly ? { $in: allowed } : { $in: [null, ...allowed] };
  }
  const rows = await PurchaseOrder.find(filter)
    .sort({ expectedDeliveryDate: 1, createdAt: -1 })
    .limit(50)
    .select("_id number status supplierId projectId deliveryTarget expectedDeliveryDate lines")
    .lean<
      Array<{
        _id: ObjectIdT;
        number: string;
        status: string;
        supplierId: ObjectIdT;
        projectId?: ObjectIdT | null;
        deliveryTarget?: "depot" | "project" | null;
        expectedDeliveryDate?: Date | null;
        lines: Array<{ _id: ObjectIdT; description?: string; unit?: string; quantity: number; receivedQty?: number }>;
      }>
    >();
  const [suppliers, projects] = await Promise.all([
    Supplier.find({ _id: { $in: [...new Set(rows.map((row) => String(row.supplierId)))].map((id) => new mongoose.Types.ObjectId(id)) }, companyId: params.companyId })
      .select("_id fullName companyName")
      .lean<Array<{ _id: ObjectIdT; fullName?: string; companyName?: string }>>(),
    Project.find({ _id: { $in: [...new Set(rows.map((row) => row.projectId).filter(Boolean).map(String))].map((id) => new mongoose.Types.ObjectId(id)) }, companyId: params.companyId })
      .select("_id number name")
      .lean<Array<{ _id: ObjectIdT; number?: string; name?: string }>>(),
  ]);
  const supplierNames = new Map(suppliers.map((row) => [String(row._id), row.companyName || row.fullName || ""]));
  const projectLabels = new Map(projects.map((row) => [String(row._id), [row.number, row.name].filter(Boolean).join(" · ")]));
  return rows.map((row) => ({
    _id: String(row._id),
    number: row.number,
    status: row.status,
    supplierName: supplierNames.get(String(row.supplierId)) ?? "",
    projectId: row.projectId ? String(row.projectId) : null,
    projectLabel: row.projectId ? (projectLabels.get(String(row.projectId)) ?? null) : null,
    deliveryTarget: row.deliveryTarget ?? (row.projectId ? "project" : null),
    expectedDeliveryDate: row.expectedDeliveryDate ? new Date(row.expectedDeliveryDate).toISOString().slice(0, 10) : null,
    lines: row.lines.map((line) => ({
      _id: String(line._id),
      description: line.description ?? "",
      unit: line.unit ?? "",
      quantity: line.quantity,
      receivedQty: line.receivedQty ?? 0,
      remaining: remainingOnLine({ quantity: line.quantity, receivedQty: line.receivedQty ?? 0 }),
    })),
  }));
}
