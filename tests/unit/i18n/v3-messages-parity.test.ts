/**
 * Test report v3: EN/FR parity of lib/i18n/v3-messages.ts: only new top-level namespaces (never shadowing an earlier
 * one, the merge in messages.ts is shallow), identical key paths, non-empty leaves and identical placeholders.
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
import { m10Messages } from "@/lib/i18n/m10-messages";
import { v3Messages } from "@/lib/i18n/v3-messages";

function flatten(value: unknown, prefix = "", out: Record<string, unknown> = {}): Record<string, unknown> {
  if (value && typeof value === "object" && !Array.isArray(value)) {
    for (const [key, child] of Object.entries(value)) flatten(child, prefix ? `${prefix}.${key}` : key, out);
  } else {
    out[prefix] = value;
  }
  return out;
}

const placeholders = (text: unknown) => (typeof text === "string" ? [...text.matchAll(/\{(\w+)\}/g)].map((match) => match[1]).sort() : []);
const en = flatten(v3Messages.en);
const fr = flatten(v3Messages.fr);

describe("v3Messages EN/FR parity", () => {
  it("declares the same namespaces in both languages, none shadowing an earlier one", () => {
    expect(Object.keys(v3Messages.fr).sort()).toEqual(Object.keys(v3Messages.en).sort());
    const source = readFileSync(path.join(process.cwd(), "lib/i18n/messages.ts"), "utf8");
    const m00 = [...source.matchAll(/^    ([A-Za-z0-9_]+): \{/gm)].map((match) => match[1]);
    const earlier = [...m00, ...[m02Messages, m03Messages, m04Messages, m05Messages, m06Messages, m07Messages, m08Messages, m09Messages, m10Messages].flatMap((m) => Object.keys(m.en))];
    for (const namespace of Object.keys(v3Messages.en)) expect(earlier).not.toContain(namespace);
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
});
