/**
 * M10/F1: pure helpers of the Super Admin "Data export" panel (unit tested in tests/unit/exports/export-ui.test.ts).
 */
export type ExportUiStatus = "queued" | "running" | "ready" | "failed" | "expired";

export type ExportUiItem = {
  id: string;
  status: ExportUiStatus;
  expiresAt: string | null;
};

export const EXPORT_POLL_MS = 5_000;

export function isExportPending(status: ExportUiStatus): boolean {
  return status === "queued" || status === "running";
}

/** SWR refreshInterval: poll every 5 s while any export is queued or running, else stop. */
export function exportRefreshInterval(items: ExportUiItem[] | undefined): number {
  return (items ?? []).some((item) => isExportPending(item.status)) ? EXPORT_POLL_MS : 0;
}

/** Download only when ready and not expired (the server re-checks; this keeps the button honest between polls). */
export function canDownloadExport(item: ExportUiItem, now: Date = new Date()): boolean {
  if (item.status !== "ready") return false;
  if (!item.expiresAt) return true;
  const expiry = new Date(item.expiresAt).getTime();
  return Number.isFinite(expiry) && expiry > now.getTime();
}

/** "0 B", "512 B", "1.5 KB", "12.3 MB", "1.2 GB" (FR uses a decimal comma and "o" units: Ko, Mo, Go). */
export function formatExportSize(bytes: number, locale: "en" | "fr"): string {
  const units = locale === "fr" ? ["o", "Ko", "Mo", "Go", "To"] : ["B", "KB", "MB", "GB", "TB"];
  let value = Math.max(0, Number(bytes) || 0);
  let unit = 0;
  while (value >= 1024 && unit < units.length - 1) {
    value /= 1024;
    unit += 1;
  }
  const text = unit === 0 ? String(Math.round(value)) : value.toFixed(value >= 100 ? 0 : 1);
  return `${locale === "fr" ? text.replace(".", ",") : text} ${units[unit]}`;
}

export function formatExportDate(value: string | null | undefined, locale: "en" | "fr"): string {
  if (!value) return "-";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "-";
  return date.toLocaleString(locale === "fr" ? "fr-FR" : "en-GB", { day: "2-digit", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit" });
}
