import { buildInfo, buildLabel } from "@/lib/build-info"

/**
 * Client report 18 Dec 2026 (deployment): the version of the running app, at the bottom of the sidebar
 * ("Version 1ad762b1 · 2026-12-18 14:02 UTC" = commit and build date). A tester can check it before a re-test, so an
 * old build is never tested by mistake. Hidden when the sidebar is reduced to icons. Same word in French and English.
 */
export function BuildVersion() {
  const info = buildInfo()
  return (
    <p
      className="truncate px-3 pb-2 text-[11px] leading-4 text-muted-foreground/80 group-data-[collapsible=icon]:hidden"
      title={`Version ${buildLabel(info)}`}
      data-testid="build-version"
      data-build-id={info.id}
    >
      Version {buildLabel(info)}
    </p>
  )
}
