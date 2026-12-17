/**
 * Client report 17 Dec 2026 — I16 (browser re-test): pages draw company logos and catalogue files through
 * /api/public/asset/<key> (read from storage), never the bucket URL a browser may not be allowed to load.
 */
import { describe, expect, it } from "vitest";

import { companyLogoSrc, isPublicAssetKey, publicAssetKeyOfUrl, publicAssetSrc } from "@/lib/storage/public-asset";

const COMPANY = "ba993bb61ed22241b8525c44";
const LOGO_KEY = `companies/${COMPANY}/logos/2026/12/fe1b-logo alpha.png`;
const BUCKET = "https://roby-bucket.s3.eu-west-3.amazonaws.com";

describe("public asset src", () => {
  it("maps a bucket logo URL to the app route", () => {
    const url = `${BUCKET}/${LOGO_KEY.replace(" ", "%20")}`;
    expect(publicAssetKeyOfUrl(url)).toBe(LOGO_KEY);
    expect(companyLogoSrc(url)).toBe(`/api/public/asset/companies/${COMPANY}/logos/2026/12/fe1b-logo%20alpha.png`);
    expect(companyLogoSrc(`${BUCKET}/logos/u1/old.png`)).toBe("/api/public/asset/logos/u1/old.png");
  });

  it("maps a bucket catalogue image URL to the app route", () => {
    expect(publicAssetSrc(`${BUCKET}/companies/${COMPANY}/catalogue/2026/12/ab-tuile.jpg`)).toBe(
      `/api/public/asset/companies/${COMPANY}/catalogue/2026/12/ab-tuile.jpg`
    );
  });

  it("leaves any other source untouched", () => {
    expect(publicAssetSrc("blob:http://localhost/abc")).toBe("blob:http://localhost/abc");
    expect(publicAssetSrc("https://cdn.example.com/logo.png")).toBe("https://cdn.example.com/logo.png");
    expect(publicAssetSrc("/api/clients/1/attachments/2/file")).toBe("/api/clients/1/attachments/2/file");
    // A private area is never served by the public route.
    const invoice = `${BUCKET}/companies/${COMPANY}/invoices/a.pdf`;
    expect(publicAssetSrc(invoice)).toBe(invoice);
    expect(publicAssetSrc("  ")).toBeNull();
    expect(publicAssetSrc(null)).toBeNull();
  });

  it("serves only public-area keys", () => {
    expect(isPublicAssetKey(LOGO_KEY)).toBe(true);
    expect(isPublicAssetKey(`companies/${COMPANY}/catalogue/x.pdf`)).toBe(true);
    expect(isPublicAssetKey(`companies/${COMPANY}/logos/../invoices/a.pdf`)).toBe(false);
    expect(isPublicAssetKey(`companies/${COMPANY}/client-attachments/a.png`)).toBe(false);
    expect(isPublicAssetKey(`companies/${COMPANY}/expenses/a.png`)).toBe(false);
    expect(isPublicAssetKey("logos//a.png")).toBe(false);
  });
});
