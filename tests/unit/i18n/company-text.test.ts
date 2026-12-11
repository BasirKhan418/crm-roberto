/** Screens with their own text table (lib/i18n/company-text.ts) and PDF labels use the company's words too. */
// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { createMessageAdapter, withClientWord } from "@/lib/terminology-client";

const words = { client: { fr: "Maître d'ouvrage" }, clients: { fr: "Maîtres d'ouvrage" } };

beforeEach(() => {
  // setTranslationAdapter only acts in a browser.
  vi.stubGlobal("window", {});
  vi.resetModules();
});
afterEach(() => vi.unstubAllGlobals());

async function load(active: boolean) {
  const messages = await import("@/lib/i18n/messages");
  if (active) messages.setTranslationAdapter(createMessageAdapter(words));
  return import("@/lib/i18n/company-text");
}

describe("companyText", () => {
  it("returns the very same table without a renamed term", async () => {
    const { companyText } = await load(false);
    const table = { title: "Nouveau client" };
    expect(companyText(table, "fr")).toBe(table);
  });

  it("rewrites nested texts, keeps the same object between renders, and leaves typed-in names alone", async () => {
    const { companyText } = await load(true);
    const table = { title: "Nouveau client", nested: { list: ["Tous les clients"] }, remove: (name: string, count: number) => `Supprimer le client ${name} (${count})`, size: 3 };
    const out = companyText(table, "fr");
    expect(out.title).toBe("Nouveau maître d'ouvrage");
    expect(out.nested.list[0]).toBe("Tous les maîtres d'ouvrage");
    expect(out.remove("Client Martin", 2)).toBe("Supprimer le maître d'ouvrage Client Martin (2)");
    expect(out.size).toBe(3);
    expect(companyText(table, "fr")).toBe(out);
  });
});

describe("withClientWord (PDF, signature page)", () => {
  it("replaces the word in the labels and leaves them untouched without one", () => {
    const labels = { clientInfo: "Client", name: "Nom du client :", refused: "REFUSÉ (CLIENT)" };
    expect(withClientWord(labels, null, "fr")).toBe(labels);
    expect(withClientWord(labels, { one: "Maître d'ouvrage", other: "Maîtres d'ouvrage" }, "fr")).toMatchObject({ clientInfo: "Maître d'ouvrage", name: "Nom du maître d'ouvrage :" });
  });
});
