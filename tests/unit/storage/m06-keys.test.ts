/**
 * M06/B1 (M06-D4): media folder layout, derivative keys, original-key ownership checks and the PO PDF key.
 */
import { describe, expect, it } from "vitest";

import { buildPurchaseOrderPdfKey } from "@/lib/materials/keys";
import { buildProjectMediaKeys, derivativeKeysOf, isProjectMediaOriginalKey, mediaExtension } from "@/lib/media/keys";

const COMPANY = "65a000000000000000000001";
const OTHER_COMPANY = "65a000000000000000000002";
const PROJECT = "65b000000000000000000001";
const OTHER_PROJECT = "65b000000000000000000002";
const ID = "4c1f6f0e-2a4b-4c5d-9e8f-0a1b2c3d4e5f";

describe("buildProjectMediaKeys", () => {
  it("builds the original and both derivatives in one folder under the company's media area", () => {
    expect(buildProjectMediaKeys({ companyId: COMPANY, projectId: PROJECT, extension: "heic", id: ID })).toEqual({
      id: ID,
      folder: `companies/${COMPANY}/media/${PROJECT}/${ID}/`,
      original: `companies/${COMPANY}/media/${PROJECT}/${ID}/original.heic`,
      display: `companies/${COMPANY}/media/${PROJECT}/${ID}/display.jpg`,
      thumb: `companies/${COMPANY}/media/${PROJECT}/${ID}/thumb.jpg`,
    });
  });

  it("generates a fresh uuid folder per call", () => {
    const a = buildProjectMediaKeys({ companyId: COMPANY, projectId: PROJECT, extension: "jpg" });
    const b = buildProjectMediaKeys({ companyId: COMPANY, projectId: PROJECT, extension: "jpg" });
    expect(a.folder).not.toBe(b.folder);
  });

  it.each([
    [{ companyId: "bad", projectId: PROJECT, extension: "jpg" }],
    [{ companyId: COMPANY, projectId: "../x", extension: "jpg" }],
    [{ companyId: COMPANY, projectId: PROJECT, extension: "j/pg" }],
    [{ companyId: COMPANY, projectId: PROJECT, extension: "" }],
    [{ companyId: COMPANY, projectId: PROJECT, extension: "jpg", id: "../../etc" }],
  ])("rejects %j", (params) => {
    expect(() => buildProjectMediaKeys(params)).toThrow();
  });
});

describe("mediaExtension", () => {
  it.each([
    ["IMG_0001.HEIC", null, "heic"],
    ["photo.jpeg", null, "jpg"],
    ["scan.PDF", null, "pdf"],
    ["noext", "image/png", "png"],
    ["noext", "video/quicktime", "mov"],
    ["weird.ex€", "image/jpeg", "jpg"],
    ["", "application/x-unknown", "bin"],
    [null, null, "bin"],
  ])("%s (%s) → %s", (name, mime, ext) => {
    expect(mediaExtension(name, mime)).toBe(ext);
  });
});

describe("derivativeKeysOf", () => {
  it("maps an original to its display and thumb keys", () => {
    const keys = buildProjectMediaKeys({ companyId: COMPANY, projectId: PROJECT, extension: "png", id: ID });
    expect(derivativeKeysOf(keys.original)).toEqual({ display: keys.display, thumb: keys.thumb });
  });

  it("returns null for a key that is not an original", () => {
    expect(derivativeKeysOf(`companies/${COMPANY}/media/${PROJECT}/${ID}/display.jpg`)).toBeNull();
  });
});

describe("isProjectMediaOriginalKey", () => {
  const original = buildProjectMediaKeys({ companyId: COMPANY, projectId: PROJECT, extension: "jpg", id: ID }).original;

  it("accepts the company's own original of this project", () => {
    expect(isProjectMediaOriginalKey({ companyId: COMPANY, projectId: PROJECT, key: original })).toBe(true);
  });

  it.each([
    ["another company", OTHER_COMPANY, PROJECT, original],
    ["another project", COMPANY, OTHER_PROJECT, original],
    ["a derivative", COMPANY, PROJECT, original.replace("original.jpg", "thumb.jpg")],
    ["a traversal", COMPANY, PROJECT, `companies/${COMPANY}/media/${PROJECT}/../${OTHER_PROJECT}/${ID}/original.jpg`],
    ["a non-uuid folder", COMPANY, PROJECT, `companies/${COMPANY}/media/${PROJECT}/abc/original.jpg`],
    ["another area", COMPANY, PROJECT, `companies/${COMPANY}/documents/${PROJECT}/${ID}/original.jpg`],
    ["an empty key", COMPANY, PROJECT, ""],
    ["an extra segment", COMPANY, PROJECT, `companies/${COMPANY}/media/${PROJECT}/${ID}/x/original.jpg`],
  ])("rejects %s", (_label, companyId, projectId, key) => {
    expect(isProjectMediaOriginalKey({ companyId, projectId, key })).toBe(false);
  });
});

describe("buildPurchaseOrderPdfKey", () => {
  it("stores the PDF under the company's purchase-orders area", () => {
    expect(buildPurchaseOrderPdfKey({ companyId: COMPANY, purchaseOrderId: PROJECT, number: "BC-2026-001" })).toBe(`companies/${COMPANY}/purchase-orders/${PROJECT}/BC-2026-001.pdf`);
  });

  it("sanitizes the number and rejects an invalid id", () => {
    expect(buildPurchaseOrderPdfKey({ companyId: COMPANY, purchaseOrderId: PROJECT, number: "../BC 1" })).toBe(`companies/${COMPANY}/purchase-orders/${PROJECT}/BC-1.pdf`);
    expect(() => buildPurchaseOrderPdfKey({ companyId: COMPANY, purchaseOrderId: "x", number: "BC" })).toThrow();
  });
});
