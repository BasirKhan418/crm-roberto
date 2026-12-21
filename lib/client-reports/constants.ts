/** Client spec 21 Dec 2026 §3.3 — client progress reports (« comptes rendus »). Pure. */
export const CLIENT_REPORT_STATUSES = ["draft", "sent"] as const;
export type ClientReportStatus = (typeof CLIENT_REPORT_STATUSES)[number];

/** How often the company wants to report to the client of a project (a reminder, never an automatic send). */
export const CLIENT_REPORT_FREQUENCIES = ["never", "weekly", "biweekly", "monthly", "custom"] as const;
export type ClientReportFrequency = (typeof CLIENT_REPORT_FREQUENCIES)[number];

export const CLIENT_REPORT_EVERY_DAYS_MAX = 365;
/** Photos offered in a draft / printed in the PDF. */
export const CLIENT_REPORT_PHOTOS_MAX = 24;
