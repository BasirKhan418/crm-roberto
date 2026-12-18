/**
 * Client report 18 Dec 2026 (deployment): the build of the running web app, readable in the browser and on the
 * server. The two values are inlined by next.config.ts at build time (lib/build-stamp.ts): the commit of the code
 * and the UTC date of the build. Shown in the sidebar ("Version 1ad762b1 · 2026-12-18 14:02") and returned by
 * GET /api/health, so a tester can tell which version is deployed before testing it.
 */
export type BuildInfo = { id: string; date: string | null };

export function buildInfo(): BuildInfo {
  return {
    id: (process.env.NEXT_PUBLIC_BUILD_ID ?? "").trim() || "dev",
    date: (process.env.NEXT_PUBLIC_BUILD_DATE ?? "").trim() || null,
  };
}

/** "1ad762b1 · 2026-12-18 14:02 UTC" (the date is left out when unknown). */
export function buildLabel(info: BuildInfo = buildInfo()): string {
  return info.date ? `${info.id} · ${info.date} UTC` : info.id;
}
