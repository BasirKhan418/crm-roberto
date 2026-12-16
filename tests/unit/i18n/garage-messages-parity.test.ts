/**
 * Garages & automotive repair: EN/FR parity of lib/i18n/garage-messages.ts and of the vehicle wording it relies on:
 * a new top-level namespace only (the merge in messages.ts is shallow), identical key paths, non-empty leaves and
 * identical placeholders.
 */
import { readFileSync } from "node:fs";
import path from "node:path";

import { describe, expect, it } from "vitest";

import { contactsMessages } from "@/lib/i18n/contacts-messages";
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
import { v3Messages } from "@/lib/i18n/v3-messages";
import { vehicleMessages } from "@/lib/i18n/vehicle-messages";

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
  ["garageMessages", garageMessages],
  ["vehicleMessages", vehicleMessages],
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

describe("garage namespace", () => {
  it("never shadows an earlier namespace", () => {
    const source = readFileSync(path.join(process.cwd(), "lib/i18n/messages.ts"), "utf8");
    const m00 = [...source.matchAll(/^    ([A-Za-z0-9_]+): \{/gm)].map((match) => match[1]);
    const earlier = [
      ...m00,
      ...[m02Messages, m03Messages, m04Messages, m05Messages, m06Messages, m07Messages, m08Messages, m09Messages, m10Messages, v3Messages, contactsMessages, vehicleMessages].flatMap((m) => Object.keys(m.en)),
    ];
    for (const namespace of Object.keys(garageMessages.en)) expect(earlier).not.toContain(namespace);
  });
});
