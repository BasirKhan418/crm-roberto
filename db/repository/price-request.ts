/**
 * Client spec 21 Dec 2026 §5.3: supplier price requests (« Demander un prix »). companyId first, always.
 *  - Create: article(s) + quantity, optional site, « Besoin pour le » → the SAME e-mail to N suppliers (one e-mail
 *    each, shared send history docType price_request), status « Envoyée (0/N réponses) ».
 *  - Each supplier card: drop the offer PDF → read (proposeOffer) → the user checks → validated offer; or typed in
 *    (phone). The PDF stays attached. Every offer is remembered on the article (Material.priceHistory) and on the
 *    supplier's catalogue article.
 *  - Accept one card → purchase order (approved by this decision, « Livrer à » depot / site) e-mailed with the
 *    « Offre acceptée » text + PDF; « Envoyer aussi le refus aux autres fournisseurs » (ticked by default).
 *  - Decline → short e-mail « Merci pour votre offre, que nous déclinons pour le moment ».
 * The CRM never chooses: badges (lib/purchasing/offers.ts) only inform.
 */
import mongoose from "mongoose";

import ConnectDb from "@/db/connectDb";
import Material from "@/db/models/Material";
import PriceRequest from "@/db/models/PriceRequest";
import Project from "@/db/models/Project";
import PurchaseOrder from "@/db/models/PurchaseOrder";
import Supplier from "@/db/models/Supplier";
import SupplierCatalogueItem from "@/db/models/SupplierCatalogueItem";
import { recordAuditLog } from "@/db/repository/audit";
import { nextSequence } from "@/db/repository/counter";
import {
  markDocumentSend,
  prepareDocumentSend,
} from "@/db/repository/document-send";
import { userNames } from "@/db/repository/material";
import {
  companyLocale,
  createPurchaseOrder,
  resolveDelivery,
  sendPurchaseOrderToSupplier,
  type PurchaseOrderActor,
} from "@/db/repository/purchase-order";
import { overOrdersOf } from "@/db/repository/over-order";
import { rememberSupplierOffer } from "@/db/repository/supplier-catalogue";
import { emitActivityChanged } from "@/lib/activity-events";
import { businessToday } from "@/lib/calendar/view";
import { substituteTemplate } from "@/lib/company-settings/templates";
import { formatQuantity } from "@/lib/materials/ui-format";
import type { OverOrder } from "@/lib/materials/over-order";
import { sendDocumentToRecipients } from "@/lib/email";
import { createI18nKey, translate } from "@/lib/i18n/messages";
import type { HttpFailure } from "@/lib/materials/http";
import { companyBlock } from "@/lib/pdf/company-block";
import { dateToDay, dayToDate } from "@/lib/planning/constants";
import {
  purchasingEmail,
  purchasingTemplate,
} from "@/lib/purchasing/email-templates";
import {
  proposeOffer,
  type OfferProposal,
} from "@/lib/purchasing/offer-extract";
import {
  answeredCount,
  daysBetween,
  computedOfferTotal,
  offerBadges,
  type OfferBadges,
} from "@/lib/purchasing/offers";
import { getStorageDriver } from "@/lib/storage/driver";
import { companyStoragePrefix } from "@/lib/storage/keys";
import { projectReadOnlyFailure, projectWriteFailure } from "@/lib/projects/write-guard";
import { scopedFilter, type TenantScope } from "@/lib/tenant";
import { unitText } from "@/lib/units/display";
import { buildPagination, type PaginationMeta } from "@/utils/api/query";
import type {
  AcceptOfferInput,
  CreatePriceRequestInput,
  DeclineOfferInput,
  OfferInput,
  PriceRequestListQuery,
} from "@/validators/price-request.schema";

type ObjectIdT = mongoose.Types.ObjectId;
type IdLike = string | ObjectIdT;
export type PriceRequestResult<T> = { success: true; data: T } | HttpFailure;

const fail = (
  status: number,
  messageKey: string,
  field?: string,
  vars?: Record<string, string | number>,
): HttpFailure => ({
  success: false,
  status,
  message: createI18nKey(messageKey, vars),
  ...(field ? { field } : {}),
});
const oid = (value: IdLike): ObjectIdT =>
  typeof value === "string" ? new mongoose.Types.ObjectId(value) : value;
const isId = (value: unknown): value is string =>
  typeof value === "string" && /^[a-f0-9]{24}$/i.test(value);
const day = (value: Date | null | undefined) =>
  value ? dateToDay(value) : null;

export const OFFER_FILE_MAX_BYTES = 20 * 1024 * 1024;
const OFFER_FILE_TYPES = new Set([
  "application/pdf",
  "image/jpeg",
  "image/png",
  "image/webp",
  "image/heic",
]);

type ItemRow = {
  _id: ObjectIdT;
  materialId?: ObjectIdT | null;
  supplierItemId?: ObjectIdT | null;
  fromCatalogue?: boolean;
  description: string;
  quantity: number;
  unit?: string;
};
type OfferRow = {
  unitPrices: Array<number | null>;
  totalExclTax?: number | null;
  deliveryDate?: Date | null;
  validUntil?: Date | null;
  note?: string | null;
  source?: "ocr" | "manual";
  enteredBy?: ObjectIdT | null;
  enteredAt?: Date | null;
};
type SupplierEntryRow = {
  supplierId: ObjectIdT;
  name?: string;
  email?: string | null;
  status: "sent" | "answered" | "accepted" | "declined";
  sentAt?: Date | null;
  offer?: OfferRow | null;
  offerFile?: {
    storageKey: string;
    fileName?: string;
    mimeType?: string;
    size?: number;
  } | null;
  decidedAt?: Date | null;
  decidedBy?: ObjectIdT | null;
  declineEmailSentAt?: Date | null;
  purchaseOrderId?: ObjectIdT | null;
};
export type PriceRequestRow = {
  _id: ObjectIdT;
  companyId: ObjectIdT;
  number: string;
  projectId?: ObjectIdT | null;
  neededBy?: Date | null;
  items: ItemRow[];
  suppliers: SupplierEntryRow[];
  message?: string | null;
  subject?: string | null;
  status: "sent" | "accepted" | "closed" | "cancelled";
  acceptedSupplierId?: ObjectIdT | null;
  createdBy?: ObjectIdT | null;
  createdAt?: Date;
  updatedAt?: Date;
};

export type PriceRequestOfferView = {
  unitPrices?: Array<number | null>;
  totalExclTax?: number | null;
  deliveryDate: string | null;
  validUntil: string | null;
  leadDays: number | null;
  note: string | null;
  source: "ocr" | "manual";
  enteredAt: string | null;
};

export type PriceRequestView = {
  _id: string;
  number: string;
  status: PriceRequestRow["status"];
  project: { _id: string; number: string; name: string } | null;
  neededBy: string | null;
  subject: string | null;
  message: string | null;
  items: Array<{
    _id: string;
    materialId: string | null;
    supplierItemId: string | null;
    fromCatalogue: boolean;
    description: string;
    quantity: number;
    unit: string;
  }>;
  suppliers: Array<{
    supplierId: string;
    name: string;
    email: string | null;
    status: SupplierEntryRow["status"];
    sentAt: string | null;
    offer: PriceRequestOfferView | null;
    offerFile: { name: string; url: string; size: number } | null;
    decidedAt: string | null;
    /** When the refusal e-mail left (null = none was sent). */
    declineEmailSentAt: string | null;
    purchaseOrder: { _id: string; number: string } | null;
    badges: Omit<OfferBadges, "total"> & { total?: number | null };
  }>;
  answered: number;
  createdBy: { _id: string; name: string } | null;
  createdAt: string | null;
};

async function serialize(
  row: PriceRequestRow,
  withPrices: boolean,
): Promise<PriceRequestView> {
  const [project, users, orders] = await Promise.all([
    row.projectId
      ? Project.findOne({ _id: row.projectId, companyId: row.companyId })
          .select("_id number name")
          .lean<{ _id: ObjectIdT; number?: string; name?: string } | null>()
      : null,
    userNames(row.companyId, [row.createdBy]),
    PurchaseOrder.find({
      _id: {
        $in: row.suppliers
          .map((entry) => entry.purchaseOrderId)
          .filter(Boolean),
      },
      companyId: row.companyId,
    })
      .select("_id number")
      .lean<Array<{ _id: ObjectIdT; number: string }>>(),
  ]);
  const orderNumbers = new Map(
    orders.map((order) => [String(order._id), order.number]),
  );
  const quantities = row.items.map((item) => item.quantity);
  const neededBy = day(row.neededBy);
  const created = day(row.createdAt ?? new Date()) as string;
  const badges = offerBadges(
    row.suppliers.map((entry) => ({
      supplierId: String(entry.supplierId),
      status: entry.status,
      offer: entry.offer
        ? {
            unitPrices: entry.offer.unitPrices ?? [],
            totalExclTax: entry.offer.totalExclTax ?? null,
            deliveryDate: day(entry.offer.deliveryDate),
          }
        : null,
    })),
    quantities,
    neededBy,
  );
  const createdBy = row.createdBy ? String(row.createdBy) : null;
  return {
    _id: String(row._id),
    number: row.number,
    status: row.status,
    project: project
      ? {
          _id: String(project._id),
          number: project.number ?? "",
          name: project.name ?? "",
        }
      : null,
    neededBy,
    subject: row.subject ?? null,
    message: row.message ?? null,
    items: row.items.map((item) => ({
      _id: String(item._id),
      materialId: item.materialId ? String(item.materialId) : null,
      supplierItemId: item.supplierItemId ? String(item.supplierItemId) : null,
      fromCatalogue: item.fromCatalogue === true,
      description: item.description,
      quantity: item.quantity,
      unit: item.unit ?? "",
    })),
    suppliers: row.suppliers.map((entry) => {
      const badge = badges.get(String(entry.supplierId)) as OfferBadges;
      const delivery = day(entry.offer?.deliveryDate);
      return {
        supplierId: String(entry.supplierId),
        name: entry.name ?? "",
        email: entry.email ?? null,
        status: entry.status,
        sentAt: entry.sentAt ? new Date(entry.sentAt).toISOString() : null,
        offer: entry.offer
          ? {
              ...(withPrices
                ? {
                    unitPrices: entry.offer.unitPrices ?? [],
                    totalExclTax: entry.offer.totalExclTax ?? null,
                  }
                : {}),
              deliveryDate: delivery,
              validUntil: day(entry.offer.validUntil),
              leadDays: delivery ? daysBetween(created, delivery) : null,
              note: entry.offer.note ?? null,
              source: entry.offer.source ?? "manual",
              enteredAt: entry.offer.enteredAt
                ? new Date(entry.offer.enteredAt).toISOString()
                : null,
            }
          : null,
        offerFile: entry.offerFile?.storageKey
          ? {
              name: entry.offerFile.fileName ?? "offre.pdf",
              size: entry.offerFile.size ?? 0,
              url: `/api/price-requests/${String(row._id)}/suppliers/${String(entry.supplierId)}/offer/file`,
            }
          : null,
        decidedAt: entry.decidedAt
          ? new Date(entry.decidedAt).toISOString()
          : null,
        declineEmailSentAt: entry.declineEmailSentAt
          ? new Date(entry.declineEmailSentAt).toISOString()
          : null,
        purchaseOrder:
          entry.purchaseOrderId &&
          orderNumbers.has(String(entry.purchaseOrderId))
            ? {
                _id: String(entry.purchaseOrderId),
                number: orderNumbers.get(
                  String(entry.purchaseOrderId),
                ) as string,
              }
            : null,
        // « Le moins cher » compares money: without the cost right only the delivery badges are shown.
        badges: {
          fastest: badge.fastest,
          tooLate: badge.tooLate,
          complete: badge.complete,
          cheapest: withPrices ? badge.cheapest : false,
          ...(withPrices ? { total: badge.total } : {}),
        },
      };
    }),
    answered: answeredCount(row.suppliers),
    createdBy:
      createdBy && users.has(createdBy)
        ? { _id: createdBy, name: users.get(createdBy) as string }
        : null,
    createdAt: row.createdAt ? new Date(row.createdAt).toISOString() : null,
  };
}

export async function findPriceRequest(
  companyId: IdLike,
  id: string,
): Promise<PriceRequestRow | null> {
  if (!isId(id)) return null;
  await ConnectDb();
  return PriceRequest.findOne({
    _id: oid(id),
    companyId: oid(companyId),
  }).lean<PriceRequestRow | null>();
}

async function allocateNumber(companyId: ObjectIdT): Promise<string> {
  const year = Number(businessToday(new Date()).slice(0, 4));
  const seq = await nextSequence({ companyId, key: `price-request:${year}` });
  return `DP-${year}-${String(seq).padStart(3, "0")}`;
}

function formatDayFor(locale: "en" | "fr", value: string | null): string {
  if (!value) return "";
  const [year, month, dayOfMonth] = value.split("-");
  return locale === "fr"
    ? `${dayOfMonth}/${month}/${year}`
    : `${dayOfMonth}/${month}/${year}`;
}

function itemsDetail(
  locale: "en" | "fr",
  items: ReadonlyArray<{
    description: string;
    quantity: number;
    unit?: string | null;
  }>,
): Array<{ label: string; value: string }> {
  return items.map((item, index) => ({
    label: `${locale === "fr" ? "Article" : "Item"} ${index + 1}`,
    value: `${item.description} — ${formatQuantity(locale, item.quantity)}${item.unit ? ` ${unitText(item.unit)}` : ""}`,
  }));
}

export type DeliveryPreview = { address: string | null; contact: { name: string | null; phone: string | null } | null };

/** P2-22: where the order of an accepted offer would go, shown before the decision. */
export async function priceRequestDelivery(params: { companyId: IdLike; scope: TenantScope; actorId: string; request: PriceRequestView }): Promise<{ depot: DeliveryPreview; project: DeliveryPreview | null; overOrders: OverOrder[] }> {
  const companyId = oid(params.companyId);
  const projectId = params.request.project ? oid(params.request.project._id) : null;
  const preview = async (target: "depot" | "project") => {
    const delivery = await resolveDelivery({ companyId, scope: params.scope, actorId: params.actorId, target, project: projectId ? { _id: projectId } : null });
    return { address: delivery.deliveryAddress, contact: delivery.deliveryContact };
  };
  return {
    depot: await preview("depot"),
    project: projectId ? await preview("project") : null,
    overOrders: await overOrdersOf({ companyId, projectId, lines: params.request.items.map((item) => ({ materialId: item.materialId ? oid(item.materialId) : null, quantity: item.quantity })), counted: false }),
  };
}

// ── create + send ───────────────────────────────────────────────────────────

export async function createPriceRequest(params: {
  companyId: IdLike;
  scope: TenantScope;
  actorId: string;
  input: CreatePriceRequestInput;
  withPrices: boolean;
  ipAddress?: string | null;
}): Promise<
  PriceRequestResult<{ request: PriceRequestView; failed: string[] }>
> {
  await ConnectDb();
  const companyId = oid(params.companyId);
  const input = params.input;
  const project = input.projectId
    ? await Project.findOne({
        _id: oid(input.projectId),
        companyId,
        deletedAt: null,
      })
        .select("_id number name status")
        .lean<{ _id: ObjectIdT; number?: string; name?: string; status?: string | null } | null>()
    : null;
  if (input.projectId && !project)
    return fail(400, "purchasing.validation.invalidId", "projectId");
  // Client report 24 Dec 2026 I4: a cancelled or closed project is read-only, price requests and offers included.
  const readOnly = projectReadOnlyFailure(project, "write", "projectId");
  if (readOnly) return readOnly;
  for (const [index, item] of input.items.entries()) {
    if (
      item.materialId &&
      !(await Material.exists({
        _id: oid(item.materialId),
        companyId,
        deletedAt: null,
      }))
    )
      return fail(
        400,
        "purchasing.validation.invalidId",
        `items.${index}.materialId`,
      );
    if (
      item.supplierItemId &&
      !(await SupplierCatalogueItem.exists({
        _id: oid(item.supplierItemId),
        companyId,
      }))
    )
      return fail(
        400,
        "purchasing.validation.invalidId",
        `items.${index}.supplierItemId`,
      );
  }
  const suppliers = await Supplier.find(
    scopedFilter(params.scope, "user", {
      _id: { $in: input.suppliers.map((entry) => oid(entry.supplierId)) },
    }),
  )
    .select("_id fullName companyName email")
    .lean<
      Array<{
        _id: ObjectIdT;
        fullName?: string;
        companyName?: string;
        email?: string | null;
      }>
    >();
  const byId = new Map(suppliers.map((row) => [String(row._id), row]));
  const entries: SupplierEntryRow[] = [];
  for (const [index, entry] of input.suppliers.entries()) {
    const supplier = byId.get(entry.supplierId.toLowerCase());
    if (!supplier)
      return fail(
        400,
        "purchasing.validation.invalidId",
        `suppliers.${index}.supplierId`,
      );
    const email =
      entry.email ??
      (supplier.email ? String(supplier.email).toLowerCase() : null);
    const name = supplier.companyName || supplier.fullName || "";
    if (!email)
      return fail(
        400,
        "purchasing.validation.supplierEmailMissing",
        `suppliers.${index}.email`,
        { name },
      );
    entries.push({
      supplierId: supplier._id,
      name,
      email,
      status: "sent",
      sentAt: new Date(),
      offer: null,
      offerFile: null,
    });
  }
  // A number already taken (data imported or restored without its counter) moves the counter on
  // instead of failing the request: the duplicate-key error is retried with the next number.
  let number = "";
  let created: PriceRequestRow | null = null;
  for (let attempt = 0; attempt < 20 && !created; attempt += 1) {
    number = await allocateNumber(companyId);
    try {
      created = (
        await PriceRequest.create({
          companyId,
          number,
          projectId: project?._id ?? null,
          neededBy: input.neededBy ? dayToDate(input.neededBy) : null,
          items: input.items.map((item) => ({
            materialId: item.materialId ? oid(item.materialId) : null,
            supplierItemId: item.supplierItemId
              ? oid(item.supplierItemId)
              : null,
            fromCatalogue: item.fromCatalogue === true,
            description: item.description,
            quantity: item.quantity,
            unit: item.unit ?? "",
          })),
          suppliers: entries,
          subject: input.subject ?? null,
          message: input.message ?? null,
          status: "sent",
          createdBy: oid(params.actorId),
          updatedBy: oid(params.actorId),
        })
      ).toObject() as PriceRequestRow;
    } catch (error) {
      if ((error as { code?: unknown })?.code !== 11000) throw error;
    }
  }
  if (!created) throw new Error("Price request number allocation failed");

  // The same e-mail to every supplier (each its own e-mail: a supplier never sees the others).
  const locale = await companyLocale(companyId);
  const company = await companyBlock(companyId);
  const projectName = project
    ? [project.number, project.name].filter(Boolean).join(" · ")
    : "";
  const template = await purchasingTemplate(companyId, "priceRequest", locale);
  const failed: string[] = [];
  for (const entry of entries) {
    const values = {
      supplierName: entry.name ?? "",
      documentNumber: number,
      dueDate: formatDayFor(locale, input.neededBy ?? null),
      projectName,
      companyName: company.name,
    };
    const subject = substituteTemplate(
      input.subject ?? template.subject,
      values,
    ).trim();
    const body = substituteTemplate(
      input.message ?? template.body,
      values,
    ).trim();
    const details = [
      ...itemsDetail(locale, input.items),
      ...(input.neededBy
        ? [
            {
              label: translate(locale, "purchasing.request.neededBy"),
              value: formatDayFor(locale, input.neededBy),
            },
          ]
        : []),
      ...(projectName
        ? [
            {
              label: translate(locale, "purchasing.request.site"),
              value: projectName,
            },
          ]
        : []),
    ];
    const prepared = await prepareDocumentSend({
      companyId,
      docType: "price_request",
      docId: created._id,
      docNumber: number,
      sentBy: params.actorId,
      subject,
      recipients: { to: entry.email as string, cc: [] },
      attachments: [],
    });
    try {
      await sendDocumentToRecipients({
        to: entry.email as string,
        cc: [],
        pixelUrls: prepared.pixelUrls,
        subject,
        companyName: company.name,
        clientName: entry.name ?? "",
        documentLabel: translate(locale, "purchasing.request.documentLabel"),
        documentNumber: number,
        details,
        messageBody: body,
        locale,
        logoUrl: company.logoUrl,
        companyId,
        replyTo: company.email,
        attachments: [],
      });
      await markDocumentSend(prepared.sendId, "sent");
    } catch (error) {
      console.error("[price-request] e-mail failed", entry.email, error);
      await markDocumentSend(prepared.sendId, "failed").catch(() => undefined);
      failed.push(entry.name ?? entry.email ?? "");
    }
  }
  await recordAuditLog({
    entityType: "priceRequest",
    entityId: String(created._id),
    companyId: String(companyId),
    action: "created",
    performedBy: params.actorId,
    newValue: {
      number,
      items: input.items.length,
      suppliers: entries.map((entry) => entry.name),
      neededBy: input.neededBy ?? null,
      failed,
    },
    ipAddress: params.ipAddress ?? null,
  });
  emitActivityChanged({ userId: params.actorId, type: "created" });
  return {
    success: true,
    data: { request: await serialize(created, params.withPrices), failed },
  };
}

// ── read ────────────────────────────────────────────────────────────────────

export async function listPriceRequests(params: {
  companyId: IdLike;
  query: PriceRequestListQuery;
  withPrices: boolean;
}): Promise<{ items: PriceRequestView[]; pagination: PaginationMeta }> {
  await ConnectDb();
  const companyId = oid(params.companyId);
  const filter: Record<string, unknown> = { companyId };
  if (params.query.status) filter.status = params.query.status;
  if (params.query.projectId) filter.projectId = oid(params.query.projectId);
  if (params.query.materialId)
    filter["items.materialId"] = oid(params.query.materialId);
  const skip = (params.query.page - 1) * params.query.limit;
  const [rows, total] = await Promise.all([
    PriceRequest.find(filter)
      .sort({ createdAt: -1, _id: -1 })
      .skip(skip)
      .limit(params.query.limit)
      .lean<PriceRequestRow[]>(),
    PriceRequest.countDocuments(filter),
  ]);
  return {
    items: await Promise.all(
      rows.map((row) => serialize(row, params.withPrices)),
    ),
    pagination: buildPagination(params.query.page, params.query.limit, total),
  };
}

export async function getPriceRequest(params: {
  companyId: IdLike;
  id: string;
  withPrices: boolean;
}): Promise<PriceRequestView | null> {
  const row = await findPriceRequest(params.companyId, params.id);
  return row ? serialize(row, params.withPrices) : null;
}

function supplierEntry(
  row: PriceRequestRow,
  supplierId: string,
): SupplierEntryRow | null {
  if (!isId(supplierId)) return null;
  return (
    row.suppliers.find(
      (entry) => String(entry.supplierId) === supplierId.toLowerCase(),
    ) ?? null
  );
}

// ── offers ──────────────────────────────────────────────────────────────────

/** Every offer is remembered on the stock article (history: supplier, price, delivery) — replaced when corrected. */
async function rememberOnMaterials(
  row: PriceRequestRow,
  entry: SupplierEntryRow,
  offer: OfferRow,
  accepted: boolean,
  actorId: string,
) {
  const delivery = offer.deliveryDate ?? null;
  const created = day(row.createdAt ?? new Date()) as string;
  const leadDays = delivery ? daysBetween(created, dateToDay(delivery)) : null;
  for (const [index, item] of row.items.entries()) {
    const price = offer.unitPrices[index];
    if (typeof price !== "number") continue;
    if (item.materialId) {
      await Material.updateOne(
        { _id: item.materialId, companyId: row.companyId },
        {
          $pull: {
            priceHistory: {
              priceRequestId: row._id,
              supplierId: entry.supplierId,
            },
          },
        },
      );
      await Material.updateOne(
        { _id: item.materialId, companyId: row.companyId },
        {
          $push: {
            priceHistory: {
              $each: [
                {
                  supplierId: entry.supplierId,
                  supplierName: entry.name ?? "",
                  unitPriceExclTax: price,
                  deliveryDate: delivery,
                  leadDays,
                  accepted,
                  priceRequestId: row._id,
                  at: new Date(),
                },
              ],
              $slice: -50,
            },
          },
        },
      );
    }
    const material = item.materialId
      ? await Material.findOne({
          _id: item.materialId,
          companyId: row.companyId,
        })
          .select("_id name unit sku")
          .lean<{
            _id: ObjectIdT;
            name: string;
            unit: string;
            sku?: string | null;
          } | null>()
      : null;
    // On the supplier's own catalogue article: the history, and the negotiated price once accepted.
    await SupplierCatalogueItem.updateOne(
      item.supplierItemId
        ? {
            _id: item.supplierItemId,
            companyId: row.companyId,
            supplierId: entry.supplierId,
          }
        : {
            companyId: row.companyId,
            supplierId: entry.supplierId,
            materialId: item.materialId ?? new mongoose.Types.ObjectId(),
          },
      { $pull: { priceHistory: { priceRequestId: row._id } } },
    );
    await rememberSupplierOffer({
      companyId: row.companyId,
      supplierId: entry.supplierId,
      supplierItemId:
        item.supplierItemId &&
        (await SupplierCatalogueItem.exists({
          _id: item.supplierItemId,
          companyId: row.companyId,
          supplierId: entry.supplierId,
        }))
          ? item.supplierItemId
          : null,
      material,
      description: item.description,
      unit: item.unit ?? "",
      unitPriceExclTax: price,
      deliveryDate: delivery,
      leadDays,
      priceRequestId: row._id,
      accepted,
      actorId,
    });
  }
}

export async function saveOffer(params: {
  companyId: IdLike;
  id: string;
  supplierId: string;
  actorId: string;
  input: OfferInput;
  withPrices: boolean;
  ipAddress?: string | null;
}): Promise<PriceRequestResult<PriceRequestView>> {
  const row = await findPriceRequest(params.companyId, params.id);
  if (!row) return fail(404, "purchasing.request.notFound");
  const entry = supplierEntry(row, params.supplierId);
  if (!entry) return fail(404, "purchasing.request.supplierNotFound");
  if (
    row.status !== "sent" ||
    entry.status === "accepted" ||
    entry.status === "declined"
  )
    return fail(409, "purchasing.request.decided");
  const readOnly = await projectWriteFailure(row.companyId, row.projectId);
  if (readOnly) return readOnly;
  if (params.input.unitPrices.length > row.items.length)
    return fail(400, "purchasing.validation.invalidRow", "unitPrices");
  const offer: OfferRow = {
    unitPrices: row.items.map(
      (_, index) => params.input.unitPrices[index] ?? null,
    ),
    // BUG-06: without a total of its own, the offer keeps quantity × unit price.
    totalExclTax:
      params.input.totalExclTax ??
      computedOfferTotal(
        params.input.unitPrices,
        row.items.map((item) => item.quantity),
      ),
    deliveryDate: params.input.deliveryDate
      ? dayToDate(params.input.deliveryDate)
      : null,
    validUntil: params.input.validUntil
      ? dayToDate(params.input.validUntil)
      : null,
    note: params.input.note ?? null,
    source: params.input.source ?? (entry.offerFile ? "ocr" : "manual"),
    enteredBy: oid(params.actorId),
    enteredAt: new Date(),
  };
  const updated = await PriceRequest.findOneAndUpdate(
    {
      _id: row._id,
      companyId: row.companyId,
      status: "sent",
      suppliers: {
        $elemMatch: {
          supplierId: entry.supplierId,
          status: { $in: ["sent", "answered"] },
        },
      },
    },
    {
      $set: {
        "suppliers.$.offer": offer,
        "suppliers.$.status": "answered",
        updatedBy: oid(params.actorId),
      },
    },
    { returnDocument: "after" },
  ).lean<PriceRequestRow | null>();
  if (!updated) return fail(409, "purchasing.request.decided");
  await rememberOnMaterials(updated, entry, offer, false, params.actorId);
  await recordAuditLog({
    entityType: "priceRequest",
    entityId: String(row._id),
    companyId: String(row.companyId),
    action: "updated",
    fieldName: "offer",
    performedBy: params.actorId,
    newValue: {
      supplier: entry.name,
      source: offer.source,
      totalExclTax: offer.totalExclTax,
      deliveryDate: params.input.deliveryDate ?? null,
    },
    ipAddress: params.ipAddress ?? null,
  });
  emitActivityChanged({ userId: params.actorId, type: "updated" });
  return { success: true, data: await serialize(updated, params.withPrices) };
}

/** The dropped offer file is stored on the card (it stays attached) and read: the proposal is NOT saved. */
export async function readOfferFile(params: {
  companyId: IdLike;
  id: string;
  supplierId: string;
  actorId: string;
  file: File;
}): Promise<
  PriceRequestResult<{ proposal: OfferProposal; request: PriceRequestView }>
> {
  const row = await findPriceRequest(params.companyId, params.id);
  if (!row) return fail(404, "purchasing.request.notFound");
  const entry = supplierEntry(row, params.supplierId);
  if (!entry) return fail(404, "purchasing.request.supplierNotFound");
  if (
    row.status !== "sent" ||
    entry.status === "accepted" ||
    entry.status === "declined"
  )
    return fail(409, "purchasing.request.decided");
  const readOnly = await projectWriteFailure(row.companyId, row.projectId);
  if (readOnly) return readOnly;
  if (!OFFER_FILE_TYPES.has(params.file.type))
    return fail(400, "purchasing.offer.fileType", "file");
  if (params.file.size > OFFER_FILE_MAX_BYTES)
    return fail(400, "purchasing.offer.fileTooLarge", "file");
  const bytes = new Uint8Array(await params.file.arrayBuffer());
  const safeName = (params.file.name || "offre.pdf")
    .replace(/[^\w.\-À-ÿ ]+/g, "_")
    .slice(0, 120);
  const key = `${companyStoragePrefix(row.companyId, "price-requests")}${String(row._id)}/${String(entry.supplierId)}/${Date.now()}-${safeName.replace(/\s+/g, "_")}`;
  await getStorageDriver().putObject({
    key,
    body: Buffer.from(bytes),
    contentType: params.file.type,
  });
  const previous = entry.offerFile?.storageKey ?? null;
  const updated = await PriceRequest.findOneAndUpdate(
    {
      _id: row._id,
      companyId: row.companyId,
      "suppliers.supplierId": entry.supplierId,
    },
    {
      $set: {
        "suppliers.$.offerFile": {
          storageKey: key,
          fileName: safeName,
          mimeType: params.file.type,
          size: params.file.size,
        },
      },
    },
    { returnDocument: "after" },
  ).lean<PriceRequestRow | null>();
  if (previous && previous !== key)
    await getStorageDriver()
      .deleteObject(previous)
      .catch(() => undefined);
  let proposal: OfferProposal;
  try {
    proposal = await proposeOffer({
      bytes,
      mimeType: params.file.type,
      lines: row.items.map((item) => ({
        description: item.description,
        quantity: item.quantity,
        unit: item.unit ?? "",
      })),
      companyId: String(row.companyId),
    });
  } catch (error) {
    console.error("[price-request] offer reading failed", error);
    // The file stays attached; the user types the offer in.
    proposal = {
      unitPrices: row.items.map(() => null),
      totalExclTax: null,
      deliveryDate: null,
      leadDays: null,
      validUntil: null,
      method: [],
      excerpt: "",
    };
  }
  await recordAuditLog({
    entityType: "priceRequest",
    entityId: String(row._id),
    companyId: String(row.companyId),
    action: "updated",
    fieldName: "offerFile",
    performedBy: params.actorId,
    newValue: {
      supplier: entry.name,
      fileName: safeName,
      method: proposal.method,
    },
  });
  return {
    success: true,
    data: {
      proposal,
      request: await serialize(updated as PriceRequestRow, true),
    },
  };
}

export async function offerFileOf(params: {
  companyId: IdLike;
  id: string;
  supplierId: string;
}): Promise<{
  key: string;
  fileName: string;
  contentType: string;
  companyId: ObjectIdT;
} | null> {
  const row = await findPriceRequest(params.companyId, params.id);
  const entry = row ? supplierEntry(row, params.supplierId) : null;
  if (!row || !entry?.offerFile?.storageKey) return null;
  return {
    key: entry.offerFile.storageKey,
    fileName: entry.offerFile.fileName ?? "offre.pdf",
    contentType: entry.offerFile.mimeType ?? "application/pdf",
    companyId: row.companyId,
  };
}

// ── decisions ───────────────────────────────────────────────────────────────

async function sendDecline(
  row: PriceRequestRow,
  entry: SupplierEntryRow,
  actorId: string,
): Promise<boolean> {
  if (!entry.email) return false;
  const locale = await companyLocale(row.companyId);
  const company = await companyBlock(row.companyId);
  const project = row.projectId
    ? await Project.findOne({ _id: row.projectId, companyId: row.companyId })
        .select("number name")
        .lean<{ number?: string; name?: string } | null>()
    : null;
  const values = {
    supplierName: entry.name ?? "",
    documentNumber: row.number,
    dueDate: formatDayFor(locale, day(row.neededBy)),
    projectName: project
      ? [project.number, project.name].filter(Boolean).join(" · ")
      : "",
    companyName: company.name,
  };
  // P2-27: a supplier who sent no offer is not thanked for one.
  const email = entry.offer || entry.offerFile
    ? await purchasingEmail(row.companyId, "offerDeclined", locale, values)
    : {
        subject: substituteTemplate(translate(locale, "purchasing.emails.requestClosed.subject"), values).trim(),
        body: substituteTemplate(translate(locale, "purchasing.emails.requestClosed.body").replace(/\\n/g, "\n"), values).trim(),
      };
  const prepared = await prepareDocumentSend({
    companyId: row.companyId,
    docType: "price_request",
    docId: row._id,
    docNumber: row.number,
    sentBy: actorId,
    subject: email.subject,
    recipients: { to: entry.email, cc: [] },
    attachments: [],
  });
  try {
    await sendDocumentToRecipients({
      to: entry.email,
      cc: [],
      pixelUrls: prepared.pixelUrls,
      subject: email.subject,
      companyName: company.name,
      clientName: entry.name ?? "",
      documentLabel: translate(locale, "purchasing.request.documentLabel"),
      documentNumber: row.number,
      details: [],
      messageBody: email.body,
      locale,
      logoUrl: company.logoUrl,
      companyId: row.companyId,
      replyTo: company.email,
      attachments: [],
    });
    await markDocumentSend(prepared.sendId, "sent");
    return true;
  } catch (error) {
    console.error("[price-request] decline e-mail failed", entry.email, error);
    await markDocumentSend(prepared.sendId, "failed").catch(() => undefined);
    return false;
  }
}

/** Sends the refusal and remembers that it left; false when it could not be sent. */
async function sendDeclineOnce(
  row: PriceRequestRow,
  entry: SupplierEntryRow,
  actorId: string,
): Promise<boolean> {
  if (!(await sendDecline(row, entry, actorId))) return false;
  await PriceRequest.updateOne(
    {
      _id: row._id,
      companyId: row.companyId,
      "suppliers.supplierId": entry.supplierId,
    },
    { $set: { "suppliers.$.declineEmailSentAt": new Date() } },
  );
  return true;
}

/** null = already decided by someone else; else whether the refusal e-mail asked for has left. */
async function markDeclined(
  row: PriceRequestRow,
  entry: SupplierEntryRow,
  actorId: string,
  sendEmail: boolean,
): Promise<{ emailFailed: boolean } | null> {
  const claimed = await PriceRequest.updateOne(
    {
      _id: row._id,
      companyId: row.companyId,
      suppliers: {
        $elemMatch: {
          supplierId: entry.supplierId,
          status: { $in: ["sent", "answered"] },
        },
      },
    },
    {
      $set: {
        "suppliers.$.status": "declined",
        "suppliers.$.decidedAt": new Date(),
        "suppliers.$.decidedBy": oid(actorId),
      },
    },
  );
  if (claimed.modifiedCount !== 1) return null;
  return { emailFailed: sendEmail && !(await sendDeclineOnce(row, entry, actorId)) };
}

export async function declineOffer(params: {
  companyId: IdLike;
  id: string;
  supplierId: string;
  actorId: string;
  input: DeclineOfferInput;
  withPrices: boolean;
  ipAddress?: string | null;
}): Promise<PriceRequestResult<{ request: PriceRequestView; emailFailed: boolean }>> {
  const row = await findPriceRequest(params.companyId, params.id);
  if (!row) return fail(404, "purchasing.request.notFound");
  const entry = supplierEntry(row, params.supplierId);
  if (!entry) return fail(404, "purchasing.request.supplierNotFound");
  // P2-27: declined without its e-mail (not asked for, or the sending failed): the e-mail can still be sent, once.
  const emailOnly =
    entry.status === "declined" &&
    !entry.declineEmailSentAt &&
    params.input.sendEmail !== false;
  if (!emailOnly && (entry.status === "accepted" || entry.status === "declined"))
    return fail(409, "purchasing.request.decided");
  const outcome = emailOnly
    ? { emailFailed: !(await sendDeclineOnce(row, entry, params.actorId)) }
    : await markDeclined(
        row,
        entry,
        params.actorId,
        params.input.sendEmail !== false,
      );
  if (!outcome) return fail(409, "purchasing.request.decided");
  // Every card decided without an acceptance: the request is closed.
  const after = (await findPriceRequest(
    row.companyId,
    String(row._id),
  )) as PriceRequestRow;
  if (
    after.status === "sent" &&
    after.suppliers.every((supplier) => supplier.status === "declined")
  ) {
    await PriceRequest.updateOne(
      { _id: row._id, companyId: row.companyId, status: "sent" },
      { $set: { status: "closed" } },
    );
  }
  await recordAuditLog({
    entityType: "priceRequest",
    entityId: String(row._id),
    companyId: String(row.companyId),
    action: "status_changed",
    fieldName: "declined",
    performedBy: params.actorId,
    newValue: { supplier: entry.name, email: params.input.sendEmail !== false },
    ipAddress: params.ipAddress ?? null,
  });
  emitActivityChanged({ userId: params.actorId, type: "updated" });
  return {
    success: true,
    data: {
      request: await serialize(
        (await findPriceRequest(
          row.companyId,
          String(row._id),
        )) as PriceRequestRow,
        params.withPrices,
      ),
      emailFailed: outcome.emailFailed,
    },
  };
}

/**
 * Accept one card: a purchase order with the offer's prices (articles without a stock article get one, « sans prix
 * obligatoire » stock), approved by this decision, e-mailed with « Nous acceptons votre offre avec effet immédiat »
 * + the order PDF. The other cards are declined (with the short e-mail when « Envoyer aussi le refus… » is ticked).
 */
export async function acceptOffer(params: {
  companyId: IdLike;
  scope: TenantScope;
  actor: PurchaseOrderActor;
  id: string;
  supplierId: string;
  input: AcceptOfferInput;
  withPrices: boolean;
  ipAddress?: string | null;
}): Promise<
  PriceRequestResult<{
    request: PriceRequestView;
    purchaseOrderId: string;
    declined: number;
    /** The order is approved, but its e-mail did not leave (to send again from the order). */
    orderEmailFailed: boolean;
    /** Suppliers declined whose refusal e-mail did not leave. */
    declineEmailsFailed: string[];
  }>
> {
  const row = await findPriceRequest(params.companyId, params.id);
  if (!row) return fail(404, "purchasing.request.notFound");
  const entry = supplierEntry(row, params.supplierId);
  if (!entry) return fail(404, "purchasing.request.supplierNotFound");
  if (
    row.status !== "sent" ||
    entry.status === "accepted" ||
    entry.status === "declined"
  )
    return fail(409, "purchasing.request.decided");
  const readOnly = await projectWriteFailure(row.companyId, row.projectId);
  if (readOnly) return readOnly;
  const offer = entry.offer;
  if (!offer) return fail(409, "purchasing.request.noOffer");
  const priced = row.items
    .map((item, index) => ({ item, price: offer.unitPrices[index] }))
    .filter((line) => typeof line.price === "number");
  if (priced.length === 0) return fail(409, "purchasing.request.noUnitPrices");
  if (params.input.deliveryTarget === "project" && !row.projectId)
    return fail(
      400,
      "purchaseOrders.validation.deliverySiteRequired",
      "deliveryTarget",
    );

  // Claim the decision first: two clicks never make two orders.
  const claimed = await PriceRequest.findOneAndUpdate(
    {
      _id: row._id,
      companyId: row.companyId,
      status: "sent",
      suppliers: {
        $elemMatch: {
          supplierId: entry.supplierId,
          status: { $in: ["sent", "answered"] },
        },
      },
    },
    {
      $set: {
        status: "accepted",
        acceptedSupplierId: entry.supplierId,
        "suppliers.$.status": "accepted",
        "suppliers.$.decidedAt": new Date(),
        "suppliers.$.decidedBy": oid(params.actor.userId),
      },
    },
    { returnDocument: "after" },
  ).lean<PriceRequestRow | null>();
  if (!claimed) return fail(409, "purchasing.request.decided");
  const release = async () => {
    await PriceRequest.updateOne(
      {
        _id: row._id,
        companyId: row.companyId,
        status: "accepted",
        "suppliers.supplierId": entry.supplierId,
      },
      {
        $set: {
          status: "sent",
          acceptedSupplierId: null,
          "suppliers.$.status": entry.status,
          "suppliers.$.decidedAt": null,
          "suppliers.$.decidedBy": null,
        },
      },
    );
  };

  try {
    // Articles without a stock article (free text / supplier catalogue article) get one, linked to the supplier article.
    const lines: Array<{
      materialId: string;
      quantity: number;
      unitPriceExclTax: number;
      description: string;
      unit?: string;
    }> = [];
    for (const { item, price } of priced) {
      let materialId = item.materialId ?? null;
      if (!materialId && item.supplierItemId) {
        const supplierItem = await SupplierCatalogueItem.findOne({
          _id: item.supplierItemId,
          companyId: row.companyId,
        })
          .select("materialId packaging category")
          .lean<{
            materialId?: ObjectIdT | null;
            packaging?: { label: string; contentQty?: number | null } | null;
            category?: string | null;
          } | null>();
        materialId = supplierItem?.materialId ?? null;
      }
      if (!materialId) {
        const supplierItem = item.supplierItemId
          ? await SupplierCatalogueItem.findOne({
              _id: item.supplierItemId,
              companyId: row.companyId,
            })
              .select("packaging category")
              .lean<{
                packaging?: {
                  label: string;
                  contentQty?: number | null;
                } | null;
                category?: string | null;
              } | null>()
          : null;
        const material = await Material.create({
          companyId: row.companyId,
          name: item.description.slice(0, 200),
          unit: (item.unit || "u").slice(0, 20),
          category: supplierItem?.category ?? null,
          defaultSupplierId: entry.supplierId,
          packaging:
            supplierItem?.packaging?.label &&
            (supplierItem.packaging.contentQty ?? 0) > 0
              ? {
                  label: supplierItem.packaging.label,
                  contentQty: supplierItem.packaging.contentQty,
                }
              : null,
          createdBy: oid(params.actor.userId),
          updatedBy: oid(params.actor.userId),
        });
        materialId = material._id as ObjectIdT;
        if (item.supplierItemId)
          await SupplierCatalogueItem.updateOne(
            { _id: item.supplierItemId, companyId: row.companyId },
            { $set: { materialId } },
          );
        await PriceRequest.updateOne(
          { _id: row._id, companyId: row.companyId, "items._id": item._id },
          { $set: { "items.$.materialId": materialId } },
        );
        item.materialId = materialId;
      }
      lines.push({
        materialId: String(materialId),
        quantity: item.quantity,
        unitPriceExclTax: price as number,
        description: item.description.slice(0, 500),
        ...(item.unit ? { unit: item.unit } : {}),
      });
    }
    const expected =
      params.input.expectedDeliveryDate ??
      day(offer.deliveryDate) ??
      day(row.neededBy);
    const locale = await companyLocale(row.companyId);
    const order = await createPurchaseOrder({
      companyId: row.companyId,
      scope: params.scope,
      actor: params.actor,
      input: {
        supplierId: String(entry.supplierId),
        projectId: row.projectId ? String(row.projectId) : null,
        lines,
        expectedDeliveryDate: expected,
        deliveryTarget:
          params.input.deliveryTarget ?? (row.projectId ? "project" : "depot"),
        notes: translate(locale, "purchasing.request.orderNote", {
          number: row.number,
        }),
      },
      ipAddress: params.ipAddress,
    });
    if (!order.success) {
      await release();
      return order;
    }
    // The acceptance is the purchase decision: the order is approved by it, then e-mailed at once.
    const now = new Date();
    await PurchaseOrder.updateOne(
      { _id: oid(order.data._id), companyId: row.companyId, status: "draft" },
      {
        $set: {
          status: "approved",
          submittedBy: oid(params.actor.userId),
          submittedAt: now,
          approvedBy: oid(params.actor.userId),
          approvedAt: now,
          priceRequestId: row._id,
        },
      },
    );
    // The order exists from here on: an e-mail that cannot leave is told to the user, it never undoes the decision
    // (a second click would make a second order).
    const sent = await sendPurchaseOrderToSupplier({
      companyId: row.companyId,
      scope: params.scope,
      actor: params.actor,
      id: order.data._id,
      input: { to: entry.email ?? undefined },
      emailKind: "offerAccepted",
      ipAddress: params.ipAddress,
    }).catch((error: unknown) => {
      console.error("[price-request] order e-mail failed", error);
      return { success: false as const };
    });
    if (!sent.success && "message" in sent)
      console.error("[price-request] order e-mail refused", sent.message);
    await PriceRequest.updateOne(
      {
        _id: row._id,
        companyId: row.companyId,
        "suppliers.supplierId": entry.supplierId,
      },
      { $set: { "suppliers.$.purchaseOrderId": oid(order.data._id) } },
    );
    await rememberOnMaterials(row, entry, offer, true, params.actor.userId);

    let declined = 0;
    const declineEmailsFailed: string[] = [];
    if (params.input.declineOthers !== false) {
      const fresh = (await findPriceRequest(
        row.companyId,
        String(row._id),
      )) as PriceRequestRow;
      for (const other of fresh.suppliers) {
        if (
          String(other.supplierId) === String(entry.supplierId) ||
          (other.status !== "sent" && other.status !== "answered")
        )
          continue;
        const outcome = await markDeclined(fresh, other, params.actor.userId, true);
        if (!outcome) continue;
        declined += 1;
        if (outcome.emailFailed) declineEmailsFailed.push(other.name ?? "");
      }
    }
    await recordAuditLog({
      entityType: "priceRequest",
      entityId: String(row._id),
      companyId: String(row.companyId),
      action: "status_changed",
      fieldName: "accepted",
      performedBy: params.actor.userId,
      newValue: {
        supplier: entry.name,
        purchaseOrder: order.data.number,
        declinedOthers: declined,
      },
      ipAddress: params.ipAddress ?? null,
    });
    emitActivityChanged({ userId: params.actor.userId, type: "updated" });
    return {
      success: true,
      data: {
        request: await serialize(
          (await findPriceRequest(
            row.companyId,
            String(row._id),
          )) as PriceRequestRow,
          params.withPrices,
        ),
        purchaseOrderId: order.data._id,
        declined,
        orderEmailFailed: !sent.success,
        declineEmailsFailed,
      },
    };
  } catch (error) {
    await release();
    throw error;
  }
}
