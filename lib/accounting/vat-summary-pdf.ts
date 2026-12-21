/**
 * Client spec 21 Dec 2026 §4.3: the « Récapitulatif TVA » PDF of a month / quarter / year (same data as the CSV /
 * Excel summary: issued invoices and credit notes = collected, expenses = deductible), with the breakdown by rate.
 * Server-only.
 */
import type { DocumentProps } from "@react-pdf/renderer";
import React from "react";

import { loadRawAccountingRows } from "@/db/repository/accountant-exports";
import { finalizeCompanyPdf } from "@/db/repository/trial-documents";
import { buildVatRateBreakdown } from "@/lib/accounting/vat-rates";
import { resolveFinancialPeriod, type FinancialPeriodSelection } from "@/lib/financial-periods";
import { translate, type TranslationLocale } from "@/lib/i18n/messages";
import { companyBlock } from "@/lib/pdf/company-block";
import { renderPdfToBuffer } from "@/lib/pdf/pdfkit-sync-deflate";
import { VatSummaryPdf, type VatSummaryPdfData } from "@/lib/pdf/VatSummaryPdf";
import { formatCurrencyFromCents } from "@/lib/price";

type ExportType = "all" | "purchase" | "sale";

const money = (cents: number, locale: TranslationLocale) => formatCurrencyFromCents(cents, locale === "fr" ? "fr-FR" : "en-GB");
const rateText = (rate: number, locale: TranslationLocale) => `${new Intl.NumberFormat(locale === "fr" ? "fr-FR" : "en-GB", { maximumFractionDigits: 2 }).format(rate)} %`;
const dayText = (date: Date, locale: TranslationLocale) => new Intl.DateTimeFormat(locale === "fr" ? "fr-FR" : "en-GB", { dateStyle: "short", timeZone: "UTC" }).format(date);

/** « 1er trimestre 2027 », « mars 2027 », « Année 2027 », « du 01/01/2027 au 15/02/2027 ». */
export function vatPeriodLabel(selection: FinancialPeriodSelection, locale: TranslationLocale, now: Date = new Date()): { label: string; year: number } {
  const range = resolveFinancialPeriod(selection, now);
  const year = range.startDate.getUTCFullYear();
  if (range.kind === "month") {
    const label = new Intl.DateTimeFormat(locale === "fr" ? "fr-FR" : "en-GB", { month: "long", year: "numeric", timeZone: "UTC" }).format(range.startDate);
    return { label: label.charAt(0).toUpperCase() + label.slice(1), year };
  }
  if (range.kind === "quarter") {
    const quarter = Math.floor(range.startDate.getUTCMonth() / 3) + 1;
    return { label: translate(locale, `vatSummary.pdf.quarter${quarter}`, { year }), year };
  }
  if (range.kind === "year") return { label: translate(locale, "vatSummary.pdf.year", { year }), year };
  const last = new Date(range.endDateExclusive.getTime() - 86_400_000);
  return { label: translate(locale, "vatSummary.pdf.range", { from: dayText(range.startDate, locale), to: dayText(last, locale) }), year };
}

export function vatSummaryFileName(periodLabel: string, locale: TranslationLocale): string {
  const base = `${translate(locale, "vatSummary.pdf.fileBase")} ${periodLabel}`;
  return `${base.normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/[^A-Za-z0-9]+/g, "_").replace(/^_+|_+$/g, "")}.pdf`;
}

export type VatSummaryPdfResult =
  | { success: true; data: { pdf: Buffer; fileName: string; periodLabel: string; year: number } }
  | { success: false; status: number; message: string };

export async function renderVatSummaryPdf(params: {
  companyId: string;
  locale: TranslationLocale;
  type: ExportType;
  status?: string;
  categoryId?: string;
  period: FinancialPeriodSelection | null;
  now?: Date;
}): Promise<VatSummaryPdfResult> {
  const now = params.now ?? new Date();
  const period: FinancialPeriodSelection = params.period ?? { kind: "quarter", year: now.getUTCFullYear(), quarter: Math.floor(now.getUTCMonth() / 3) + 1 };
  const loaded = await loadRawAccountingRows({ companyId: params.companyId, locale: params.locale, type: params.type, status: params.status, categoryId: params.categoryId, period });
  if (!loaded.success) return loaded;
  const rows = loaded.data;
  const t = (key: string, vars?: Record<string, string | number>) => translate(params.locale, `vatSummary.pdf.${key}`, vars);
  const sales = rows.filter((row) => row.type === "sale");
  const purchases = rows.filter((row) => row.type === "purchase");
  const sum = (list: typeof rows, pick: (row: (typeof rows)[number]) => number) => list.reduce((total, row) => total + pick(row), 0);
  const salesExcl = sum(sales, (row) => row.excludingVatCents);
  const salesVat = sum(sales, (row) => row.vatCents);
  const purchaseExcl = sum(purchases, (row) => row.excludingVatCents);
  const purchaseVat = sum(purchases, (row) => row.vatCents);
  const balance = salesVat - purchaseVat;
  const m = (cents: number) => money(cents, params.locale);
  const breakdown = buildVatRateBreakdown(rows);
  const { label: periodLabel, year } = vatPeriodLabel(period, params.locale, now);
  const company = await companyBlock(params.companyId);

  const data = (logoUrl: string | null): VatSummaryPdfData => ({
    title: t("title"),
    periodLabel,
    scopeLabel: params.type === "all" ? null : t(params.type === "sale" ? "scopeSales" : "scopePurchases"),
    company: { name: company.name, rows: company.rows, logoUrl },
    summary: {
      title: t("summaryTitle"),
      headers: [t("colSection"), t("colEntries"), t("colExcl"), t("colVat"), t("colIncl")],
      rows: [
        { cells: [t("collected"), String(sales.length), m(salesExcl), m(salesVat), m(sum(sales, (row) => row.includingVatCents))] },
        { cells: [t("deductible"), String(purchases.length), m(purchaseExcl), m(purchaseVat), m(sum(purchases, (row) => row.includingVatCents))] },
        { cells: [balance > 0 ? t("balancePayable") : balance < 0 ? t("balanceCredit") : t("balanceNil"), String(rows.length), m(salesExcl - purchaseExcl), m(balance), "–"], strong: true },
      ],
    },
    rates: {
      title: t("ratesTitle"),
      headers: [t("colRate"), t("colSalesBase"), t("colCollected"), t("colPurchaseBase"), t("colDeductible"), t("colBalance")],
      rows: breakdown.map((row) => ({
        cells: [rateText(row.rate, params.locale), m(row.salesBase), m(row.collected), m(row.purchaseBase), m(row.deductible), m(row.balance)],
        muted: row.salesBase === 0 && row.purchaseBase === 0 && row.collected === 0 && row.deductible === 0,
      })),
      total: [t("total"), m(salesExcl), m(salesVat), m(purchaseExcl), m(purchaseVat), m(balance)],
    },
    balance: { label: balance > 0 ? t("balancePayable") : balance < 0 ? t("balanceCredit") : t("balanceNil"), value: m(Math.abs(balance)) },
    note: t("note"),
    footer: t("footer", { company: company.name, date: dayText(now, params.locale) }),
  });
  const element = (logoUrl: string | null) => React.createElement(VatSummaryPdf, { data: data(logoUrl) }) as unknown as React.ReactElement<DocumentProps>;
  const finalize = (pdf: Buffer) => finalizeCompanyPdf({ companyId: params.companyId, documentKey: `vatSummary:${periodLabel}`, createdAt: now, pdf });
  let pdf: Buffer;
  try {
    pdf = await finalize(await renderPdfToBuffer(element(company.logoUrl)));
  } catch (error) {
    if ((error as { name?: string } | null)?.name === "TrialLimitError" || !company.logoUrl) throw error;
    pdf = await finalize(await renderPdfToBuffer(element(null)));
  }
  return { success: true, data: { pdf, fileName: vatSummaryFileName(periodLabel, params.locale), periodLabel, year } };
}
