import mongoose from "mongoose";
import { afterEach, describe, expect, it } from "vitest";

import { companyScopeFilter, isLegacyScopeFallbackEnabled, scopedFilter, type TenantScope } from "@/lib/tenant";

const companyId = new mongoose.Types.ObjectId();
const members = [new mongoose.Types.ObjectId(), new mongoose.Types.ObjectId()];
const scope: TenantScope = { companyId, companyUserIds: members };
const original = process.env.LEGACY_SCOPE_FALLBACK;

afterEach(() => {
  if (original === undefined) delete process.env.LEGACY_SCOPE_FALLBACK;
  else process.env.LEGACY_SCOPE_FALLBACK = original;
});

describe("isLegacyScopeFallbackEnabled", () => {
  it.each([
    ["true", true],
    ["false", false],
    ["", false],
    ["TRUE", false],
    ["1", false],
  ])("LEGACY_SCOPE_FALLBACK=%j → %s", (value, expected) => {
    expect(isLegacyScopeFallbackEnabled({ LEGACY_SCOPE_FALLBACK: value } as unknown as NodeJS.ProcessEnv)).toBe(expected);
  });

  it("is strict when the variable is unset", () => {
    expect(isLegacyScopeFallbackEnabled({} as unknown as NodeJS.ProcessEnv)).toBe(false);
  });
});

describe("companyScopeFilter", () => {
  it("returns only the companyId when the fallback is off", () => {
    process.env.LEGACY_SCOPE_FALLBACK = "false";
    expect(companyScopeFilter({ ...scope, ownerField: "user" })).toEqual({ companyId });
  });

  it("adds the owner fallback for records without companyId when the fallback is on", () => {
    process.env.LEGACY_SCOPE_FALLBACK = "true";
    expect(companyScopeFilter({ ...scope, ownerField: "userId" })).toEqual({
      $or: [{ companyId }, { companyId: null, userId: { $in: members } }],
    });
  });
});

describe("scopedFilter", () => {
  it("merges extra conditions next to the strict scope", () => {
    process.env.LEGACY_SCOPE_FALLBACK = "false";
    expect(scopedFilter(scope, "user", { _id: "x", status: "draft" })).toEqual({ companyId, _id: "x", status: "draft" });
  });

  it("wraps both in $and when the extra filter has its own $or (fallback on)", () => {
    process.env.LEGACY_SCOPE_FALLBACK = "true";
    const search = { $or: [{ fullName: /a/ }, { email: /a/ }] };
    expect(scopedFilter(scope, "user", search)).toEqual({
      $and: [{ $or: [{ companyId }, { companyId: null, user: { $in: members } }] }, search],
    });
  });

  it("never lets an extra companyId override the scope (strict)", () => {
    process.env.LEGACY_SCOPE_FALLBACK = "false";
    const other = new mongoose.Types.ObjectId();
    expect(scopedFilter(scope, "user", { companyId: other })).toEqual({ $and: [{ companyId }, { companyId: other }] });
  });

  it("returns just the scope when there is nothing extra", () => {
    process.env.LEGACY_SCOPE_FALLBACK = "false";
    expect(scopedFilter(scope, "user")).toEqual({ companyId });
  });
});
