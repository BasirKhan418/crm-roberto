/**
 * Universal Planning (18 Dec 2026) and Fleet & equipment: EN/FR parity of lib/i18n/agenda-planning-messages.ts and
 * lib/i18n/fleet-messages.ts — identical key paths, non-empty leaves, identical placeholders — and new top-level
 * namespaces only (the merge in messages.ts is shallow: a namespace reused here would silently replace another).
 */
import { readFileSync } from "node:fs";
import path from "node:path";

import { describe, expect, it } from "vitest";

import { agendaPlanningMessages } from "@/lib/i18n/agenda-planning-messages";
import { contactsMessages } from "@/lib/i18n/contacts-messages";
import { dailyReportMessages } from "@/lib/i18n/daily-report-messages";
import { fleetMessages } from "@/lib/i18n/fleet-messages";
import { garageMessages } from "@/lib/i18n/garage-messages";
import { m02Messages } from "@/lib/i18n/m02-messages";
import { m03Messages } from "@/lib/i18n/m03-messages";
import { m04Messages } from "@/lib/i18n/m04-messages";
import { m05Messages } from "@/lib/i18n/m05-messages";
import { m06Messages } from "@/lib/i18n/m06-messages";
import { m07Messages } from "@/lib/i18n/m07-messages";
import { m08Messages } from "@/lib/i18n/m08-messages";
import { m09Messages } from "@/lib/i18n/m09-messages";
import { m10Messages } from "@/lib/i18n/m10-messages";
import { translate } from "@/lib/i18n/messages";
import { platformMessages } from "@/lib/i18n/platform-messages";
import { v3Messages } from "@/lib/i18n/v3-messages";
import { vehicleMessages } from "@/lib/i18n/vehicle-messages";
import { FLEET_CATEGORIES, FLEET_DEADLINE_KINDS, FLEET_STATUSES } from "@/lib/fleet/constants";
import { WORKSHOP_RESOURCE_KINDS } from "@/lib/garage/constants";
import { INTERNAL_EVENT_CATEGORIES, PLANNING_GROUPINGS } from "@/lib/planning/resources";
import { PLANNER_PERIODS } from "@/lib/planning/planner-view";

function flatten(value: unknown, prefix = "", out: Record<string, unknown> = {}): Record<string, unknown> {
  if (value && typeof value === "object" && !Array.isArray(value)) {
    for (const [key, child] of Object.entries(value)) flatten(child, prefix ? `${prefix}.${key}` : key, out);
  } else {
    out[prefix] = value;
  }
  return out;
}

const placeholders = (text: unknown) => (typeof text === "string" ? [...text.matchAll(/\{(\w+)\}/g)].map((match) => match[1]).sort() : []);

describe.each([
  ["agendaPlanningMessages", agendaPlanningMessages],
  ["fleetMessages", fleetMessages],
])("%s EN/FR parity", (_name, messages) => {
  const en = flatten(messages.en);
  const fr = flatten(messages.fr);

  it("has the same key paths in EN and FR, every leaf a non-empty string", () => {
    expect(Object.keys(fr).sort()).toEqual(Object.keys(en).sort());
    const bad = [...Object.entries(en), ...Object.entries(fr)].filter(([, value]) => typeof value !== "string" || value.trim() === "");
    expect(bad).toEqual([]);
  });

  it("uses the same placeholders in EN and FR", () => {
    expect(Object.keys(en).filter((key) => JSON.stringify(placeholders(en[key])) !== JSON.stringify(placeholders(fr[key])))).toEqual([]);
  });
});

describe("agenda / planner / fleet namespaces", () => {
  it("never shadow another namespace", () => {
    const source = readFileSync(path.join(process.cwd(), "lib/i18n/messages.ts"), "utf8");
    const m00 = [...source.matchAll(/^    ([A-Za-z0-9_]+): \{/gm)].map((match) => match[1]);
    const others = [
      ...m00,
      ...[m02Messages, m03Messages, m04Messages, m05Messages, m06Messages, m07Messages, m08Messages, m09Messages, m10Messages, v3Messages, contactsMessages, vehicleMessages, garageMessages, dailyReportMessages, platformMessages].flatMap((m) =>
        Object.keys(m.en)
      ),
    ];
    for (const namespace of [...Object.keys(agendaPlanningMessages.en), ...Object.keys(fleetMessages.en)]) expect(others).not.toContain(namespace);
    expect(Object.keys(agendaPlanningMessages.en)).not.toEqual(expect.arrayContaining(Object.keys(fleetMessages.en)));
  });

  it("labels every grouping, period, internal category, fleet status, deadline kind, category and resource kind", () => {
    const keys = [
      ...PLANNING_GROUPINGS.filter((value) => value !== "project" && value !== "resource").map((value) => `planner.groupings.${value}`),
      ...PLANNER_PERIODS.map((value) => `planner.periods.${value}`),
      ...INTERNAL_EVENT_CATEGORIES.map((value) => `agenda.ui.categories.${value}`),
      ...FLEET_STATUSES.map((value) => `fleet.statuses.${value}`),
      "fleet.statuses.in_use",
      ...FLEET_DEADLINE_KINDS.map((value) => `fleet.deadlineKinds.${value}`),
      ...FLEET_CATEGORIES.map((value) => `fleet.categories.${value}`),
      ...WORKSHOP_RESOURCE_KINDS.map((value) => `garage.resources.kinds.${value}`),
      "planner.conflictSources.fleet_status",
      "calendar.sources.internal_event",
      "calendar.sources.absence",
      "calendar.sources.birthday",
    ];
    for (const locale of ["en", "fr"] as const) {
      const missing = keys.filter((key) => translate(locale, key) === key);
      expect(missing, locale).toEqual([]);
    }
  });
});
