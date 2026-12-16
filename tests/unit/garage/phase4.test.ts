/**
 * Garage sector, phase 4 (automotive requirements §12, §16, §18): pure helpers of tyre sets, fleets and the portal.
 */
import { describe, expect, it } from "vitest";

import { buildPortalUrl, portalExpiresAt, portalStatus, portalStepOf } from "@/lib/garage/portal";
import { minTread, normalizeTyreSize, searchKey, TYRE_TRANSITIONS } from "@/lib/garage/tyres";
import { claimPortalSchema, customerPortalSchema } from "@/validators/portal.schema";
import { tyreSwapSchema } from "@/validators/tyre.schema";

describe("tyre sizes", () => {
  it("normalizes loose input and refuses what is not a size", () => {
    expect(normalizeTyreSize("205/55 R16")).toBe("205/55 R16");
    expect(normalizeTyreSize("205 55 16")).toBe("205/55 R16");
    expect(normalizeTyreSize("205/55r16")).toBe("205/55 R16");
    expect(normalizeTyreSize("225/40 zr18")).toBe("225/40 ZR18");
    expect(normalizeTyreSize("215/65 R17,5")).toBe("215/65 R17.5");
    expect(normalizeTyreSize("big")).toBeNull();
    expect(normalizeTyreSize("")).toBeNull();
  });

  it("builds search keys and the lowest tread", () => {
    expect(searchKey("205/55 R16")).toBe("20555R16");
    expect(searchKey("a-03-2")).toBe("A032");
    expect(minTread([6.2, 1.4, 5])).toBe(1.4);
    expect(minTread([])).toBeNull();
  });

  it("only allows the documented moves", () => {
    expect(TYRE_TRANSITIONS.mount.from).not.toContain("mounted");
    expect(TYRE_TRANSITIONS.mount.from).not.toContain("disposed");
    expect(TYRE_TRANSITIONS.dispose.to).toBe("disposed");
    expect(TYRE_TRANSITIONS.inspect.to).toBeNull();
  });

  it("swap: location optional at validation (required by the repository when a set is mounted)", () => {
    expect(tyreSwapSchema.safeParse({ vehicleId: "a".repeat(24), mountId: "b".repeat(24) }).success).toBe(true);
    expect(tyreSwapSchema.parse({ vehicleId: "a".repeat(24), mountId: "b".repeat(24), location: "c-1" }).location).toBe("C-1");
  });
});

describe("portal links", () => {
  const now = new Date("2026-12-16T10:00:00Z");
  it("status: revoked wins, expiry exclusive, missing expiry fails closed", () => {
    expect(portalStatus({ expiresAt: new Date(now.getTime() + 1000) }, now)).toBe("active");
    expect(portalStatus({ expiresAt: now }, now)).toBe("expired");
    expect(portalStatus({ expiresAt: null }, now)).toBe("expired");
    expect(portalStatus({ expiresAt: new Date(now.getTime() + 1000), revokedAt: now }, now)).toBe("revoked");
  });

  it("expiry clamped to 1–180 days; URL and customer step", () => {
    const day = 24 * 60 * 60 * 1000;
    expect(portalExpiresAt(30, now).getTime() - now.getTime()).toBe(30 * day);
    expect(portalExpiresAt(999, now).getTime() - now.getTime()).toBe(180 * day);
    expect(buildPortalUrl("https://app.test/", "tok")).toBe("https://app.test/portal/tok");
    expect(portalStepOf("waiting_parts")).toBe("waiting_parts");
    expect(portalStepOf("custom_step")).toBe("in_progress");
    expect(portalStepOf(null)).toBe("in_progress");
  });

  it("validation: days range, e-mail, recipient; a send to another recipient needs an address", () => {
    expect(customerPortalSchema.parse({}).expiresInDays).toBe(90);
    expect(customerPortalSchema.safeParse({ expiresInDays: 0 }).success).toBe(false);
    expect(customerPortalSchema.safeParse({ email: "nope" }).success).toBe(false);
    expect(claimPortalSchema.parse({ recipient: "insurer" })).toMatchObject({ expiresInDays: 30, send: true, documentIds: [] });
    expect(claimPortalSchema.safeParse({ recipient: "other" }).success).toBe(false);
    expect(claimPortalSchema.safeParse({ recipient: "other", send: false }).success).toBe(true);
    expect(claimPortalSchema.safeParse({ recipient: "boss" }).success).toBe(false);
  });
});
