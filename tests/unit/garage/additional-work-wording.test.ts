import { describe, expect, it } from "vitest";

import { amendmentText, completionText } from "@/lib/garage/additional-work";
import { translate } from "@/lib/i18n/messages";

describe("garage wording of amendments (« Travaux supplémentaires », §8)", () => {
  it("garages read their own wording; other trades keep the amendment texts", () => {
    expect(amendmentText("fr", "amendments.ui.newAmendment", true)).toBe("Nouveaux travaux supplémentaires");
    expect(amendmentText("en", "amendments.pdf.title", true)).toBe("ADDITIONAL WORK");
    expect(amendmentText("fr", "amendments.ui.newAmendment", false)).toBe(translate("fr", "amendments.ui.newAmendment"));
    expect(amendmentText("en", "amendments.email.subject", true, { number: "AV-1", project: "PRJ-1" })).toBe("Additional work AV-1 to approve · PRJ-1");
  });

  it("speaks of the repair order, not the contract, on the screen, the public page and the PDF", () => {
    expect(amendmentText("fr", "amendments.publicUi.project", true)).toBe("Ordre de réparation");
    expect(amendmentText("en", "amendments.pdf.project", true)).toBe("Repair order");
    expect(amendmentText("en", "amendments.pdf.newContract", true)).toBe("New repair total");
    expect(amendmentText("fr", "amendments.ui.contractImpact", true)).toBe("Impact sur la réparation");
    expect(amendmentText("en", "amendments.pdf.project", false)).toBe(translate("en", "amendments.pdf.project"));
  });

  it("falls back to the amendment text when the garage has no wording for a key", () => {
    expect(amendmentText("en", "amendments.ui.saving", true)).toBe(translate("en", "amendments.ui.saving"));
    expect(amendmentText("en", "projects.notFound", true)).toBe(translate("en", "projects.notFound"));
  });
});

describe("garage wording of the completion report (« Contrôle et restitution », §14)", () => {
  it("garages read the restitution wording; other trades keep the completion texts", () => {
    expect(completionText("fr", "completion.ui.create", true)).toBe("Créer le rapport de restitution");
    expect(completionText("en", "completion.ui.reservations.title", true)).toBe("Remarks at handover");
    expect(completionText("en", "completion.email.signedSubject", true, { company: "G", project: "PRJ-1" })).toBe("G: signed restitution report for PRJ-1");
    expect(completionText("fr", "completion.ui.create", false)).toBe(translate("fr", "completion.ui.create"));
    expect(completionText("en", "completion.ui.save", true)).toBe(translate("en", "completion.ui.save"));
  });
});
