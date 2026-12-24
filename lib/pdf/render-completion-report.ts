/**
 * M07/B6: renders a completion report to a PDF buffer (server-only). The company block comes from the company
 * profile of the company owner (quote / purchase-order PDF pattern); everything else from the report record (its
 * frozen snapshots), the project and the client. Photos use the DISPLAY variant (EXIF stripped, ≤ 2048 px): at most
 * COMPLETION_PDF_PHOTOS_MAX in the grid, the rest listed by name. Money (cents) is printed only when `showAmounts`.
 * A remote logo that fails to load is dropped and the render retried once (quote PDF pattern).
 */
import type { DocumentProps } from "@react-pdf/renderer";
import { unitText } from "@/lib/units/display";
import { finalizeCompanyPdf } from "@/db/repository/trial-documents";
import { renderPdfToBuffer } from "@/lib/pdf/pdfkit-sync-deflate";
import type mongoose from "mongoose";
import React from "react";

import { resolveCompanyOwnerUserId } from "@/db/repository/company-owner";
import { getCompanyProfileByUserId } from "@/db/repository/cprofile";
import { loadTerminologySources } from "@/db/repository/industry-templates";
import { formatStructuredAddress } from "@/lib/address";
import { loadTenantScope } from "@/lib/company-scope";
import { COMPLETION_PDF_PHOTOS_MAX } from "@/lib/construction/constants";
import { translate, type TranslationLocale } from "@/lib/i18n/messages";
import { CompletionReportPdfTemplate, type CompletionPdfData, type CompletionPdfLabels } from "@/lib/pdf/CompletionReportPdfTemplate";
import { getStorageDriver } from "@/lib/storage/driver";
import { withTermLabels } from "@/lib/terminology";
import { completionText } from "@/lib/garage/additional-work";
import { usesVehiclesCompany } from "@/lib/industry/company-industry";

type ObjectIdT = mongoose.Types.ObjectId;

export type CompletionPdfReport = {
  _id: ObjectIdT;
  companyId: ObjectIdT;
  version: number;
  supersedesVersion?: number | null;
  completionDate: Date;
  summary?: string | null;
  workSnapshot: Array<{ number?: string | null; description?: string | null; unit?: string | null; contractQuantity?: number | null; completedQuantity?: number | null; completedPercent?: number | null; contractAmountExclTax?: number | null }>;
  amendmentSnapshot: Array<{ number?: string | null; title?: string | null; netExclTax?: number | null }>;
  reservations: Array<{ description: string; addedBy?: string | null; dueDate?: Date | null }>;
  customerComments?: string | null;
  /** Garage sector (§14): restitution data of a repair order. */
  garage?: { finalMileageKm?: number | null; testDrive?: boolean | null; testDriveNotes?: string | null; keysHandedOver?: boolean | null; recommendations?: string | null } | null;
};

export type CompletionPdfPhoto = { displayKey: string | null; name: string; phase: string };

export type CompletionPdfSignature = { png: Buffer; signerName: string; signedAt: Date; method: "onsite" | "remote"; ip: string | null; userAgent: string | null };

const LABEL_KEYS: Array<keyof CompletionPdfLabels> = [
  "title",
  "preview",
  "version",
  "project",
  "client",
  "site",
  "completionDate",
  "summary",
  "work",
  "number",
  "description",
  "unit",
  "contractQty",
  "completedQty",
  "percent",
  "amount",
  "amendments",
  "photos",
  "reservations",
  "noReservations",
  "comments",
  "signature",
  "companySignature",
  "clientSignature",
  "companySignatureSpace",
  "none",
];

const has = (value: unknown): value is string => typeof value === "string" && value.trim().length > 0;

/** Cents → "1 234,50 €" (plain spaces, like the other PDFs). */
export function formatCents(cents: number): string {
  const negative = cents < 0;
  const [intPart, decPart] = (Math.abs(Math.round(cents)) / 100).toFixed(2).split(".");
  return `${negative ? "-" : ""}${intPart.replace(/\B(?=(\d{3})+(?!\d))/g, " ")},${decPart} €`;
}

function formatNumber(value: number | null | undefined, locale: TranslationLocale, decimals = 3): string {
  const factor = 10 ** decimals;
  const text = String(Math.round(((value ?? 0) + Number.EPSILON) * factor) / factor);
  return locale === "fr" ? text.replace(".", ",") : text;
}

/** DD/MM/YYYY of a stored day (00:00 UTC). */
function formatDay(value: Date): string {
  return new Intl.DateTimeFormat("en-GB", { timeZone: "UTC", day: "2-digit", month: "2-digit", year: "numeric" }).format(value);
}

/** DD/MM/YYYY HH:mm in Europe/Luxembourg. */
function formatInstant(value: Date): string {
  return new Intl.DateTimeFormat("en-GB", { timeZone: "Europe/Luxembourg", day: "2-digit", month: "2-digit", year: "numeric", hour: "2-digit", minute: "2-digit" })
    .format(value)
    .replace(",", "");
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

export async function renderCompletionReportPdf(params: {
  locale: TranslationLocale;
  report: CompletionPdfReport;
  project: { number?: string | null; name?: string | null; siteAddress?: { street?: string | null; postalCode?: string | null; city?: string | null } | null };
  client: { name: string; rows: string[] };
  photos: CompletionPdfPhoto[];
  showAmounts: boolean;
  /** null = unsigned preview. */
  signature: CompletionPdfSignature | null;
}): Promise<Buffer> {
  const { locale, report } = params;
  // Garages (automotive requirements §14) read the « Contrôle et restitution » wording.
  const garageMode = await usesVehiclesCompany(report.companyId);
  const t = (key: string, vars?: Record<string, string | number>) => completionText(locale, `completion.pdf.${key}`, garageMode, vars);

  const scope = await loadTenantScope(report.companyId);
  const owner = await resolveCompanyOwnerUserId({ userId: String(report.companyId), companyId: report.companyId });
  const profileResult = await getCompanyProfileByUserId(scope, owner);
  const profile = (profileResult.success ? profileResult.profile : null) as Record<string, string | null | undefined> | null;
  const companyAddress =
    formatStructuredAddress({ streetNumber: profile?.streetNumber, streetName: profile?.streetName, postalCode: profile?.postalCode, city: profile?.city, country: profile?.country }) ?? profile?.address ?? null;

  // Photos: display variants, in the report's order, at most COMPLETION_PDF_PHOTOS_MAX in the grid.
  const grid: CompletionPdfData["photos"] = [];
  const listed: string[] = [];
  for (const photo of params.photos) {
    const bytes = grid.length < COMPLETION_PDF_PHOTOS_MAX && photo.displayKey ? await readObject(photo.displayKey) : null;
    if (bytes) grid.push({ dataUrl: `data:image/jpeg;base64,${bytes.toString("base64")}`, caption: `${t(`phase_${photo.phase}`)} · ${photo.name}` });
    else listed.push(photo.name);
  }

  const site = params.project.siteAddress ? [params.project.siteAddress.street, [params.project.siteAddress.postalCode, params.project.siteAddress.city].filter(has).join(" ")].filter(has).join(", ") : "";
  const signature = params.signature;
  // Garages (automotive requirements §14): "quality control & restitution" title, the restitution block, and no empty
  // work-item table (repair orders have no work items).
  const g = (key: string, vars?: Record<string, string | number>) => translate(locale, `garage.completion.pdf.${key}`, vars);
  const garageBlock = garageMode
    ? {
        title: g("restitution"),
        rows: [
          { label: g("finalMileage"), value: report.garage?.finalMileageKm != null ? `${String(report.garage.finalMileageKm).replace(/\B(?=(\d{3})+(?!\d))/g, " ")} km` : g("none") },
          { label: g("testDrive"), value: report.garage?.testDrive == null ? g("none") : report.garage.testDrive ? g("yes") : g("no") },
          ...(report.garage?.testDriveNotes?.trim() ? [{ label: g("testDriveNotes"), value: report.garage.testDriveNotes.trim() }] : []),
          // Garage QA report 18 Dec 2026 (G1): keys handed back.
          { label: g("keysHandedOver"), value: report.garage?.keysHandedOver == null ? g("none") : report.garage.keysHandedOver ? g("keysYes") : g("keysNo") },
        ],
        recommendationsTitle: g("recommendations"),
        recommendations: report.garage?.recommendations?.trim() || null,
      }
    : null;
  // M09/B7: company / template terminology on the entity labels (labels only; a company without terms is unchanged).
  const labels = withTermLabels(Object.fromEntries(LABEL_KEYS.map((key) => [key, t(key)])) as CompletionPdfLabels, await loadTerminologySources(report.companyId), locale, {
    project: "project",
    client: "client",
    site: "site",
  });
  // Client report 16 Dec 2026: « CHANTIER » printed twice when the company calls its projects « chantiers ».
  if (labels.site.trim().toLowerCase() === labels.project.trim().toLowerCase()) labels.site = t("address");
  const data = (logoUrl: string | null): CompletionPdfData => ({
    labels: garageMode ? { ...labels, title: g("title"), amendments: g("additionalWork"), project: g("order") } : labels,
    garage: garageBlock,
    hideWork: garageMode && report.workSnapshot.length === 0,
    preview: !signature,
    company: {
      name: profile?.companyName || "",
      rows: [companyAddress, profile?.phone, profile?.businessEmail, profile?.vatNumber ? `TVA ${profile.vatNumber}` : null].filter(has),
      logoUrl,
    },
    version: String(report.version),
    supersedes: report.supersedesVersion ? t("supersedes", { version: report.supersedesVersion }) : null,
    project: [params.project.number, params.project.name].filter(has).join(" · "),
    client: params.client,
    site: site || null,
    completionDate: formatDay(report.completionDate),
    summary: report.summary?.trim() || null,
    showAmounts: params.showAmounts,
    work: report.workSnapshot.map((row) => ({
      number: row.number ?? "",
      description: row.description || labels.none,
      unit: unitText(row.unit),
      contractQty: formatNumber(row.contractQuantity, locale),
      completedQty: formatNumber(row.completedQuantity, locale),
      percent: formatNumber(row.completedPercent, locale, 2),
      amount: params.showAmounts && typeof row.contractAmountExclTax === "number" ? formatCents(row.contractAmountExclTax) : null,
    })),
    amendments: report.amendmentSnapshot.map((row) => ({
      number: row.number ?? "",
      title: row.title || labels.none,
      amount: params.showAmounts && typeof row.netExclTax === "number" ? formatCents(row.netExclTax) : null,
    })),
    photos: grid,
    morePhotos: listed.length > 0 ? t("morePhotos", { count: listed.length, names: listed.join(", ") }) : null,
    reservations: report.reservations.map((reservation) => ({
      description: reservation.description,
      meta: [reservation.addedBy === "customer" ? t("customerReservation") : null, reservation.dueDate ? `${t("dueDate")} ${formatDay(new Date(reservation.dueDate))}` : null].filter(has).join(" · ") || null,
    })),
    comments: report.customerComments?.trim() || null,
    signature: signature
      ? {
          imageDataUrl: `data:image/png;base64,${signature.png.toString("base64")}`,
          signedBy: t("signedBy", { name: signature.signerName }),
          signedAt: t("signedAt", { date: formatInstant(signature.signedAt) }),
          method: t(`method_${signature.method}`),
        }
      : null,
    receptionStatement: garageMode ? null : t(report.reservations.length > 0 ? "acceptedWithReservations" : "acceptedWithoutReservations"),
    companySignature: garageMode
      ? null
      : {
          name: profile?.companyName || "",
          representative: has(profile?.ownerName) ? t("companyRepresentative", { name: String(profile?.ownerName) }) : null,
        },
    footer: signature ? t("footer", { date: formatInstant(signature.signedAt), ip: signature.ip || "-", userAgent: (signature.userAgent || "-").slice(0, 160) }) : null,
    pageLabel: (page, total) => t("page", { page, total }),
  });
  const element = (logoUrl: string | null) => React.createElement(CompletionReportPdfTemplate, { data: data(logoUrl) }) as unknown as React.ReactElement<DocumentProps>;
  const logoUrl = profile?.logoUrl || null;
  // The report's id carries its creation time (trial documents keep the watermark for good).
  const finalize = (pdf: Buffer) =>
    finalizeCompanyPdf({ companyId: report.companyId, documentKey: `completionReport:${String(report._id)}`, createdAt: report._id.getTimestamp(), pdf });
  try {
    return await finalize(await renderPdfToBuffer(element(logoUrl)));
  } catch (error) {
    if ((error as { name?: string } | null)?.name === "TrialLimitError") throw error;
    if (!logoUrl) throw error;
    return finalize(await renderPdfToBuffer(element(null)));
  }
}
