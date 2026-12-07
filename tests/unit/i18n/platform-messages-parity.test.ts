/**
 * EN/FR parity of lib/i18n/platform-messages.ts (free trial, registration, platform emails, subscription page): new
 * top-level namespaces only (the merge in messages.ts is shallow), identical key paths, non-empty leaves, identical
 * placeholders; every trial quota metric and every platform email kind has its texts.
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
import { translate } from "@/lib/i18n/messages";
import { platformMessages } from "@/lib/i18n/platform-messages";
import { TRIAL_QUOTA_METRICS } from "@/lib/trial/config";

function flatten(value: unknown, prefix = "", out: Record<string, unknown> = {}): Record<string, unknown> {
  if (value && typeof value === "object" && !Array.isArray(value)) {
    for (const [key, child] of Object.entries(value)) flatten(child, prefix ? `${prefix}.${key}` : key, out);
  } else {
    out[prefix] = value;
  }
  return out;
}

const placeholders = (text: unknown) => (typeof text === "string" ? [...text.matchAll(/\{(\w+)\}/g)].map((match) => match[1]).sort() : []);
const en = flatten(platformMessages.en);
const fr = flatten(platformMessages.fr);

describe("platformMessages EN/FR parity", () => {
  it("declares only its namespaces and never shadows an earlier one", () => {
    expect(Object.keys(platformMessages.en).sort()).toEqual(["accountRecovery", "dashboardOperations", "feedback", "platformEmail", "registration", "subscriptionPage", "trial", "workspaces"]);
    expect(Object.keys(platformMessages.fr).sort()).toEqual(Object.keys(platformMessages.en).sort());
    const source = readFileSync(path.join(process.cwd(), "lib/i18n/messages.ts"), "utf8");
    const m00 = [...source.matchAll(/^    ([A-Za-z0-9_]+): \{/gm)].map((match) => match[1]);
    const earlier = [...m00, ...[m02Messages, m03Messages, m04Messages, m05Messages, m06Messages, m07Messages, m08Messages, m09Messages, m10Messages].flatMap((m) => Object.keys(m.en))];
    for (const namespace of Object.keys(platformMessages.en)) expect(earlier).not.toContain(namespace);
  });

  it("has the same key paths, non-empty leaves and placeholders in EN and FR", () => {
    expect(Object.keys(fr).sort()).toEqual(Object.keys(en).sort());
    const empty = [...Object.entries(en), ...Object.entries(fr)].filter(([, value]) => typeof value !== "string" || value.trim() === "");
    expect(empty).toEqual([]);
    const mismatched = Object.keys(en).filter((key) => JSON.stringify(placeholders(en[key])) !== JSON.stringify(placeholders(fr[key])));
    expect(mismatched).toEqual([]);
  });

  it("covers every quota metric (402 message + label) and resolves through translate()", () => {
    for (const metric of TRIAL_QUOTA_METRICS) {
      for (const locale of ["en", "fr"] as const) {
        const message = translate(locale, `trial.errors.limit.${metric}`, { limit: 7 });
        expect(message).toContain("7");
        expect(translate(locale, `trial.metrics.${metric}`)).not.toBe(`trial.metrics.${metric}`);
      }
    }
  });

  it("has subject / heading / body / cta for every platform email kind (the support request has no button: replying answers the user)", () => {
    for (const [kind, value] of Object.entries(platformMessages.en.platformEmail as Record<string, Record<string, string>>)) {
      expect(Object.keys(value).sort(), kind).toEqual(kind === "feedback" ? ["body", "heading", "subject"] : ["body", "cta", "heading", "subject"]);
    }
  });
});
