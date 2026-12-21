/**
 * Client spec 21 Dec 2026 §1.3 (G3) — the multi-recipient send window: 1 main recipient (signs) + unlimited Cc,
 * format checked, duplicates refused, pre-fill order, "opened" image in each e-mail.
 */
import { describe, expect, it } from "vitest";

import { withTrackingPixel } from "@/lib/email";
import { checkRecipients, prefillFrom, SEND_CC_MAX, splitEmails } from "@/lib/send/recipients";

describe("G3 recipients", () => {
  it("accepts 1 main recipient + several Cc, lower-cased and trimmed", () => {
    const result = checkRecipients({ to: " Chef@EG.lu ", cc: ["a@x.lu", "B@y.lu", "c@z.lu", "d@w.lu"] });
    expect(result).toEqual({ ok: true, value: { to: "chef@eg.lu", cc: ["a@x.lu", "b@y.lu", "c@z.lu", "d@w.lu"] } });
  });

  it("requires the main recipient", () => {
    expect(checkRecipients({ to: "", cc: ["a@x.lu"] })).toMatchObject({ ok: false, field: "to", messageKey: "sendDialog.errors.toRequired" });
  });

  it("refuses an invalid address, in À or in Cc", () => {
    expect(checkRecipients({ to: "pas-une-adresse", cc: [] })).toMatchObject({ ok: false, field: "to", messageKey: "sendDialog.errors.invalid" });
    expect(checkRecipients({ to: "a@x.lu", cc: ["b@y"] })).toMatchObject({ ok: false, field: "cc", messageKey: "sendDialog.errors.invalid", email: "b@y" });
  });

  it("refuses duplicates, also between À and Cc", () => {
    expect(checkRecipients({ to: "a@x.lu", cc: ["A@x.lu"] })).toMatchObject({ ok: false, field: "cc", messageKey: "sendDialog.errors.duplicate" });
    expect(checkRecipients({ to: "a@x.lu", cc: ["b@y.lu", "b@y.lu"] })).toMatchObject({ ok: false, messageKey: "sendDialog.errors.duplicate" });
  });

  it("allows far more than 3 copies (technical cap only)", () => {
    const cc = Array.from({ length: SEND_CC_MAX }, (_, index) => `copy${index}@x.lu`);
    expect(checkRecipients({ to: "a@x.lu", cc }).ok).toBe(true);
    expect(checkRecipients({ to: "a@x.lu", cc: [...cc, "one-more@x.lu"] })).toMatchObject({ ok: false, messageKey: "sendDialog.errors.tooMany" });
  });

  it("splits pasted lists on commas, semicolons and spaces", () => {
    expect(splitEmails("a@x.lu, B@y.lu;c@z.lu  d@w.lu")).toEqual(["a@x.lu", "b@y.lu", "c@z.lu", "d@w.lu"]);
  });
});

describe("G3 pre-fill", () => {
  it("puts the tender sender as main recipient and the tender's other recipients in Cc", () => {
    const prefill = prefillFrom(
      [
        { email: "Expediteur@EG.lu", source: "tenderSender" },
        { email: "client@x.lu", source: "client" },
        { email: "cc1@eg.lu", source: "tenderCc" },
        { email: "cc2@eg.lu", source: "tenderCc" },
        { email: "expediteur@eg.lu", source: "project" },
      ],
      { ccSources: ["tenderCc", "lastSend"] }
    );
    expect(prefill.to).toBe("expediteur@eg.lu");
    expect(prefill.cc).toEqual(["cc1@eg.lu", "cc2@eg.lu"]);
    // Duplicates dropped; everyone stays available as a suggestion.
    expect(prefill.suggestions.map((entry) => entry.email)).toEqual(["expediteur@eg.lu", "client@x.lu", "cc1@eg.lu", "cc2@eg.lu"]);
  });

  it("goes back to the last send for a resend / reminder", () => {
    const prefill = prefillFrom(
      [
        { email: "main@x.lu", source: "lastSend" },
        { email: "copy@x.lu", source: "lastSend" },
        { email: "client@x.lu", source: "client" },
      ],
      { to: "main@x.lu", ccSources: ["lastSend"] }
    );
    expect(prefill).toMatchObject({ to: "main@x.lu", cc: ["copy@x.lu"] });
  });
});

describe("G3 opened image", () => {
  it("adds the recipient's image before </body>", () => {
    const html = withTrackingPixel("<html><body><p>Bonjour</p></body></html>", "https://app/api/public/mail-open/abc");
    expect(html).toContain('<img src="https://app/api/public/mail-open/abc" width="1" height="1"');
    expect(html.indexOf("<img")).toBeLessThan(html.indexOf("</body>"));
  });

  it("changes nothing without an URL", () => {
    expect(withTrackingPixel("<p>x</p>", null)).toBe("<p>x</p>");
  });
});
