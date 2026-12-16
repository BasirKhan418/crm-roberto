/**
 * Garage sector (automotive requirements §6): renders a signed vehicle reception report to a PDF buffer (server-only).
 * Company block from the company owner's profile (completion-report pattern); the reception's own data; photos of the
 * order in the reception / existing-damage categories (display variants, at most RECEPTION_PDF_PHOTOS_MAX).
 * Texts in garage.reception.* (lib/i18n/garage-messages.ts). A remote logo that fails is dropped and the render retried.
 */
import type { DocumentProps } from "@react-pdf/renderer";
import type mongoose from "mongoose";
import React from "react";

import { resolveCompanyOwnerUserId } from "@/db/repository/company-owner";
import { getCompanyProfileByUserId } from "@/db/repository/cprofile";
import { finalizeCompanyPdf } from "@/db/repository/trial-documents";
import { formatStructuredAddress } from "@/lib/address";
import { loadTenantScope } from "@/lib/company-scope";
import { RECEPTION_ACCESSORIES, RECEPTION_PDF_PHOTOS_MAX } from "@/lib/garage/constants";
import { translate, type TranslationLocale } from "@/lib/i18n/messages";
import { renderPdfToBuffer } from "@/lib/pdf/pdfkit-sync-deflate";
import { VehicleReceptionPdfTemplate, type ReceptionPdfData } from "@/lib/pdf/VehicleReceptionPdfTemplate";
import { getStorageDriver } from "@/lib/storage/driver";

type ObjectIdT = mongoose.Types.ObjectId;

export type ReceptionPdfInput = {
  _id: ObjectIdT;
  companyId: ObjectIdT;
  arrivalAt?: Date | null;
  mileageKm?: number | null;
  fuelEighths?: number | null;
  batteryPercent?: number | null;
  warningLights?: string[];
  reportedIssues?: string | null;
  requestedServices?: string | null;
  damages?: Array<{ zone: string; kind: string; description?: string | null }>;
  accessories?: string[];
  belongings?: string | null;
  keysCount?: number | null;
  keysLocation?: string | null;
  expectedPickupAt?: Date | null;
  notes?: string | null;
};

export type ReceptionPdfContext = {
  project: { number: string | null; name: string | null };
  client: { name: string; rows: string[] };
  vehicle: { plate: string | null; vin: string | null; label: string | null; colour: string | null };
  photos: Array<{ displayKey: string | null; name: string; category: string }>;
};

const has = (value: unknown): value is string => typeof value === "string" && value.trim().length > 0;

/** DD/MM/YYYY HH:mm in Europe/Luxembourg. */
export function formatReceptionInstant(value: Date): string {
  return new Intl.DateTimeFormat("en-GB", { timeZone: "Europe/Luxembourg", day: "2-digit", month: "2-digit", year: "numeric", hour: "2-digit", minute: "2-digit" })
    .format(value)
    .replace(",", "");
}

/** "6/8" style fuel gauge text, or the battery level. */
export function energyText(reception: Pick<ReceptionPdfInput, "fuelEighths" | "batteryPercent">): string | null {
  const parts = [reception.fuelEighths != null ? `${reception.fuelEighths}/8` : null, reception.batteryPercent != null ? `${reception.batteryPercent} %` : null].filter(has);
  return parts.length ? parts.join(" · ") : null;
}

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

export async function renderVehicleReceptionPdf(params: {
  locale: TranslationLocale;
  reception: ReceptionPdfInput;
  context: ReceptionPdfContext;
  signature: { png: Buffer; signerName: string; signedAt: Date; ip: string | null; userAgent: string | null };
}): Promise<Buffer> {
  const { locale, reception, context, signature } = params;
  const t = (key: string, vars?: Record<string, string | number>) => translate(locale, `garage.reception.${key}`, vars);
  const none = t("pdf.none");

  const scope = await loadTenantScope(reception.companyId);
  const owner = await resolveCompanyOwnerUserId({ userId: String(reception.companyId), companyId: reception.companyId });
  const profileResult = await getCompanyProfileByUserId(scope, owner);
  const profile = (profileResult.success ? profileResult.profile : null) as Record<string, string | null | undefined> | null;
  const companyAddress =
    formatStructuredAddress({ streetNumber: profile?.streetNumber, streetName: profile?.streetName, postalCode: profile?.postalCode, city: profile?.city, country: profile?.country }) ?? profile?.address ?? null;

  const photos: ReceptionPdfData["photos"]["items"] = [];
  const listed: string[] = [];
  for (const photo of context.photos) {
    const bytes = photos.length < RECEPTION_PDF_PHOTOS_MAX && photo.displayKey ? await readObject(photo.displayKey) : null;
    if (bytes) photos.push({ dataUrl: `data:image/jpeg;base64,${bytes.toString("base64")}`, caption: `${translate(locale, `projectMedia.categories.${photo.category}`)} · ${photo.name}` });
    else listed.push(photo.name);
  }

  const lights = (reception.warningLights ?? []).map((light) => t(`lights.${light}`));
  const data = (logoUrl: string | null): ReceptionPdfData => ({
    title: t("pdf.title"),
    company: {
      name: profile?.companyName || "",
      rows: [companyAddress, profile?.phone, profile?.businessEmail, profile?.vatNumber ? `TVA ${profile.vatNumber}` : null].filter(has),
      logoUrl,
    },
    order: { label: t("pdf.order"), value: [context.project.number, context.project.name].filter(has).join(" · ") || none },
    client: { label: t("pdf.customer"), name: context.client.name || none, rows: context.client.rows },
    vehicle: {
      label: t("pdf.vehicle"),
      rows: [
        { label: t("pdf.plate"), value: context.vehicle.plate ?? none },
        ...(context.vehicle.label ? [{ label: t("pdf.model"), value: context.vehicle.label }] : []),
        ...(context.vehicle.vin ? [{ label: "VIN", value: context.vehicle.vin }] : []),
        ...(context.vehicle.colour ? [{ label: t("pdf.colour"), value: context.vehicle.colour }] : []),
      ],
    },
    facts: [
      { label: t("arrivalAt"), value: reception.arrivalAt ? formatReceptionInstant(new Date(reception.arrivalAt)) : none },
      { label: t("mileageKm"), value: reception.mileageKm != null ? `${reception.mileageKm.toLocaleString(locale === "en" ? "en-GB" : "fr-FR").replace(/ | /g, " ")} km` : none },
      { label: t("energy"), value: energyText(reception) ?? none },
      { label: t("keys"), value: [reception.keysCount != null ? String(reception.keysCount) : null, reception.keysLocation].filter(has).join(" · ") || none },
      { label: t("expectedPickupAt"), value: reception.expectedPickupAt ? formatReceptionInstant(new Date(reception.expectedPickupAt)) : none },
      { label: t("warningLights"), value: lights.length ? lights.join(", ") : t("pdf.noLights") },
    ],
    sections: [
      { title: t("reportedIssues"), text: reception.reportedIssues },
      { title: t("requestedServices"), text: reception.requestedServices },
      { title: t("belongings"), text: reception.belongings },
      { title: t("notes"), text: reception.notes },
    ]
      .filter((section): section is { title: string; text: string } => has(section.text))
      .map((section) => ({ title: section.title, text: section.text.trim() })),
    checklist: { title: t("accessories"), items: RECEPTION_ACCESSORIES.map((key) => ({ label: t(`accessoryItems.${key}`), checked: (reception.accessories ?? []).includes(key) })) },
    damages: {
      title: t("damages"),
      empty: t("pdf.noDamage"),
      rows: (reception.damages ?? []).map((damage) => ({ zone: t(`zones.${damage.zone}`), kind: t(`damageKinds.${damage.kind}`), description: damage.description?.trim() || "" })),
    },
    photos: { title: t("pdf.photos"), items: photos, more: listed.length > 0 ? t("pdf.morePhotos", { count: listed.length }) : null },
    signature: {
      title: t("pdf.signature"),
      imageDataUrl: `data:image/png;base64,${signature.png.toString("base64")}`,
      signedBy: t("pdf.signedBy", { name: signature.signerName }),
      signedAt: t("pdf.signedAt", { date: formatReceptionInstant(signature.signedAt) }),
      statement: t("pdf.statement"),
    },
    footer: t("pdf.footer", { date: formatReceptionInstant(signature.signedAt), ip: signature.ip || "-", userAgent: (signature.userAgent || "-").slice(0, 120) }),
    pageLabel: (page, total) => t("pdf.page", { page, total }),
  });
  const element = (logoUrl: string | null) => React.createElement(VehicleReceptionPdfTemplate, { data: data(logoUrl) }) as unknown as React.ReactElement<DocumentProps>;
  const logoUrl = profile?.logoUrl || null;
  const finalize = (pdf: Buffer) =>
    finalizeCompanyPdf({ companyId: reception.companyId, documentKey: `vehicleReception:${String(reception._id)}`, createdAt: reception._id.getTimestamp(), pdf });
  try {
    return await finalize(await renderPdfToBuffer(element(logoUrl)));
  } catch (error) {
    if ((error as { name?: string } | null)?.name === "TrialLimitError") throw error;
    if (!logoUrl) throw error;
    return finalize(await renderPdfToBuffer(element(null)));
  }
}
