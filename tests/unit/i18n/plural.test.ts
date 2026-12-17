/**
 * Client report 17 Dec 2026 I13/R27: singular / plural agreement instead of "(s)" texts in the site journal.
 */
import { describe, expect, it } from "vitest";

import { dailyReportMessages } from "@/lib/i18n/daily-report-messages";
import { dailyReportHeadcountText, pluralForm, translatePlural } from "@/lib/i18n/plural";

describe("pluralForm", () => {
  it("French: 0 and 1 are singular, 2 and more plural", () => {
    expect([0, 1, 2, 5].map((count) => pluralForm("fr", count))).toEqual(["one", "one", "other", "other"]);
  });
  it("English: only 1 is singular", () => {
    expect([0, 1, 2].map((count) => pluralForm("en", count))).toEqual(["other", "one", "other"]);
  });
});

describe("site journal texts", () => {
  it("headcount: '1 (1 salarié, 0 sous-traitant)' and '5 (2 salariés, 3 sous-traitants)'", () => {
    expect(dailyReportHeadcountText("fr", { total: 1, company: 1, subcontractors: 0 })).toBe("1 (1 salarié, 0 sous-traitant)");
    expect(dailyReportHeadcountText("fr", { total: 5, company: 2, subcontractors: 3 })).toBe("5 (2 salariés, 3 sous-traitants)");
    expect(dailyReportHeadcountText("en", { total: 1, company: 1, subcontractors: 0 })).toBe("1 (1 staff, 0 subcontracted)");
  });

  it("people, photos, new photos, selected: no '(s)'", () => {
    expect(translatePlural("fr", "dailyReports.pdf.people", 1)).toBe("1 personne");
    expect(translatePlural("fr", "dailyReports.pdf.people", 3)).toBe("3 personnes");
    expect(translatePlural("en", "dailyReports.pdf.people", 3)).toBe("3 people");
    expect(translatePlural("fr", "dailyReports.pdf.morePhotos", 1)).toBe("1 autre photo dans le chantier.");
    expect(translatePlural("fr", "dailyReports.pdf.morePhotos", 2)).toBe("2 autres photos dans le chantier.");
    expect(translatePlural("fr", "dailyReports.form.newPhotos", 2)).toBe("2 nouvelles photos jointes");
    expect(translatePlural("fr", "dailyReports.form.selectedCount", 1)).toBe("1 sélectionné");
    expect(translatePlural("fr", "dailyReports.form.selectedCount", 4)).toBe("4 sélectionnés");
    expect(translatePlural("fr", "dailyReports.ui.photosCount", 1)).toBe("1 photo");
    expect(translatePlural("fr", "dailyReports.form.pendingPhotos", 2)).toBe("2 photos seront envoyées à l’enregistrement.");
  });

  it("the upload texts exist in both languages and no daily report text keeps '(s)'", () => {
    expect(translatePlural("fr", "dailyReports.form.pendingPhotos", 1)).toContain("sera envoyée");
    expect(dailyReportMessages.fr.dailyReports.form.uploadingPhotos).toBe("Envoi des photos…");
    expect(dailyReportMessages.en.dailyReports.form.uploadingPhotos).toBe("Uploading photos…");
    expect(JSON.stringify(dailyReportMessages)).not.toMatch(/\(s\)/);
  });
});
