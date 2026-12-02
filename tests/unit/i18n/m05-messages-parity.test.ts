/**
 * M05/T1: EN/FR parity of the M05 namespaces (lib/i18n/m05-messages.ts). A key missing in one language silently falls
 * back at runtime, so this test pins: identical key paths, no empty or non-string leaves, identical interpolation
 * placeholders ({name}, {count}…), only the M05 top-level namespaces (the merge in messages.ts is shallow, M04-D2),
 * and every M05 server message key actually resolvable through translate() in both languages.
 */
import { describe, expect, it } from "vitest";

import { m05Messages } from "@/lib/i18n/m05-messages";
import { translate } from "@/lib/i18n/messages";

const M05_NAMESPACES = ["absences", "checklists", "field", "notificationPrefs", "planning", "push", "pwa", "siteReminders"];

function flatten(value: unknown, prefix = "", out: Record<string, unknown> = {}): Record<string, unknown> {
  if (value && typeof value === "object" && !Array.isArray(value)) {
    for (const [key, child] of Object.entries(value)) flatten(child, prefix ? `${prefix}.${key}` : key, out);
  } else {
    out[prefix] = value;
  }
  return out;
}

const placeholders = (text: unknown) => (typeof text === "string" ? [...text.matchAll(/\{(\w+)\}/g)].map((match) => match[1]).sort() : []);

const en = flatten(m05Messages.en);
const fr = flatten(m05Messages.fr);
const enKeys = Object.keys(en).sort();
const frKeys = Object.keys(fr).sort();

describe("m05Messages EN/FR parity", () => {
  it("declares only the M05 namespaces, the same in both languages", () => {
    expect(Object.keys(m05Messages.en).sort()).toEqual(M05_NAMESPACES);
    expect(Object.keys(m05Messages.fr).sort()).toEqual(M05_NAMESPACES);
  });

  it("has a sizeable catalogue (guards against flattening an empty object)", () => {
    expect(enKeys.length).toBeGreaterThan(300);
  });

  it("every EN key exists in FR", () => {
    expect(enKeys.filter((key) => !(key in fr))).toEqual([]);
  });

  it("every FR key exists in EN", () => {
    expect(frKeys.filter((key) => !(key in en))).toEqual([]);
  });

  it("every leaf is a non-empty string in both languages", () => {
    const bad = [...Object.entries(en).map(([key, value]) => ["en", key, value] as const), ...Object.entries(fr).map(([key, value]) => ["fr", key, value] as const)].filter(
      ([, , value]) => typeof value !== "string" || value.trim() === ""
    );
    expect(bad).toEqual([]);
  });

  it.each(enKeys.filter((key) => placeholders(en[key]).length > 0 || placeholders(fr[key]).length > 0))("%s uses the same placeholders in EN and FR", (key) => {
    expect(placeholders(fr[key])).toEqual(placeholders(en[key]));
  });

  it("no leaf carries an unbalanced or double-brace placeholder", () => {
    const broken = Object.entries({ ...Object.fromEntries(Object.entries(en).map(([k, v]) => [`en:${k}`, v])), ...Object.fromEntries(Object.entries(fr).map(([k, v]) => [`fr:${k}`, v])) }).filter(
      ([, value]) => typeof value === "string" && (/\{\{|\}\}/.test(value) || (value.match(/\{/g) ?? []).length !== (value.match(/\}/g) ?? []).length)
    );
    expect(broken).toEqual([]);
  });

  it("French texts keep their accents (no ASCII-folded copies of common words)", () => {
    // Words that only exist with their accent in French (début, équipe, préparation, créer, échec, réessayer, téléphone, période, étape).
    const folded = Object.entries(fr).filter(([, value]) => typeof value === "string" && /(^|[^\p{L}])(debut|equipe|preparation|creer|echec|reessayer|telephone|periode|etape)s?([^\p{L}]|$)/iu.test(value));
    expect(folded).toEqual([]);
  });
});

describe("translate() resolves M05 keys in both languages", () => {
  it.each([
    ["planning.notification.assignedTitle", { number: "PRJ-2026-001" }],
    ["absences.errors.overlap", undefined],
    ["checklists.errors.incomplete", undefined],
    ["siteReminders.notification.startTitle", { time: "07:30", number: "PRJ-1" }],
    ["push.test.title", undefined],
  ] as const)("%s", (key, values) => {
    if (!(key in en)) return expect.fail(`${key} is not an M05 key`);
    for (const locale of ["en", "fr"] as const) {
      const text = translate(locale, key, values as Record<string, string> | undefined);
      expect(text).not.toBe(key);
      expect(text.trim()).not.toBe("");
      for (const name of placeholders(en[key])) expect(text).not.toContain(`{${name}}`);
    }
    expect(translate("fr", key, values as Record<string, string> | undefined)).not.toBe(translate("en", key, values as Record<string, string> | undefined));
  });
});
