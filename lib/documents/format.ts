/**
 * M03/F5: client-safe display helpers for documents (file size, icon family by MIME type).
 */
export type FileKind = "pdf" | "image" | "sheet" | "text" | "archive" | "drawing" | "other";

/** "1.2 MB" / "1,2 Mo" (base 1024, one decimal above 1 KB). */
export function formatFileSize(locale: "en" | "fr", bytes: number | null | undefined): string {
  if (typeof bytes !== "number" || !Number.isFinite(bytes) || bytes < 0) return "";
  const units = locale === "fr" ? ["o", "Ko", "Mo", "Go"] : ["B", "KB", "MB", "GB"];
  let value = bytes;
  let unit = 0;
  while (value >= 1024 && unit < units.length - 1) {
    value /= 1024;
    unit += 1;
  }
  const number = new Intl.NumberFormat(locale === "fr" ? "fr-FR" : "en-GB", { maximumFractionDigits: unit === 0 ? 0 : 1 }).format(value);
  return `${number} ${units[unit]}`;
}

export function fileKind(mimeType: string | null | undefined, fileName?: string | null): FileKind {
  const mime = String(mimeType ?? "").toLowerCase();
  const extension = String(fileName ?? "").split(".").pop()?.toLowerCase() ?? "";
  if (mime === "application/pdf") return "pdf";
  if (mime === "image/vnd.dwg" || mime === "application/acad" || mime === "application/dxf" || extension === "dwg" || extension === "dxf") return "drawing";
  if (mime.startsWith("image/")) return "image";
  if (mime.includes("spreadsheet") || mime.includes("excel") || mime === "text/csv") return "sheet";
  if (mime.includes("zip")) return "archive";
  if (mime.startsWith("text/") || mime.includes("word") || mime.includes("document") || mime.includes("presentation") || mime.includes("powerpoint")) return "text";
  return "other";
}
