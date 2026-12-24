/**
 * M06/B4: renders a purchase order to a PDF buffer (server-only). Company block from the company profile of the
 * company owner (like the quote PDF), supplier block from the supplier record, totals recomputed from the stored lines
 * (roundMoney per line). A remote logo that fails to load is dropped and the render retried once (quote PDF pattern).
 */
import type { DocumentProps } from "@react-pdf/renderer";
import { unitText } from "@/lib/units/display";
import { finalizeCompanyPdf } from "@/db/repository/trial-documents";
import { renderPdfToBuffer } from "@/lib/pdf/pdfkit-sync-deflate";
import React from "react";

import { resolveCompanyOwnerUserId } from "@/db/repository/company-owner";
import { getCompanyProfileByUserId } from "@/db/repository/cprofile";
import { formatStructuredAddress } from "@/lib/address";
import { translate } from "@/lib/i18n/messages";
import { computeLineTotals, computeOrderTotals } from "@/lib/materials/po-totals";
import { PurchaseOrderPdfTemplate, type PurchaseOrderPdfData, type PurchaseOrderPdfLabels } from "@/lib/pdf/PurchaseOrderPdfTemplate";
import type { TenantScope } from "@/lib/tenant";

export type PurchaseOrderPdfInput = {
  number: string;
  createdAt: Date;
  expectedDeliveryDate: Date | null;
  deliveryAddress: string | null;
  /** Client spec 21 Dec 2026 §5.4 « Livrer à »: depot or site, and the site lead to call on delivery. */
  deliveryTarget?: "depot" | "project" | null;
  deliveryContact?: { name?: string | null; phone?: string | null } | null;
  notes: string | null;
  /** Stored amounts of an order that is no longer a draft. */
  issuedTotals?: { totalExclTax: number; totalVat: number; totalInclTax: number } | null;
  project: { number?: string | null; name?: string | null } | null;
  supplier: { name: string; contactName?: string | null; email?: string | null; phone?: string | null; address?: string | null; vatNumber?: string | null };
  lines: Array<{ description: string; unit: string; quantity: number; unitPriceExclTax: number; vatRate: number }>;
};

const LABEL_KEYS: Array<keyof PurchaseOrderPdfLabels> = [
  "title",
  "date",
  "expectedDelivery",
  "orderedBy",
  "supplier",
  "deliveryAddress",
  "deliverTo",
  "deliverToDepot",
  "deliverToSite",
  "siteLead",
  "project",
  "lines",
  "description",
  "quantity",
  "unit",
  "unitPrice",
  "vat",
  "total",
  "totalExclTax",
  "totalVat",
  "totalInclTax",
  "notes",
  "none",
];

/** "1 234,50 €" with a plain space (U+202F renders badly in PDF fonts), like the quote PDF. */
export function formatEuros(amount: number): string {
  const [intPart, decPart] = (Math.round((amount + Number.EPSILON) * 100) / 100).toFixed(2).split(".");
  return `${intPart.replace(/\B(?=(\d{3})+(?!\d))/g, " ")},${decPart} €`;
}

export function formatQuantity(quantity: number, locale: "en" | "fr"): string {
  const text = String(Math.round((quantity + Number.EPSILON) * 1000) / 1000);
  return locale === "fr" ? text.replace(".", ",") : text;
}

/** DD/MM/YYYY of a stored day (00:00 UTC) or an instant, in Europe/Luxembourg. */
export function formatPdfDate(value: Date): string {
  const parts = new Intl.DateTimeFormat("en-GB", { timeZone: "Europe/Luxembourg", day: "2-digit", month: "2-digit", year: "numeric" }).format(value);
  return parts;
}

const has = (value: unknown): value is string => typeof value === "string" && value.trim().length > 0;

export async function renderPurchaseOrderPdf(params: {
  tenant: TenantScope;
  companyId: string;
  userId: string;
  locale: "en" | "fr";
  order: PurchaseOrderPdfInput;
}): Promise<Buffer> {
  const { order, locale } = params;
  const owner = await resolveCompanyOwnerUserId({ userId: params.userId, companyId: params.companyId });
  const profileResult = await getCompanyProfileByUserId(params.tenant, owner);
  const profile = (profileResult.success ? profileResult.profile : null) as Record<string, string | null | undefined> | null;
  const companyAddress =
    formatStructuredAddress({ streetNumber: profile?.streetNumber, streetName: profile?.streetName, postalCode: profile?.postalCode, city: profile?.city, country: profile?.country }) ?? profile?.address ?? null;

  const lineTotals = order.lines.map((line) => computeLineTotals(line));
  // An order already sent keeps its stored amounts (client list 23 Dec 2026 §2).
  const totals = order.issuedTotals ?? computeOrderTotals(order.lines.map((line, index) => ({ totalExclTax: lineTotals[index].totalExclTax, vatRate: line.vatRate })));
  const labels = Object.fromEntries(LABEL_KEYS.map((key) => [key, translate(locale, `purchaseOrders.pdf.${key}`)])) as PurchaseOrderPdfLabels;
  const data = (logoUrl: string | null): PurchaseOrderPdfData => ({
    number: order.number,
    date: formatPdfDate(order.createdAt),
    expectedDelivery: order.expectedDeliveryDate ? formatPdfDate(order.expectedDeliveryDate) : null,
    company: {
      name: profile?.companyName || "",
      rows: [companyAddress, profile?.phone, profile?.businessEmail, profile?.vatNumber ? `TVA ${profile.vatNumber}` : null].filter(has),
      logoUrl,
    },
    supplier: {
      name: order.supplier.name,
      rows: [order.supplier.contactName, order.supplier.address, order.supplier.phone, order.supplier.email, order.supplier.vatNumber ? `TVA ${order.supplier.vatNumber}` : null].filter(has),
    },
    deliveryAddress: order.deliveryAddress,
    deliveryTarget: order.deliveryTarget === "depot" ? labels.deliverToDepot : order.deliveryTarget === "project" ? labels.deliverToSite : null,
    deliveryContact: order.deliveryContact && (order.deliveryContact.name || order.deliveryContact.phone) ? [order.deliveryContact.name, order.deliveryContact.phone].filter(has).join(" – ") : null,
    project: order.project ? [order.project.number, order.project.name].filter(has).join(" · ") || null : null,
    lines: order.lines.map((line, index) => ({
      description: line.description || labels.none,
      quantity: formatQuantity(line.quantity, locale),
      unit: unitText(line.unit),
      unitPrice: formatEuros(line.unitPriceExclTax),
      vat: `${String(line.vatRate).replace(".", locale === "fr" ? "," : ".")} %`,
      total: formatEuros(lineTotals[index].totalExclTax),
    })),
    totals: { totalExclTax: formatEuros(totals.totalExclTax), totalVat: formatEuros(totals.totalVat), totalInclTax: formatEuros(totals.totalInclTax) },
    notes: order.notes,
    labels,
  });
  const element = (logoUrl: string | null) => React.createElement(PurchaseOrderPdfTemplate, { data: data(logoUrl) }) as unknown as React.ReactElement<DocumentProps>;
  const logoUrl = profile?.logoUrl || null;
  const finalize = (pdf: Buffer) =>
    finalizeCompanyPdf({ companyId: params.companyId, documentKey: `purchaseOrder:${order.number}`, createdAt: order.createdAt, pdf });
  try {
    return await finalize(await renderPdfToBuffer(element(logoUrl)));
  } catch (error) {
    if ((error as { name?: string } | null)?.name === "TrialLimitError") throw error;
    if (!logoUrl) throw error;
    return finalize(await renderPdfToBuffer(element(null)));
  }
}
