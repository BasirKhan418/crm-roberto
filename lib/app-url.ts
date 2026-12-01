/** M03: absolute base URL of the app for links in emails, ICS feeds and share links (no trailing slash). */
export function appBaseUrl(requestOrigin?: string | null): string {
  const configured = process.env.NEXT_PUBLIC_APP_URL?.trim();
  const base = configured || requestOrigin || "http://localhost:3000";
  return base.replace(/\/+$/, "");
}
