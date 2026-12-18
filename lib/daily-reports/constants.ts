/**
 * Site journal (« Journal de chantier »): one dated daily report per project and day. Shared by the model, the
 * validators, the repository, the PDF and the UI (no server import: client-safe).
 */

/** Weather of the day (one condition). Labels in dailyReports.weather.* (EN / FR). */
export const DAILY_REPORT_WEATHER = [
  "sunny",
  "partly_cloudy",
  "cloudy",
  "rain",
  "storm",
  "snow",
  "wind",
  "frost",
  "fog",
  "heat",
] as const;
export type DailyReportWeather = (typeof DAILY_REPORT_WEATHER)[number];

export const DAILY_REPORT_STATUSES = ["draft", "validated"] as const;
export type DailyReportStatus = (typeof DAILY_REPORT_STATUSES)[number];

export const DAILY_REPORT_TEXT_MAX = 5000;
export const DAILY_REPORT_NAME_MAX = 120;
export const DAILY_REPORT_STAFF_MAX = 100;
export const DAILY_REPORT_SUBCONTRACTORS_MAX = 30;
export const DAILY_REPORT_HEADCOUNT_MAX = 500;
export const DAILY_REPORT_WORK_ITEMS_MAX = 100;
export const DAILY_REPORT_MEDIA_MAX = 30;
/** Client report 18 Dec 2026 I13: same-day photos one report may leave out. */
export const DAILY_REPORT_EXCLUDED_MEDIA_MAX = 200;
/** A weather stoppage is at most one working day. */
export const DAILY_REPORT_STOPPAGE_HOURS_MAX = 24;
export const DAILY_REPORT_TEMPERATURE_MIN = -50;
export const DAILY_REPORT_TEMPERATURE_MAX = 60;
/** Longest range of one list request / one range PDF (days, inclusive). */
export const DAILY_REPORT_RANGE_MAX_DAYS = 92;
/** Photos printed per report in the PDF (the rest are listed by name). */
export const DAILY_REPORT_PDF_PHOTOS_MAX = 12;
/**
 * Client report 17 Dec 2026 I13/R27: largest original (JPEG / PNG) embedded in a PDF when the photo's display
 * rendition is not ready yet. Larger originals are listed by count only.
 */
export const DAILY_REPORT_PDF_ORIGINAL_MAX_BYTES = 8 * 1024 * 1024;
/** Reports in one range PDF. */
export const DAILY_REPORT_PDF_REPORTS_MAX = 62;
