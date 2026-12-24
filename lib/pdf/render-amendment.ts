/**
 * M07/B4: renders an amendment to a PDF buffer (server-only). Company block from the company owner's profile (like the
 * quote / purchase-order PDFs), customer block from the project's client, contract impact from the snapshot taken at
 * send (contractTotalsBefore / After, M07 §6 B4). Up to 6 photo thumbnails of the field report. The signed version
 * adds the signature block. A remote logo that fails to load is dropped and the render retried once.
 * The company always comes from the amendment record (public flows: never from the request).
 */
import type { DocumentProps } from "@react-pdf/renderer";
import { unitText } from "@/lib/units/display";
import { finalizeCompanyPdf } from "@/db/repository/trial-documents";
import { renderPdfToBuffer } from "@/lib/pdf/pdfkit-sync-deflate";
import mongoose from "mongoose";
import React from "react";

import Client from "@/db/models/Client";
import { resolveCompanyOwnerUserId } from "@/db/repository/company-owner";
import { getCompanyProfileByUserId } from "@/db/repository/cprofile";
import { loadTerminologySources } from "@/db/repository/industry-templates";
import { formatStructuredAddress } from "@/lib/address";
import { loadTenantScope } from "@/lib/company-scope";
import { translate } from "@/lib/i18n/messages";
import { AmendmentPdfTemplate, type AmendmentPdfData, type AmendmentPdfLabels } from "@/lib/pdf/AmendmentPdfTemplate";
import { formatEuros, formatPdfDate, formatQuantity } from "@/lib/pdf/render-purchase-order";
import { getStorageDriver } from "@/lib/storage/driver";
import { showsCurrentQuantity, storedLineQuantities } from "@/lib/construction/ui-amendments";
import { amendmentText } from "@/lib/garage/additional-work";
import { usesVehiclesCompany } from "@/lib/industry/company-industry";
import { withTermLabels } from "@/lib/terminology";
import { scopedFilter } from "@/lib/tenant";

export const AMENDMENT_PDF_PHOTOS_MAX = 6;

export type AmendmentPdfInput = {
  companyId: mongoose.Types.ObjectId | string;
  /** A user of the company (the amendment's author) used to resolve the company profile owner. */
  userId: mongoose.Types.ObjectId | string;
  locale: "en" | "fr";
  amendment: {
    number: string;
    sentAt: Date;
    validUntil: Date | null;
    title: string;
    description: string | null;
    lines: Array<{ action: string; number?: string | null; description: string; unit?: string | null; quantityDelta: number; originalQuantity?: number | null; quantityBefore?: number | null; quantityAfter?: number | null; unitPriceExclTax: number; vatRate: number; totalExclTax: number }>;
    totals: { netExclTax: number; vat: number; netInclTax: number };
    contractTotalsBefore: { exclTax: number; inclTax: number };
    contractTotalsAfter: { exclTax: number; inclTax: number };
  };
  project: { number?: string | null; name?: string | null; clientId?: mongoose.Types.ObjectId | string | null };
  /** Storage keys of photo thumbnails (jpg), at most 6 are used; unreadable ones are skipped. */
  photoKeys: string[];
  signature?: { png: Buffer; signerName: string; signedAt: Date } | null;
};

const LABEL_KEYS: Array<keyof AmendmentPdfLabels> = [
  "title",
  "date",
  "validUntil",
  "company",
  "client",
  "project",
  "lines",
  "action",
  "description",
  "quantity",
  "unit",
  "unitPrice",
  "vat",
  "total",
  "totalExclTax",
  "totalVat",
  "totalInclTax",
  "contractImpact",
  "originalContract",
  "thisAmendment",
  "newContract",
  "exclTax",
  "inclTax",
  "photos",
  "about",
  "signature",
  "signedBy",
  "signedAt",
  "none",
];

const has = (value: unknown): value is string => typeof value === "string" && value.trim().length > 0;
const cents = (value: number | null | undefined) => formatEuros((value ?? 0) / 100);

async function readObject(key: string): Promise<Buffer | null> {
  try {
    const stream = await getStorageDriver().getObjectStream(key);
    const chunks: Buffer[] = [];
    for await (const chunk of stream) chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk as Uint8Array));
    return Buffer.concat(chunks);
  } catch {
    return null;
  }
}

function dateTime(value: Date, locale: "en" | "fr"): string {
  return new Intl.DateTimeFormat(locale === "fr" ? "fr-FR" : "en-GB", { timeZone: "Europe/Luxembourg", day: "2-digit", month: "2-digit", year: "numeric", hour: "2-digit", minute: "2-digit" }).format(value);
}

export async function renderAmendmentPdf(input: AmendmentPdfInput): Promise<Buffer> {
  const { amendment, locale } = input;
  const companyId = String(input.companyId);
  const tenant = await loadTenantScope(companyId);
  const owner = await resolveCompanyOwnerUserId({ userId: String(input.userId), companyId });
  const profileResult = await getCompanyProfileByUserId(tenant, owner);
  const profile = (profileResult.success ? profileResult.profile : null) as Record<string, string | null | undefined> | null;
  const companyAddress =
    formatStructuredAddress({ streetNumber: profile?.streetNumber, streetName: profile?.streetName, postalCode: profile?.postalCode, city: profile?.city, country: profile?.country }) ?? profile?.address ?? null;

  const client = input.project.clientId && mongoose.Types.ObjectId.isValid(String(input.project.clientId))
    ? await Client.findOne(scopedFilter(tenant, "user", { _id: new mongoose.Types.ObjectId(String(input.project.clientId)) }))
        .select("fullName companyName address addressDetails vatNumber")
        .lean<{ fullName?: string; companyName?: string; address?: string; addressDetails?: Record<string, string | null> | null; vatNumber?: string } | null>()
    : null;
  const clientAddress = (client?.addressDetails ? formatStructuredAddress(client.addressDetails) : null) ?? client?.address ?? null;

  const photos: Buffer[] = [];
  for (const key of input.photoKeys.slice(0, AMENDMENT_PDF_PHOTOS_MAX)) {
    const bytes = await readObject(key);
    if (bytes && bytes.length > 0) photos.push(bytes);
  }

  // M09/B7: company / template terminology on the entity labels (labels only; a company without terms is unchanged).
  // Garages: « Travaux supplémentaires » instead of « Avenant » (automotive requirements §8).
  const garage = await usesVehiclesCompany(companyId);
  const labels = withTermLabels(
    Object.fromEntries(LABEL_KEYS.map((key) => [key, amendmentText(locale, `amendments.pdf.${key}`, garage)])) as AmendmentPdfLabels,
    await loadTerminologySources(companyId),
    locale,
    { project: "project", client: "client" }
  );
  const actionLabel = (action: string) => translate(locale, `amendments.pdf.${action}`);
  // Client list 23 Dec 2026 §4: « Quantité initiale 10 m² · Variation +5 m² · Nouvelle quantité totale 15 m² ».
  const quantitiesText = (line: AmendmentPdfInput["amendment"]["lines"][number]): string | null => {
    const quantities = storedLineQuantities(line);
    if (!quantities) return null;
    const quantity = (value: number) => [formatQuantity(value, locale), unitText(line.unit)].filter(Boolean).join(" ");
    // The PDF font has no « − » (U+2212): it printed « (+/) ».
    const part = (key: string, value: string) => `${translate(locale, `amendments.quantities.${key}`)} : ${value}`.replace(/\u2212/g, "-");
    return [
      part("original", quantity(quantities.original)),
      ...(showsCurrentQuantity(quantities) ? [part("current", quantity(quantities.before))] : []),
      part("variation", `${quantities.delta > 0 ? "+" : ""}${quantity(quantities.delta)}`),
      part("newTotal", quantity(quantities.after)),
    ].join("   ·   ");
  };
  const amendmentInclTax = amendment.totals.netInclTax;
  const data = (logoUrl: string | null, withPhotos: boolean): AmendmentPdfData => ({
    number: amendment.number,
    date: formatPdfDate(amendment.sentAt),
    validUntil: amendment.validUntil ? new Intl.DateTimeFormat("en-GB", { timeZone: "UTC", day: "2-digit", month: "2-digit", year: "numeric" }).format(amendment.validUntil) : null,
    company: {
      name: profile?.companyName || "",
      rows: [companyAddress, profile?.phone, profile?.businessEmail, profile?.vatNumber ? `TVA ${profile.vatNumber}` : null].filter(has),
      logoUrl,
    },
    client: { name: client?.companyName || client?.fullName || "", rows: [clientAddress, client?.vatNumber ? `TVA ${client.vatNumber}` : null].filter(has) },
    project: [input.project.number, input.project.name].filter(has).join(" · "),
    title: amendment.title,
    description: amendment.description,
    lines: amendment.lines.map((line) => ({
      action: actionLabel(line.action),
      number: line.number ?? "",
      description: line.description,
      quantity: `${line.quantityDelta > 0 && line.action !== "add" ? "+" : ""}${formatQuantity(line.quantityDelta, locale)}`,
      unit: unitText(line.unit),
      unitPrice: cents(line.unitPriceExclTax),
      vat: `${String(line.vatRate).replace(".", locale === "fr" ? "," : ".")} %`,
      total: cents(line.totalExclTax),
      quantities: quantitiesText(line),
    })),
    totals: { exclTax: cents(amendment.totals.netExclTax), vat: cents(amendment.totals.vat), inclTax: cents(amendmentInclTax) },
    contract: {
      before: { exclTax: cents(amendment.contractTotalsBefore.exclTax), inclTax: cents(amendment.contractTotalsBefore.inclTax) },
      amendment: { exclTax: cents(amendment.totals.netExclTax), inclTax: cents(amendmentInclTax) },
      after: { exclTax: cents(amendment.contractTotalsAfter.exclTax), inclTax: cents(amendment.contractTotalsAfter.inclTax) },
    },
    photos: withPhotos ? photos : [],
    signature: input.signature ? { png: input.signature.png, signerName: input.signature.signerName, signedAt: dateTime(input.signature.signedAt, locale) } : null,
    labels,
  });
  const element = (logoUrl: string | null, withPhotos: boolean) =>
    React.createElement(AmendmentPdfTemplate, { data: data(logoUrl, withPhotos) }) as unknown as React.ReactElement<DocumentProps>;
  const logoUrl = profile?.logoUrl || null;
  const finalize = (pdf: Buffer) =>
    finalizeCompanyPdf({ companyId, documentKey: `amendment:${amendment.number}`, createdAt: amendment.sentAt, pdf });
  try {
    return await finalize(await renderPdfToBuffer(element(logoUrl, true)));
  } catch (error) {
    if ((error as { name?: string } | null)?.name === "TrialLimitError") throw error;
    // A remote logo or an undecodable thumbnail: retry once without them (quote PDF pattern).
    if (!logoUrl && photos.length === 0) throw error;
    return finalize(await renderPdfToBuffer(element(null, false)));
  }
}
