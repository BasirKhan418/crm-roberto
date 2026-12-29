/** Client report 28 Dec 2026: the document stays readable at every zoom, and a contact is found among all of them. */
import { describe, expect, it } from "vitest";

import { readableBox } from "@/components/tenders/respond/ZonePages";
import { matchingClient } from "@/lib/contacts/record-options";
import { clientSearchWord } from "@/lib/tenders/document-info";
import { canvasRatio } from "@/lib/tenders/pdf-canvas";

describe("values written on the document", () => {
  const box = { left: 400, top: 100, width: 43, height: 7 };

  it("keeps a readable size when the page is shown small, amounts growing to the left", () => {
    const shown = readableBox(box, 5.5, true, "12 400,00 €", 470);
    expect(shown.fontSize).toBe(10);
    expect(shown.left + shown.width).toBeCloseTo(443);
    expect(shown.width).toBeGreaterThan(43);
    expect(shown.top + shown.height / 2).toBeCloseTo(103.5);
  });

  it("grows a text to the right and never beyond the page", () => {
    const shown = readableBox({ ...box, left: 300 }, 5, false, "cent quarante-cinq euros et cinquante centimes", 470);
    expect(shown.left).toBe(300);
    expect(shown.left + shown.width).toBeLessThanOrEqual(473);
    expect(shown.fontSize).toBeGreaterThan(5);
  });

  it("is exactly the stamped size once that one is large enough", () => {
    expect(readableBox(box, 14, true, "62,00", 470)).toEqual({ ...box, fontSize: 14 });
  });
});

describe("sharpness of the pages", () => {
  it("draws the pixels of the screen, within what a phone accepts", () => {
    expect(canvasRatio({ width: 600, height: 850 }, 2)).toBe(2);
    expect(canvasRatio({ width: 600, height: 850 }, 0)).toBe(1);
    const large = { width: 2400, height: 3400 };
    const ratio = canvasRatio(large, 3);
    expect(large.width * ratio * large.height * ratio).toBeLessThanOrEqual(16_000_001);
  });
});

describe("contact named by a document", () => {
  const items = [
    { _id: "1", name: "Dupont Électricité S.à r.l.", hint: "Jean Dupont · info@dupont.lu · Mersch", person: "Jean Dupont" },
    { _id: "2", name: "Commune de Mersch", hint: null },
  ];

  it("searches with the word that identifies the name", () => {
    expect(clientSearchWord("Commune de Mersch")).toBe("mersch");
    expect(clientSearchWord("M. Dupont")).toBe("dupont");
    expect(clientSearchWord("Syndic")).toBe("syndic");
    expect(clientSearchWord("")).toBe("");
  });

  it("matches the e-mail first, then the name in any order", () => {
    expect(matchingClient(items, { email: "INFO@dupont.lu", name: "Commune de Mersch" })?._id).toBe("1");
    expect(matchingClient(items, { name: "ELECTRICITE DUPONT S.A R.L." })?._id).toBe("1");
    expect(matchingClient(items, { name: "M. Jean Dupont" })?._id).toBe("1");
    // The town of a contact is not its name.
    expect(matchingClient(items, { name: "Mersch" })).toBeNull();
    expect(matchingClient(items, {})).toBeNull();
  });
});
