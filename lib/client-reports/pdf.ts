/**
 * Client spec 21 Dec 2026 §3.3: renders a client progress report to a PDF buffer (server-only). Letterhead from the
 * company profile (logo through PdfLogo, retried once without a remote logo that fails), the project block, the
 * report's figures and its selected photos (same fallbacks as the site journal). No prices.
 */
import type { DocumentProps } from "@react-pdf/renderer";
import mongoose from "mongoose";
import React from "react";

import Client from "@/db/models/Client";
import Project from "@/db/models/Project";
import { clientReportPhotos, type ClientReportView } from "@/db/repository/client-progress-report";
import { finalizeCompanyPdf } from "@/db/repository/trial-documents";
import { dayText } from "@/lib/client-reports/helpers";
import { translate, type TranslationLocale } from "@/lib/i18n/messages";
import { translatePlural } from "@/lib/i18n/plural";
import { ClientProgressReportPdf, type ClientReportPdfData } from "@/lib/pdf/ClientProgressReportPdf";
import { companyBlock } from "@/lib/pdf/company-block";
import { renderPdfToBuffer } from "@/lib/pdf/pdfkit-sync-deflate";
import { loadPdfPhoto } from "@/lib/pdf/render-daily-report";

type IdLike = string | mongoose.Types.ObjectId;
const has = (value: unknown): value is string => typeof value === "string" && value.trim().length > 0;

export function formatPercent(value: number, locale: TranslationLocale): string {
  return `${new Intl.NumberFormat(locale === "fr" ? "fr-FR" : "en-GB", { maximumFractionDigits: 2 }).format(value)} %`;
}

export type ClientReportProject = { number: string | null; name: string; address: string | null; clientName: string | null };

export async function clientReportProject(companyId: IdLike, projectId: IdLike): Promise<ClientReportProject> {
  const project = await Project.findOne({ _id: new mongoose.Types.ObjectId(String(projectId)), companyId: new mongoose.Types.ObjectId(String(companyId)) })
    .select("number name siteAddress clientId")
    .lean<{ number?: string; name?: string; clientId?: mongoose.Types.ObjectId; siteAddress?: { street?: string | null; postalCode?: string | null; city?: string | null } | null } | null>();
  const client = project?.clientId
    ? await Client.findOne({ _id: project.clientId, companyId: new mongoose.Types.ObjectId(String(companyId)) }).select("companyName fullName").lean<{ companyName?: string; fullName?: string } | null>()
    : null;
  const site = project?.siteAddress;
  const address = site ? [site.street, [site.postalCode, site.city].filter(has).join(" ")].filter(has).join(", ") || null : null;
  return { number: project?.number ?? null, name: project?.name ?? "", address, clientName: client?.companyName || client?.fullName || null };
}

export function clientReportTitle(report: Pick<ClientReportView, "number">, locale: TranslationLocale): string {
  return translate(locale, "clientReports.pdf.title", { number: report.number });
}

export function clientReportFileName(project: Pick<ClientReportProject, "number">, report: Pick<ClientReportView, "number">): string {
  return `compte-rendu-${report.number}${project.number ? `-${project.number}` : ""}.pdf`.replace(/[^A-Za-z0-9._-]+/g, "-");
}

export function clientReportPdfData(params: {
  report: ClientReportView;
  project: ClientReportProject;
  company: { name: string; rows: string[]; logoUrl: string | null };
  photos: Array<{ dataUrl: string; caption: string }>;
  morePhotos: number;
  locale: TranslationLocale;
}): ClientReportPdfData {
  const { report, project, locale } = params;
  const t = (key: string, vars?: Record<string, string | number>) => translate(locale, `clientReports.pdf.${key}`, vars);
  const plural = (key: string, count: number) => translatePlural(locale, `clientReports.pdf.${key}`, count);
  const period = report.periodFrom ? t("period", { from: dayText(report.periodFrom), to: dayText(report.periodTo) }) : t("periodUntil", { to: dayText(report.periodTo) });
  const blocks: ClientReportPdfData["blocks"] = [];
  blocks.push({
    title: t("extraWorks"),
    lines: report.extraWorks.length ? report.extraWorks.map((work) => `• ${work.title}${work.status ? ` — ${translate(locale, `amendments.status.${work.status}`)}` : ""}`) : [t("none")],
  });
  blocks.push({ title: t("weather"), lines: [report.weatherStopDays > 0 ? plural("weatherDays", report.weatherStopDays) : t("weatherNone")] });
  blocks.push({ title: t("reservations"), lines: report.reservations ? report.reservations.split("\n").filter(has) : [t("none")] });
  const plannedEnd = report.forecast.plannedEnd ? dayText(report.forecast.plannedEnd) : null;
  const estimate = report.forecast.lateDays > 0 ? plural("forecastLate", report.forecast.lateDays) : t("forecastOnTime");
  return {
    title: clientReportTitle(report, locale),
    company: params.company,
    project: { label: t("project"), name: [project.number, project.name].filter(has).join(" — "), rows: [project.address, project.clientName ? t("client", { name: project.clientName }) : null].filter(has) },
    facts: [
      { label: t("reportNumber"), value: String(report.number) },
      { label: t("periodLabel"), value: period },
      { label: t("date"), value: dayText((report.sentAt ?? new Date().toISOString()).slice(0, 10)) },
    ],
    message: report.message,
    progress: {
      title: t("progress"),
      overallLabel: t("overall"),
      overall: report.globalPercent,
      overallText: formatPercent(report.globalPercent, locale),
      sections: report.sections.map((section) => ({ label: section.label, percent: section.percent, text: formatPercent(section.percent, locale) })),
    },
    blocks,
    forecast: { title: t("forecast"), lines: [plannedEnd ? t("plannedEnd", { date: plannedEnd }) : t("noPlannedEnd"), estimate], note: t("estimateNote") },
    photos: params.photos.length ? { title: t("photos"), items: params.photos, more: params.morePhotos > 0 ? plural("morePhotos", params.morePhotos) : null } : null,
    footer: [params.company.name, ...params.company.rows].join(" · "),
  };
}

/** PDF_PHOTOS_MAX photos are printed (the rest counted). */
const PDF_PHOTOS_MAX = 12;

export async function renderClientReportPdf(params: { companyId: IdLike; report: ClientReportView; locale: TranslationLocale; now?: Date }): Promise<{ pdf: Buffer; fileName: string; project: ClientReportProject }> {
  const [company, project, sources] = await Promise.all([
    companyBlock(params.companyId),
    clientReportProject(params.companyId, params.report.projectId),
    clientReportPhotos(params.companyId, params.report.projectId, params.report.photoIds.map((id) => new mongoose.Types.ObjectId(id))),
  ]);
  const photos: Array<{ dataUrl: string; caption: string }> = [];
  let more = 0;
  for (const source of sources) {
    if (photos.length >= PDF_PHOTOS_MAX) {
      more += 1;
      continue;
    }
    const image = await loadPdfPhoto(source);
    if (image) photos.push({ dataUrl: `data:${image.mimeType};base64,${image.bytes.toString("base64")}`, caption: source.caption });
    else more += 1;
  }
  const element = (logoUrl: string | null) =>
    React.createElement(ClientProgressReportPdf, {
      data: clientReportPdfData({ report: params.report, project, company: { name: company.name, rows: company.rows, logoUrl }, photos, morePhotos: more, locale: params.locale }),
    }) as unknown as React.ReactElement<DocumentProps>;
  const finalize = (pdf: Buffer) => finalizeCompanyPdf({ companyId: params.companyId, documentKey: `clientReport:${params.report._id}`, createdAt: params.now ?? new Date(), pdf });
  let pdf: Buffer;
  try {
    pdf = await finalize(await renderPdfToBuffer(element(company.logoUrl)));
  } catch (error) {
    if ((error as { name?: string } | null)?.name === "TrialLimitError" || !company.logoUrl) throw error;
    pdf = await finalize(await renderPdfToBuffer(element(null)));
  }
  return { pdf, fileName: clientReportFileName(project, params.report), project };
}
