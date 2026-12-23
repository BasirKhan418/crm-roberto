/**
 * M03/F6: pure helpers of the /profitability page (client-safe): period → API range, column sorting and the
 * client-side CSV export (UTF-8 BOM so Excel reads accents; cells starting with = + - @ are prefixed with ' so a
 * project name can never run as a spreadsheet formula, M03-D65).
 */
import { resolveFinancialPeriod, type FinancialPeriodSelection } from "@/lib/financial-periods";

export const PROFITABILITY_SORT_KEYS = ["label", "contractValue", "revenue", "totalCost", "margin", "marginPct", "projectedMargin", "labourHours"] as const;
export type ProfitabilitySortKey = (typeof PROFITABILITY_SORT_KEYS)[number];
export type SortDirection = "asc" | "desc";

export type ReportRow = {
  key: string;
  label: string;
  revenue: number;
  totalCost: number;
  margin: number | null;
  marginPct: number | null;
  contractValue: number | null;
  projectedMargin: number | null;
  labourHours: number;
  [extra: string]: unknown;
};

/**
 * Selected period → inclusive API range {from, to} ("YYYY-MM-DD"; `to` = exclusive end − 1 day), or null while a
 * custom period is incomplete or reversed (resolveFinancialPeriod throws then).
 */
export function periodToRange(selection: FinancialPeriodSelection, now: Date = new Date()): { from: string; to: string } | null {
  let range;
  try {
    range = resolveFinancialPeriod(selection, now);
  } catch {
    return null;
  }
  const lastDay = new Date(range.endDateExclusive.getTime() - 24 * 60 * 60 * 1000);
  return { from: range.startDate.toISOString().slice(0, 10), to: lastDay.toISOString().slice(0, 10) };
}

/** Sorted copy. Text sorts with the locale collation; null amounts and percentages always go last. */
export function sortReportRows<T extends ReportRow>(rows: readonly T[], key: ProfitabilitySortKey, direction: SortDirection, locale: string): T[] {
  const factor = direction === "asc" ? 1 : -1;
  return [...rows].sort((a, b) => {
    if (key === "label") return factor * a.label.localeCompare(b.label, locale, { numeric: true, sensitivity: "base" });
    const left = a[key];
    const right = b[key];
    if (left === null && right === null) return 0;
    if (left === null) return 1;
    if (right === null) return -1;
    return factor * ((left as number) - (right as number));
  });
}

const FORMULA_START = /^[=+\-@\t\r]/;

/** One CSV cell: neutralises formulas, quotes when needed. Numbers are written as plain dot decimals. */
export function csvCell(value: string | number | null | undefined): string {
  if (value === null || value === undefined) return "";
  if (typeof value === "number") return Number.isFinite(value) ? String(value) : "";
  const text = FORMULA_START.test(value) ? `'${value}` : value;
  return /[",\n;]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
}

/** CSV text (with BOM) of `rows` with the given header labels and value getters, one line per row. */
export function buildReportCsv<T>(columns: ReadonlyArray<{ header: string; value: (row: T) => string | number | null | undefined }>, rows: readonly T[]): string {
  const lines = [columns.map((column) => csvCell(column.header)).join(",")];
  for (const row of rows) lines.push(columns.map((column) => csvCell(column.value(row))).join(","));
  return `﻿${lines.join("\n")}`;
}
