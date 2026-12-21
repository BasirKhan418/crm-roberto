/**
 * Site journal: renders one daily report, or the reports of a date range, to a PDF buffer (server-only). Company block
 * from the company owner's profile (completion-report / vehicle-reception pattern); the reports from
 * loadDailyReportsForPdf (db/repository/daily-report.ts). Photos use the DISPLAY variant (EXIF stripped, ≤ 2048 px),
 * or, while it is not ready, the JPEG / PNG original (Client report 17 Dec 2026 I13/R27) or a JPEG converted from any
 * other original image (HEIC, WebP, large files: Client report 18 Dec 2026 I13),
 * at most DAILY_REPORT_PDF_PHOTOS_MAX per report (the rest listed by count). Texts in dailyReports.* (EN / FR).
 * A remote logo that fails to load is dropped and the render retried once.
 */
import type { DocumentProps } from "@react-pdf/renderer";
import React from "react";

import { resolveCompanyOwnerUserId } from "@/db/repository/company-owner";
import { getCompanyProfileByUserId } from "@/db/repository/cprofile";
import type { DailyReportPdfSource } from "@/db/repository/daily-report";
import { finalizeCompanyPdf } from "@/db/repository/trial-documents";
import { formatStructuredAddress } from "@/lib/address";
import { loadTenantScope } from "@/lib/company-scope";
import { DAILY_REPORT_PDF_PHOTOS_MAX } from "@/lib/daily-reports/constants";
import { reportWorkItemLabel, temperatureText } from "@/lib/daily-reports/helpers";
import { translate, type TranslationLocale } from "@/lib/i18n/messages";
import { dailyReportHeadcountText, translatePlural } from "@/lib/i18n/plural";
import {
  DailyReportPdfTemplate,
  type DailyReportPdfData,
  type DailyReportPdfReport,
} from "@/lib/pdf/DailyReportPdfTemplate";
import { renderPdfToBuffer } from "@/lib/pdf/pdfkit-sync-deflate";
import { getStorageDriver } from "@/lib/storage/driver";

import type mongoose from "mongoose";

const has = (value: unknown): value is string =>
  typeof value === "string" && value.trim().length > 0;

/** "lundi 15 décembre 2026" / "Monday 15 December 2026" of a "YYYY-MM-DD" day. */
export function formatReportDay(
  day: string,
  locale: TranslationLocale,
): string {
  const text = new Intl.DateTimeFormat(locale === "fr" ? "fr-FR" : "en-GB", {
    timeZone: "UTC",
    weekday: "long",
    day: "numeric",
    month: "long",
    year: "numeric",
  }).format(new Date(`${day}T00:00:00.000Z`));
  return text.charAt(0).toUpperCase() + text.slice(1);
}

/** DD/MM/YYYY of a "YYYY-MM-DD" day. */
function shortDay(day: string): string {
  return `${day.slice(8, 10)}/${day.slice(5, 7)}/${day.slice(0, 4)}`;
}

/** DD/MM/YYYY HH:mm in Europe/Luxembourg. */
function formatInstant(value: string | Date): string {
  return new Intl.DateTimeFormat("en-GB", {
    timeZone: "Europe/Luxembourg",
    day: "2-digit",
    month: "2-digit",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  })
    .format(new Date(value))
    .replace(",", "");
}

function hoursText(hours: number, locale: TranslationLocale): string {
  const text = String(Math.round(hours * 100) / 100);
  return `${locale === "fr" ? text.replace(".", ",") : text} h`;
}

async function readObject(key: string): Promise<Buffer | null> {
  try {
    const stream = await getStorageDriver().getObjectStream(key);
    const chunks: Buffer[] = [];
    for await (const chunk of stream)
      chunks.push(
        Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk as Uint8Array),
      );
    return Buffer.concat(chunks);
  } catch {
    return null;
  }
}

/** Originals larger than this are not decoded for a PDF (same ceiling as the media processor). */
const PDF_ORIGINAL_DECODE_MAX_BYTES = 60 * 1024 * 1024;
const PDF_PHOTO_MAX_PX = 1600;

/**
 * Client report 18 Dec 2026 I13: JPEG (longest side ≤ 1600 px, EXIF orientation applied, no metadata) of an original
 * image of any supported type; HEIC / HEIF goes through lib/media/heic.ts first (sharp's libvips cannot decode it).
 * Null when the object is missing, too large or not decodable (the photo is then listed by count). Never throws.
 * sharp / heic-convert are loaded with dynamic imports (no native module at the top level of a route).
 */
export async function convertOriginalForPdf(original: {
  key: string;
  mimeType: string;
  sizeBytes: number | null;
}): Promise<Buffer | null> {
  try {
    if (
      typeof original.sizeBytes === "number" &&
      original.sizeBytes > PDF_ORIGINAL_DECODE_MAX_BYTES
    )
      return null;
    const bytes = await readObject(original.key);
    if (!bytes || bytes.length === 0 || bytes.length > PDF_ORIGINAL_DECODE_MAX_BYTES)
      return null;
    const mime = original.mimeType.toLowerCase();
    const decodable =
      mime === "image/heic" || mime === "image/heif"
        ? await (await import("@/lib/media/heic")).convertHeicToJpeg(bytes)
        : bytes;
    const sharp = (await import("sharp")).default;
    return await sharp(decodable, { failOn: "error" })
      .rotate()
      .resize({
        width: PDF_PHOTO_MAX_PX,
        height: PDF_PHOTO_MAX_PX,
        fit: "inside",
        withoutEnlargement: true,
      })
      .flatten({ background: "#ffffff" })
      .jpeg({ quality: 82 })
      .toBuffer();
  } catch (error) {
    console.error("[daily-report:pdf] original not convertible", original.key, error);
    return null;
  }
}

/** A photo source for a PDF: the display rendition, else the JPEG / PNG original, else any original converted. */
export type PdfPhotoSource = {
  displayKey: string | null;
  fallback: { key: string; mimeType: "image/jpeg" | "image/png" } | null;
  original: { key: string; mimeType: string; sizeBytes: number | null } | null;
};

/**
 * The bytes to embed for one photo, or null (then it is listed by count). Client report 17 Dec 2026 I13/R27: a photo
 * whose display rendition is not ready (or unreadable) falls back to its JPEG / PNG original (size-capped by the
 * repository); 18 Dec 2026 I13: any other original image (HEIC / HEIF, WebP, a large JPEG / PNG) is converted to a
 * JPEG that fits the page. Shared by the site journal and the client progress report (§3.3).
 */
export async function loadPdfPhoto(photo: PdfPhotoSource): Promise<{ bytes: Buffer; mimeType: string } | null> {
  if (photo.displayKey) {
    const bytes = await readObject(photo.displayKey);
    if (bytes && bytes.length > 0) return { bytes, mimeType: "image/jpeg" };
  }
  if (photo.fallback) {
    const bytes = await readObject(photo.fallback.key);
    if (bytes && bytes.length > 0) return { bytes, mimeType: photo.fallback.mimeType };
  }
  if (photo.original) {
    const converted = await convertOriginalForPdf(photo.original);
    if (converted) return { bytes: converted, mimeType: "image/jpeg" };
  }
  return null;
}

export async function renderDailyReportPdf(params: {
  locale: TranslationLocale;
  companyId: mongoose.Types.ObjectId;
  source: DailyReportPdfSource;
  /** Range PDF: the requested period (null = one report). */
  period: { from: string; to: string } | null;
  generatedAt?: Date;
}): Promise<Buffer> {
  const { locale, source, companyId } = params;
  const t = (key: string, vars?: Record<string, string | number>) =>
    translate(locale, `dailyReports.${key}`, vars);
  const none = t("pdf.none");

  const scope = await loadTenantScope(companyId);
  const owner = await resolveCompanyOwnerUserId({
    userId: String(companyId),
    companyId,
  });
  const profileResult = await getCompanyProfileByUserId(scope, owner);
  const profile = (
    profileResult.success ? profileResult.profile : null
  ) as Record<string, string | null | undefined> | null;
  const companyAddress =
    formatStructuredAddress({
      streetNumber: profile?.streetNumber,
      streetName: profile?.streetName,
      postalCode: profile?.postalCode,
      city: profile?.city,
      country: profile?.country,
    }) ??
    profile?.address ??
    null;

  const reports: DailyReportPdfReport[] = [];
  for (const report of source.reports) {
    const photos: DailyReportPdfReport["photos"]["items"] = [];
    let listed = 0;
    for (const photo of report.photos) {
      if (photos.length >= DAILY_REPORT_PDF_PHOTOS_MAX) {
        listed += 1;
        continue;
      }
      const image = await loadPdfPhoto(photo);
      if (image)
        photos.push({
          dataUrl: `data:${image.mimeType};base64,${image.bytes.toString("base64")}`,
          caption: photo.name,
        });
      else listed += 1;
    }
    const weather = [
      report.weather.condition
        ? t(`weather.${report.weather.condition}`)
        : null,
      temperatureText(
        report.weather.temperatureMin,
        report.weather.temperatureMax,
        locale,
      ),
    ]
      .filter(has)
      .join(" · ");
    const stoppage = report.weatherStoppage.stopped
      ? report.weatherStoppage.hours != null
        ? t("pdf.stoppageHours", {
            hours: hoursText(report.weatherStoppage.hours, locale),
          })
        : t("pdf.stoppageYes")
      : t("pdf.stoppageNo");
    const workItems = report.workItems
      .map((item) =>
        reportWorkItemLabel(item, report.progressLines, {
          locale,
          doneLabel: t("form.progressCompleted"),
        }),
      )
      .filter(has);
    const workText = [
      report.workDone,
      workItems.length
        ? `${t("pdf.linkedWorkItems")} : ${workItems.join(" ; ")}`
        : null,
    ]
      .filter(has)
      .join("\n\n");
    reports.push({
      dateLabel: formatReportDay(report.date, locale),
      statusLabel: t(`status.${report.status}`),
      validated: report.status === "validated",
      facts: [
        { label: t("form.weather"), value: weather || none },
        { label: t("form.stoppage"), value: stoppage },
        {
          label: t("pdf.headcount"),
          // Client report 17 Dec 2026 I13/R27: "1 salarié, 0 sous-traitant" (singular / plural agreement).
          value: dailyReportHeadcountText(locale, report.staffCount),
        },
      ],
      staff: {
        title: t("form.staff"),
        empty: none,
        rows: [
          ...(report.staff.length
            ? [
                `${t("pdf.companyStaff")} : ${report.staff.map((member) => member.name || "?").join(", ")}`,
              ]
            : []),
          ...report.subcontractors.map(
            (sub) =>
              `${sub.name} : ${translatePlural(locale, "dailyReports.pdf.people", sub.headcount)}`,
          ),
        ],
      },
      sections: [
        { title: t("form.workDone"), text: workText },
        {
          title: t("form.problems"),
          text: report.problems ?? "",
          highlight: true,
        },
        { title: t("form.deliveries"), text: report.deliveries ?? "" },
        { title: t("form.visitors"), text: report.visitors ?? "" },
      ].filter((section) => has(section.text)),
      photos: {
        title: t("form.photos"),
        items: photos,
        more:
          listed > 0
            ? translatePlural(locale, "dailyReports.pdf.morePhotos", listed)
            : null,
      },
      signature: [
        report.author?.name
          ? t("pdf.writtenBy", { name: report.author.name })
          : null,
        report.status === "validated" && report.validatedAt
          ? t("pdf.validatedBy", {
              name: report.validatedBy?.name || "?",
              date: formatInstant(report.validatedAt),
            })
          : null,
      ]
        .filter(has)
        .join(" · "),
    });
  }

  const siteAddress = source.project.siteAddress;
  const site = siteAddress
    ? [
        siteAddress.street,
        [siteAddress.postalCode, siteAddress.city].filter(has).join(" "),
      ]
        .filter(has)
        .join(", ")
    : "";
  const generatedAt = params.generatedAt ?? new Date();
  const data = (logoUrl: string | null): DailyReportPdfData => ({
    title: t("pdf.title"),
    company: {
      name: profile?.companyName || "",
      rows: [
        companyAddress,
        profile?.phone,
        profile?.businessEmail,
        profile?.vatNumber ? `TVA ${profile.vatNumber}` : null,
      ].filter(has),
      logoUrl,
    },
    project: {
      label: t("pdf.project"),
      value:
        [source.project.number, source.project.name].filter(has).join(" · ") ||
        none,
    },
    site: site ? { label: t("pdf.site"), value: site } : null,
    period:
      params.period && params.period.from !== params.period.to
        ? {
            label: t("pdf.period"),
            value: `${shortDay(params.period.from)} – ${shortDay(params.period.to)}`,
          }
        : null,
    reports,
    footer: t("pdf.footer", { date: formatInstant(generatedAt) }),
    pageLabel: (page, total) => t("pdf.page", { page, total }),
  });
  const element = (logoUrl: string | null) =>
    React.createElement(DailyReportPdfTemplate, {
      data: data(logoUrl),
    }) as unknown as React.ReactElement<DocumentProps>;
  const logoUrl = profile?.logoUrl || null;
  // One document key per report (single) or per range: regenerating the same PDF is not counted twice.
  const first = source.reports[0];
  const documentKey = params.period
    ? `dailyReport:${String(source.project._id)}:${params.period.from}:${params.period.to}`
    : `dailyReport:${first?._id ?? String(source.project._id)}`;
  const finalize = (pdf: Buffer) =>
    finalizeCompanyPdf({
      companyId,
      documentKey,
      createdAt: first?.createdAt ?? generatedAt,
      pdf,
    });
  try {
    return await finalize(await renderPdfToBuffer(element(logoUrl)));
  } catch (error) {
    if ((error as { name?: string } | null)?.name === "TrialLimitError")
      throw error;
    if (!logoUrl) throw error;
    return finalize(await renderPdfToBuffer(element(null)));
  }
}
