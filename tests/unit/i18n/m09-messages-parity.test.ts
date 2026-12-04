/**
 * M09: EN/FR parity of lib/i18n/m09-messages.ts: only new top-level namespaces (never shadowing an earlier namespace,
 * the merge in messages.ts is shallow, M04-D2), identical key paths, non-empty leaves, identical placeholders, and
 * money labels carry HT / TTC like M07/M08.
 */
import { readFileSync } from "node:fs";
import path from "node:path";

import { describe, expect, it } from "vitest";

import { m02Messages } from "@/lib/i18n/m02-messages";
import { m03Messages } from "@/lib/i18n/m03-messages";
import { m04Messages } from "@/lib/i18n/m04-messages";
import { m05Messages } from "@/lib/i18n/m05-messages";
import { m06Messages } from "@/lib/i18n/m06-messages";
import { m07Messages } from "@/lib/i18n/m07-messages";
import { m08Messages } from "@/lib/i18n/m08-messages";
import { m09Messages } from "@/lib/i18n/m09-messages";
import { translate } from "@/lib/i18n/messages";

function flatten(value: unknown, prefix = "", out: Record<string, unknown> = {}): Record<string, unknown> {
  if (value && typeof value === "object" && !Array.isArray(value)) {
    for (const [key, child] of Object.entries(value)) flatten(child, prefix ? `${prefix}.${key}` : key, out);
  } else {
    out[prefix] = value;
  }
  return out;
}

const placeholders = (text: unknown) => (typeof text === "string" ? [...text.matchAll(/\{(\w+)\}/g)].map((match) => match[1]).sort() : []);
const en = flatten(m09Messages.en);
const fr = flatten(m09Messages.fr);
const ALLOWED = ["entitlements", "settingsModules", "licence", "adminCommercial", "templates", "industry", "terms"];

describe("m09Messages EN/FR parity", () => {
  it("declares only the M09 namespaces, the same in both languages", () => {
    expect(Object.keys(m09Messages.fr).sort()).toEqual(Object.keys(m09Messages.en).sort());
    for (const namespace of Object.keys(m09Messages.en)) expect(ALLOWED).toContain(namespace);
  });

  it("does not shadow an earlier namespace (the merge is shallow)", () => {
    // M00 namespaces are the 4-space-indented keys written directly in lib/i18n/messages.ts.
    const source = readFileSync(path.join(process.cwd(), "lib/i18n/messages.ts"), "utf8");
    const m00 = [...source.matchAll(/^    ([A-Za-z0-9_]+): \{/gm)].map((match) => match[1]);
    expect(m00.length).toBeGreaterThan(10);
    const earlier = [...m00, ...[m02Messages, m03Messages, m04Messages, m05Messages, m06Messages, m07Messages, m08Messages].flatMap((m) => Object.keys(m.en))];
    for (const namespace of Object.keys(m09Messages.en)) expect(earlier).not.toContain(namespace);
  });

  it("has the same key paths in EN and FR, every leaf a non-empty string", () => {
    expect(Object.keys(fr).sort()).toEqual(Object.keys(en).sort());
    const bad = [...Object.entries(en), ...Object.entries(fr)].filter(([, value]) => typeof value !== "string" || value.trim() === "");
    expect(bad).toEqual([]);
  });

  it("uses the same placeholders in EN and FR", () => {
    const mismatched = Object.keys(en).filter((key) => JSON.stringify(placeholders(en[key])) !== JSON.stringify(placeholders(fr[key])));
    expect(mismatched).toEqual([]);
  });

  it("no leaf carries an unbalanced or double-brace placeholder", () => {
    const broken = [...Object.values(en), ...Object.values(fr)].filter(
      (value) => typeof value === "string" && (/\{\{|\}\}/.test(value) || (value.match(/\{/g) ?? []).length !== (value.match(/\}/g) ?? []).length)
    );
    expect(broken).toEqual([]);
  });

  it("French money labels say HT or TTC wherever English says excl. / incl. VAT", () => {
    const missing = Object.keys(en).filter((key) => {
      const english = String(en[key]);
      const french = String(fr[key]);
      if (/excl\. VAT/i.test(english)) return !/\bHT\b/.test(french);
      if (/incl\. VAT/i.test(english)) return !/\bTTC\b/.test(french);
      return false;
    });
    expect(missing).toEqual([]);
  });
});

describe("translate() resolves the M09 default terms", () => {
  it.each(["terms.project.one", "terms.project.other", "terms.task.other", "terms.workItem.one"])("%s", (key) => {
    expect(translate("en", key)).not.toBe(key);
    expect(translate("fr", key)).not.toBe(key);
  });
});
