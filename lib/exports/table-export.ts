/**
 * M02/B3: shared CSV / XLSX table writers, extracted unchanged from db/repository/accountant-exports.ts
 * (accounting exports produce byte-identical output) and reused by the list exports.
 */
import * as XLSX from "xlsx";

export type ExportRow = Record<string, string | number>;

export type WorkbookSheet = {
  name: string;
  rows: ExportRow[];
  headers?: string[];
};

/**
 * M10 security review (A03, CSV formula injection): a TEXT cell starting with = + - @ TAB or CR is prefixed with an
 * apostrophe so spreadsheet apps show it as text instead of running it as a formula. Numbers (and numeric strings
 * such as "-12.50") are left untouched so amounts keep their exact bytes.
 */
const FORMULA_START = /^[=+\-@\t\r]/;
const NUMERIC_TEXT = /^[+-]?(\d+([.,]\d+)?|[.,]\d+)$/;

export function neutralizeFormulaCell(value: unknown): unknown {
  if (typeof value !== "string" || !FORMULA_START.test(value) || NUMERIC_TEXT.test(value.trim())) return value;
  return `'${value}`;
}

export function escapeCsvCell(value: unknown, delimiter: "," | ";" = ",") {
  const normalized = String(neutralizeFormulaCell(value) ?? "");
  // With the ";" delimiter a decimal comma ("12,50") needs no quotes; text with ";", quotes or new lines still does.
  const needsQuotes = delimiter === ";" ? /[";\n\r]/ : /[",\n;]/;
  if (needsQuotes.test(normalized)) {
    return `"${normalized.replace(/"/g, '""')}"`;
  }

  return normalized;
}

export function sanitizeWorksheetName(name: string, usedNames: Set<string>) {
  const stripped = name.replace(/[\\/?*\[\]:]/g, " ").trim() || "Sheet";
  let candidate = stripped.slice(0, 31);
  let suffix = 2;

  while (usedNames.has(candidate)) {
    const suffixLabel = ` ${suffix}`;
    candidate = `${stripped.slice(0, Math.max(0, 31 - suffixLabel.length))}${suffixLabel}`;
    suffix += 1;
  }

  usedNames.add(candidate);
  return candidate;
}

export function buildWorksheetHeaders(rows: ExportRow[], headers?: string[]) {
  if (headers && headers.length > 0) {
    return headers;
  }

  return rows.length > 0 ? Object.keys(rows[0]) : [];
}

export function buildWorksheetColumnWidths(headers: string[], rows: ExportRow[]) {
  return headers.map((header) => {
    const widestCell = rows.reduce((maxWidth, row) => {
      const valueWidth = String(row[header] ?? "").length;
      return Math.max(maxWidth, valueWidth);
    }, header.length);

    return { wch: Math.min(48, Math.max(12, widestCell + 2)) };
  });
}

export function buildCsvBuffer<T extends Record<string, unknown>>(rows: T[]) {
  if (rows.length === 0) {
    return Buffer.from("", "utf-8");
  }

  const headers = Object.keys(rows[0]);
  const lines = [headers.join(",")];

  for (const row of rows) {
    lines.push(headers.map((header) => escapeCsvCell(row[header])).join(","));
  }

  return Buffer.from(lines.join("\n"), "utf-8");
}

export function buildWorkbookXlsxBuffer(sheets: WorkbookSheet[]) {
  const workbook = XLSX.utils.book_new();
  const usedNames = new Set<string>();

  for (const sheet of sheets) {
    const headers = buildWorksheetHeaders(sheet.rows, sheet.headers);
    const worksheet = XLSX.utils.json_to_sheet(sheet.rows, headers.length > 0 ? { header: headers } : undefined);

    if (headers.length > 0) {
      worksheet["!cols"] = buildWorksheetColumnWidths(headers, sheet.rows);
      if (worksheet["!ref"]) {
        worksheet["!autofilter"] = { ref: worksheet["!ref"] };
      }
    }

    XLSX.utils.book_append_sheet(workbook, worksheet, sanitizeWorksheetName(sheet.name, usedNames));
  }

  return XLSX.write(workbook, { type: "buffer", bookType: "xlsx" });
}

/**
 * M02: CSV with explicit headers (written even when there are no rows) and a UTF-8 BOM so Excel
 * reads accented French headers correctly. Used by the list exports only.
 */
export function buildTableCsvBuffer(headers: string[], rows: ExportRow[], options: CsvOptions = {}) {
  const delimiter = options.delimiter ?? ",";
  const cell = (value: unknown) =>
    escapeCsvCell(options.decimalComma && typeof value === "number" && Number.isFinite(value) ? String(value).replace(".", ",") : value, delimiter);
  const lines = [headers.map((header) => escapeCsvCell(header, delimiter)).join(delimiter)];
  for (const row of rows) {
    lines.push(headers.map((header) => cell(row[header])).join(delimiter));
  }
  return Buffer.from(`﻿${lines.join("\n")}`, "utf-8");
}

/**
 * Client report I5: Excel in French (and most European locales) splits CSV on ";" and reads "12,50" as a number;
 * with "," it shows everything in column A. French list exports use these options.
 */
export type CsvOptions = { delimiter?: "," | ";"; decimalComma?: boolean };
export const FRENCH_CSV_OPTIONS: CsvOptions = { delimiter: ";", decimalComma: true };
