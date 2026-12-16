/**
 * Garage sector, phase 5 (automotive requirements §4, §19): pure helpers of the assisted identification.
 */
import { describe, expect, it } from "vitest";

import { aiKindOf, classifyClaimDocument } from "@/lib/garage/classify";
import { foundInText, isVin, mapFuel, mergeAiAnswer, parseCertificateDate, parseRegistrationText } from "@/lib/garage/identify";

const CERTIFICATE = [
  "GRAND-DUCHÉ DE LUXEMBOURG",
  "CERTIFICAT D'IMMATRICULATION",
  "A  AB 1234",
  "B  12.03.2019",
  "C.1.1 MARTIN JEAN",
  "D.1 VOLKSWAGEN",
  "D.2 AU / CHZD / GOLF 1.0 TSI",
  "D.3 GOLF",
  "E  WVWZZZAUZKW123456",
  "P.1 999",
  "P.2 85",
  "P.3 ESSENCE",
  "R  GRIS",
].join("\n");

describe("registration certificate", () => {
  it("reads the harmonised codes and never takes the holder", () => {
    const result = parseRegistrationText(CERTIFICATE);
    expect(result.plate).toEqual({ value: "AB 1234", source: "certificate", confidence: "high" });
    expect(result.vin?.value).toBe("WVWZZZAUZKW123456");
    expect(result.make?.value).toBe("VOLKSWAGEN");
    expect(result.model?.value).toBe("GOLF");
    expect(result.version?.value).toBe("AU / CHZD / GOLF 1.0 TSI");
    expect(result.firstRegistration?.value).toBe("2019-03-12");
    expect(result.manufactureYear).toEqual({ value: "2019", source: "certificate", confidence: "low" });
    expect(result.engineCc?.value).toBe("999");
    expect(result.powerKw?.value).toBe("85");
    expect(result.fuel?.value).toBe("petrol");
    expect(result.colour?.value).toBe("gris");
    expect(JSON.stringify(result)).not.toContain("MARTIN");
  });

  it("falls back to VIN and plate patterns, and ignores invalid values", () => {
    const result = parseRegistrationText("Photo plaque\nAB-123-CD\nchassis WBA3A5C51DF123456\nB 31.02.2019\nE NOTAVIN");
    expect(result.vin).toEqual({ value: "WBA3A5C51DF123456", source: "pattern", confidence: "medium" });
    expect(result.plate).toEqual({ value: "AB-123-CD", source: "pattern", confidence: "low" });
    expect(result.firstRegistration).toBeUndefined();
    expect(parseRegistrationText("")).toEqual({});
  });

  it("reads a plate glued to the code A by the OCR on a certificate only", () => {
    const certificate = parseRegistrationText("CERTIFICAT D IMMATRICULATION\nARB 4821\n\nB 14/03/2019\nD.1 PEUGEOT\nE VF3LBYHZRKS123456");
    expect(certificate.plate).toEqual({ value: "RB 4821", source: "certificate", confidence: "medium" });
    // A photo of a plate starting with A keeps the whole plate.
    expect(parseRegistrationText("AB-123-CD").plate?.value).toBe("AB-123-CD");
  });

  it("helpers: VIN rules, dates, fuels, text evidence", () => {
    expect(isVin("WVWZZZAUZKW123456")).toBe(true);
    expect(isVin("WVWZZZAUZKW12345O")).toBe(false); // O is not allowed
    expect(isVin("12345678901234567")).toBe(false);
    expect(parseCertificateDate("2019-03-12")).toBe("2019-03-12");
    expect(parseCertificateDate("29/02/2023")).toBeNull();
    expect(mapFuel("Gazole")).toBe("diesel");
    expect(mapFuel("ELEC/ESS")).toBe("hybrid");
    expect(mapFuel("CARGO")).toBeNull();
    expect(foundInText("wvw zzz", "x WVWZZZ y")).toBe(true);
  });
});

describe("AI answer", () => {
  it("adds only missing fields that are printed in the text; deterministic values win", () => {
    const text = "D.1 VOLKSWAGEN\nGolf Variant\nCouleur: Bleu nuit\nP.3 Diesel";
    const base = parseRegistrationText(text);
    const merged = mergeAiAnswer(base, { make: "AUDI", model: "Golf Variant", colour: "Bleu nuit", manufactureYear: "2031", vin: "WVWZZZAUZKW123456", fuel: "diesel", powerKw: "110" }, text);
    expect(merged.make).toEqual({ value: "VOLKSWAGEN", source: "certificate", confidence: "high" });
    expect(merged.model).toEqual({ value: "Golf Variant", source: "ai", confidence: "medium" });
    expect(merged.colour?.source).toBe("ai");
    expect(merged.manufactureYear).toBeUndefined(); // not in the text
    expect(merged.vin).toBeUndefined(); // invented
    expect(merged.powerKw).toBeUndefined();
    expect(merged.fuel?.source).toBe("certificate");
    expect(mergeAiAnswer(base, null, text)).toEqual(base);
  });
});

describe("claim document classification", () => {
  it("photos, e-mails, file names, then the first page; unsure → other", () => {
    expect(classifyClaimDocument({ fileName: "IMG_2001.HEIC", mimeType: "image/heic" })).toMatchObject({ kind: "photo", confidence: "medium" });
    expect(classifyClaimDocument({ fileName: "IMG_2001.HEIC", mimeType: "image/heic", text: "" })).toMatchObject({ kind: "photo", confidence: "high" });
    // A phone photo of a paper document is classified from its text.
    expect(classifyClaimDocument({ fileName: "scan-001.png", mimeType: "image/png", text: "CONSTAT AMIABLE\nD ACCIDENT AUTOMOBILE" })).toMatchObject({ kind: "accident_report", confidence: "medium" });
    expect(classifyClaimDocument({ fileName: "mail.eml", mimeType: "message/rfc822" }).kind).toBe("correspondence");
    expect(classifyClaimDocument({ fileName: "constat_amiable_scan.pdf", mimeType: "application/pdf" })).toMatchObject({ kind: "accident_report", confidence: "high" });
    expect(classifyClaimDocument({ fileName: "Devis-carrosserie-778.pdf", mimeType: "application/pdf" }).kind).toBe("quotation");
    expect(classifyClaimDocument({ fileName: "scan.pdf", mimeType: "application/pdf", text: "CABINET D'EXPERTISE\nRapport d'expertise n° 45" })).toMatchObject({ kind: "expert_report", confidence: "medium" });
    expect(classifyClaimDocument({ fileName: "scan.pdf", mimeType: "application/pdf", text: "Objet : accord de prise en charge" }).kind).toBe("correspondence");
    expect(classifyClaimDocument({ fileName: "scan.pdf", mimeType: "application/pdf", text: "lorem ipsum" })).toEqual({ kind: "other", confidence: "low", rule: null });
    expect(aiKindOf({ kind: "invoice" })).toBe("invoice");
    expect(aiKindOf({ kind: "contract" })).toBeNull();
  });
});
