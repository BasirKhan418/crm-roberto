/** Support / feedback requests (pure, client-safe). Same rules as ROBYGEST's feedback. */
export const FEEDBACK_TYPES = ["bug", "suggestion", "question", "blocking_issue"] as const;
export type FeedbackType = (typeof FEEDBACK_TYPES)[number];

export const FEEDBACK_MAX_MESSAGE_LENGTH = 5000;
export const FEEDBACK_MAX_SCREENSHOTS = 5;
export const FEEDBACK_MAX_SCREENSHOT_BYTES = 10 * 1024 * 1024;
export const FEEDBACK_SCREENSHOT_MIME_TYPES = ["image/jpeg", "image/png", "image/webp", "image/heic", "image/heif"] as const;
export const FEEDBACK_SCREENSHOT_ACCEPT = "image/jpeg,image/png,image/webp,image/heic,image/heif,image/*";

export function isFeedbackScreenshotType(mimeType: string): boolean {
  return (FEEDBACK_SCREENSHOT_MIME_TYPES as readonly string[]).includes(mimeType.toLowerCase());
}

/** CRM path → the module key of `feedback.modules.*` (most specific first). */
const MODULE_PATHS: ReadonlyArray<readonly [string, string]> = [
  ["/settings", "settings"],
  ["/profile", "profile"],
  ["/dashboard", "dashboard"],
  ["/construction", "construction"],
  ["/field", "field"],
  ["/clients", "clients"],
  ["/contacts", "clients"],
  ["/suppliers", "suppliers"],
  ["/catalogue", "catalogue"],
  ["/quotes", "quotes"],
  ["/invoices", "invoices"],
  ["/expenses", "expenses"],
  ["/tickets", "tickets"],
  ["/projects", "projects"],
  ["/tasks", "tasks"],
  ["/calendar", "calendar"],
  ["/documents", "documents"],
  ["/profitability", "profitability"],
  ["/tenders", "tenders"],
  ["/planning", "planning"],
  ["/team", "absences"],
  ["/fleet", "planning"],
  ["/hr", "hr"],
  ["/my-hr", "hr"],
  ["/materials", "materials"],
  ["/purchase-orders", "purchaseOrders"],
  ["/notes", "notes"],
  ["/exports", "exports"],
];

export function feedbackModuleKey(pathname: string): string {
  const path = (pathname.split("?")[0] ?? "/").replace(/\/$/, "") || "/";
  return MODULE_PATHS.find(([prefix]) => path === prefix || path.startsWith(`${prefix}/`))?.[1] ?? "application";
}
