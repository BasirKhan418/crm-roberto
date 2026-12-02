/**
 * M06/B1: EN/FR parity of the M06 namespaces (lib/i18n/m06-messages.ts). Same checks as the M05 parity test:
 * identical key paths, non-empty string leaves, identical placeholders, only the M06 top-level namespaces (the merge
 * in messages.ts is shallow, M04-D2), none of them shadowing an earlier namespace, and M06 server keys resolvable.
 */
import { describe, expect, it } from "vitest";

import { m02Messages } from "@/lib/i18n/m02-messages";
import { m03Messages } from "@/lib/i18n/m03-messages";
import { m04Messages } from "@/lib/i18n/m04-messages";
import { m05Messages } from "@/lib/i18n/m05-messages";
import { m06Messages } from "@/lib/i18n/m06-messages";
import { translate } from "@/lib/i18n/messages";

const M06_NAMESPACES = ["external", "materials", "projectChat", "projectMedia", "purchaseOrders", "usage"];

function flatten(value: unknown, prefix = "", out: Record<string, unknown> = {}): Record<string, unknown> {
  if (value && typeof value === "object" && !Array.isArray(value)) {
    for (const [key, child] of Object.entries(value)) flatten(child, prefix ? `${prefix}.${key}` : key, out);
  } else {
    out[prefix] = value;
  }
  return out;
}

const placeholders = (text: unknown) => (typeof text === "string" ? [...text.matchAll(/\{(\w+)\}/g)].map((match) => match[1]).sort() : []);

const en = flatten(m06Messages.en);
const fr = flatten(m06Messages.fr);
const enKeys = Object.keys(en).sort();
const frKeys = Object.keys(fr).sort();

describe("m06Messages EN/FR parity", () => {
  it("declares only the M06 namespaces, the same in both languages", () => {
    expect(Object.keys(m06Messages.en).sort()).toEqual(M06_NAMESPACES);
    expect(Object.keys(m06Messages.fr).sort()).toEqual(M06_NAMESPACES);
  });

  it("no M06 namespace shadows an M02–M05 namespace (the merge is shallow)", () => {
    const earlier = new Set([m02Messages, m03Messages, m04Messages, m05Messages].flatMap((pack) => [...Object.keys(pack.en), ...Object.keys(pack.fr)]));
    expect(M06_NAMESPACES.filter((namespace) => earlier.has(namespace))).toEqual([]);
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

  it("uses the same placeholders in EN and FR for every key", () => {
    const mismatched = enKeys.filter((key) => JSON.stringify(placeholders(en[key])) !== JSON.stringify(placeholders(fr[key])));
    expect(mismatched).toEqual([]);
  });

  it("no leaf carries an unbalanced or double-brace placeholder", () => {
    const values = [...Object.values(en), ...Object.values(fr)];
    const broken = values.filter((value) => typeof value === "string" && (/\{\{|\}\}/.test(value) || (value.match(/\{/g) ?? []).length !== (value.match(/\}/g) ?? []).length));
    expect(broken).toEqual([]);
  });

  it("French texts keep their accents (no ASCII-folded copies of common words)", () => {
    const folded = Object.entries(fr).filter(
      ([, value]) => typeof value === "string" && /(^|[^\p{L}])(materiau|materiaux|reception|reserve|equipe|creer|echec|reessayer|telephone|periode|etape|expire)s?([^\p{L}]|$)/iu.test(value)
    );
    expect(folded).toEqual([]);
  });
});

describe("translate() resolves M06 keys in both languages", () => {
  it.each(["materials.notFound", "materials.ledger.insufficientAvailable", "purchaseOrders.invalidTransition", "external.linkInvalid", "usage.quotaExceeded"])("%s", (key) => {
    expect(key in en).toBe(true);
    for (const locale of ["en", "fr"] as const) {
      const text = translate(locale, key);
      expect(text).not.toBe(key);
      expect(text.trim()).not.toBe("");
    }
    expect(translate("fr", key)).not.toBe(translate("en", key));
  });
});
