import { translate } from "@/lib/i18n/messages";
import type { PlanningConflict } from "@/lib/planning/conflicts";

/**
 * One line per conflict (spec §5.2: « a warning must name the conflicting resource and period »):
 * « Tom — Maison Diekirch (jeu. 17 déc., 07:30–16:00) », across days « (jeu. 17 déc., 07:30 → ven. 18 déc., 16:00) ».
 */
export function formatConflict(conflict: PlanningConflict, locale: "en" | "fr"): string {
  const zone = "Europe/Luxembourg";
  const tag = locale === "fr" ? "fr-FR" : "en-GB";
  const dayOf = (iso: string) => new Intl.DateTimeFormat(tag, { weekday: "short", day: "numeric", month: "short", timeZone: zone }).format(new Date(iso));
  const timeOf = (iso: string) => new Intl.DateTimeFormat(tag, { hour: "2-digit", minute: "2-digit", hourCycle: "h23", timeZone: zone }).format(new Date(iso));
  const label = conflict.label || translate(locale, `planner.conflictSources.${conflict.source}`);
  // A whole-day absence ends at the next local midnight: shown as the same day until 24:00, or « toute la journée ».
  const endsAtMidnight = timeOf(conflict.end) === "00:00" && new Date(conflict.end).getTime() > new Date(conflict.start).getTime();
  const lastDay = dayOf(endsAtMidnight ? new Date(new Date(conflict.end).getTime() - 60_000).toISOString() : conflict.end);
  const endTime = endsAtMidnight ? "24:00" : timeOf(conflict.end);
  const allDay = endsAtMidnight && timeOf(conflict.start) === "00:00" ? translate(locale, "planner.cells.allDay").toLowerCase() : null;
  const period =
    dayOf(conflict.start) === lastDay
      ? `${dayOf(conflict.start)}, ${allDay ?? `${timeOf(conflict.start)}–${endTime}`}`
      : allDay
        ? `${dayOf(conflict.start)} → ${lastDay}, ${allDay}`
        : `${dayOf(conflict.start)}, ${timeOf(conflict.start)} → ${lastDay}, ${endTime}`;
  return `${conflict.resourceName} — ${label} (${period})`;
}
