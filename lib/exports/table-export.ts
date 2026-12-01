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

export function escapeCsvCell(value: unknown) {
  const normalized = String(value ?? "");
  if (/[",\n;]/.test(normalized)) {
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
export function buildTableCsvBuffer(headers: string[], rows: ExportRow[]) {
  const lines = [headers.map((header) => escapeCsvCell(header)).join(",")];
  for (const row of rows) {
    lines.push(headers.map((header) => escapeCsvCell(row[header])).join(","));
  }
  return Buffer.from(`﻿${lines.join("\n")}`, "utf-8");
}
