import { describe, expect, it } from "vitest";

import { DEFAULT_PHONE_COUNTRY_CODE, toE164 } from "@/lib/notifications/phone-input";
import { canAccessCrmPath } from "@/lib/route-access";
import { E164_PATTERN } from "@/validators/push.schema";

describe("toE164 (profile phone, M05/F4)", () => {
  it.each([
    ["621 123 456", "+352621123456"],
    ["+352 621 123 456", "+352621123456"],
    ["00352 621-123-456", "+352621123456"],
    ["+33 (0)6 12 34 56 78", "+330612345678"],
    ["  ", ""],
    ["", ""],
  ])("%s → %s", (input, expected) => expect(toE164(input)).toBe(expected));

  it("defaults to Luxembourg and accepts another country code", () => {
    expect(DEFAULT_PHONE_COUNTRY_CODE).toBe("+352");
    expect(toE164("612345678", "+33")).toBe("+33612345678");
  });

  it("produces numbers the server's E.164 check accepts", () => {
    expect(E164_PATTERN.test(toE164("621 123 456"))).toBe(true);
    expect(E164_PATTERN.test(toE164("12"))).toBe(false);
  });
});

describe("construction settings access (M05/F4)", () => {
  const on = { construction: true };
  const off = { construction: false };

  it("opens /settings/site-reminders with planning:manage and construction on", () => {
    expect(canAccessCrmPath("/settings/site-reminders", "administrator", null, on)).toBe(true);
    expect(canAccessCrmPath("/settings/site-reminders", "manager", null, on)).toBe(true);
    expect(canAccessCrmPath("/settings/site-reminders", "technician", null, on)).toBe(false);
    expect(canAccessCrmPath("/settings/site-reminders", "read_only", null, on)).toBe(false);
    expect(canAccessCrmPath("/settings/site-reminders", "administrator", null, off)).toBe(false);
  });

  it("opens /settings/checklists with checklists:view and construction on", () => {
    expect(canAccessCrmPath("/settings/checklists", "administrator", null, on)).toBe(true);
    expect(canAccessCrmPath("/settings/checklists", "read_only", null, on)).toBe(true);
    expect(canAccessCrmPath("/settings/checklists", "technician", null, on)).toBe(true);
    expect(canAccessCrmPath("/settings/checklists", "administrator", null, off)).toBe(false);
  });

  it("leaves the legacy invoice reminders page unchanged", () => {
    expect(canAccessCrmPath("/settings/reminders", "administrator", null, off)).toBe(true);
  });
});
