import { describe, expect, it } from "vitest";

import { insuranceLines, pdfCompanyData } from "@/lib/pdf/company-data";
import { updateCompanyProfileSchema } from "@/validators/cprofile.schema";

describe("insurance and qualifications on PDFs (report v3 I17)", () => {
  it("prints only what is set, in the document language", () => {
    const company = pdfCompanyData({
      companyName: "Roby Bau",
      decennaleInsurer: "AXA",
      decennalePolicyNumber: "DEC-123",
      decennaleValidUntil: "2027-12-31",
      rcInsurer: " ",
      qualifications: "Qualibat 3311",
    });
    expect(insuranceLines(company, "fr")).toEqual({
      title: "Assurances et qualifications",
      lines: ["Assurance décennale : AXA, police n° DEC-123, valable jusqu’au 31/12/2027", "Qualifications et agréments : Qualibat 3311"],
    });
    expect(insuranceLines(company, "en").lines[0]).toBe("Ten-year liability insurance: AXA, policy no. DEC-123, valid until 31/12/2027");
    expect(insuranceLines(pdfCompanyData({ companyName: "X" }), "fr").lines).toEqual([]);
    expect(insuranceLines(null, "fr").lines).toEqual([]);
  });

  it("the profile accepts the fields, clears empty ones and refuses a bad date", () => {
    const parsed = updateCompanyProfileSchema.safeParse({ decennaleInsurer: "AXA", decennaleValidUntil: "2027-12-31", rcInsurer: "", qualifications: "" });
    expect(parsed.success).toBe(true);
    if (parsed.success) expect(parsed.data).toMatchObject({ decennaleInsurer: "AXA", decennaleValidUntil: "2027-12-31", rcInsurer: null, qualifications: null });
    expect(updateCompanyProfileSchema.safeParse({ rcValidUntil: "31/12/2027" }).success).toBe(false);
  });
});
