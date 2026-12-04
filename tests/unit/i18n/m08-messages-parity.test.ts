/**
 * M08: EN/FR parity of lib/i18n/m08-messages.ts (same checks as the M07 parity test): one new top-level namespace
 * `construction`, not shadowing an earlier namespace (the merge in messages.ts is shallow, M04-D2), identical key
 * paths, non-empty leaves, identical placeholders, and money labels carry HT / TTC (M08 §4 conventions).
 */
import { describe, expect, it } from "vitest";

import { m02Messages } from "@/lib/i18n/m02-messages";
import { m03Messages } from "@/lib/i18n/m03-messages";
import { m04Messages } from "@/lib/i18n/m04-messages";
import { m05Messages } from "@/lib/i18n/m05-messages";
import { m06Messages } from "@/lib/i18n/m06-messages";
import { m07Messages } from "@/lib/i18n/m07-messages";
import { m08Messages } from "@/lib/i18n/m08-messages";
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
const en = flatten(m08Messages.en);
const fr = flatten(m08Messages.fr);

describe("m08Messages EN/FR parity", () => {
  it("declares only the construction namespace in both languages", () => {
    expect(Object.keys(m08Messages.en)).toEqual(["construction"]);
    expect(Object.keys(m08Messages.fr)).toEqual(["construction"]);
  });

  it("does not shadow an M02–M07 namespace (the merge is shallow)", () => {
    const earlier = [m02Messages, m03Messages, m04Messages, m05Messages, m06Messages, m07Messages].flatMap((messages) => Object.keys(messages.en));
    expect(earlier).not.toContain("construction");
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

describe("translate() resolves the M08 navigation keys", () => {
  it.each(["construction.nav", "construction.title"])("%s", (key) => {
    expect(translate("en", key)).not.toBe(key);
    expect(translate("fr", key)).not.toBe(translate("en", key));
  });
});
