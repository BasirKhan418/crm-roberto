/**
 * Server (API) messages: EN/FR parity of lib/i18n/server-messages-dictionary.ts, keys with values
 * (createI18nKey params), the legacy status words, and messageMatchText for wording checks.
 */
import { describe, expect, it } from "vitest";

import { createI18nKey, messageMatchText, resolveTranslatedText } from "@/lib/i18n/messages";
import { serverMessagesDictionary } from "@/lib/i18n/server-messages-dictionary";
import { unexpectedErrorMessage } from "@/lib/i18n/server-messages";

const en = serverMessagesDictionary.en.serverMessages as Record<string, string>;
const fr = serverMessagesDictionary.fr.serverMessages as Record<string, string>;
const placeholders = (text: string) => [...text.matchAll(/\{(\w+)\}/g)].map((match) => match[1]).sort();

describe("serverMessages EN/FR parity", () => {
  it("has the same keys in both languages, with non-empty texts and the same placeholders", () => {
    expect(Object.keys(fr).sort()).toEqual(Object.keys(en).sort());
    for (const key of Object.keys(en)) {
      expect(en[key].trim(), key).not.toBe("");
      expect(fr[key].trim(), key).not.toBe("");
      expect(placeholders(fr[key]), key).toEqual(placeholders(en[key]));
    }
  });
});

describe("server message keys in the UI", () => {
  it("translates a key into the user's language", () => {
    const key = createI18nKey("serverMessages.invoiceNotFound");
    expect(resolveTranslatedText("en", key)).toBe("Invoice not found");
    expect(resolveTranslatedText("fr", key)).toBe("Facture introuvable");
  });

  it("fills the values sent with a key", () => {
    const key = createI18nKey("serverMessages.fileTooLarge", { maxMb: 25 });
    expect(key).toBe('__i18n__:serverMessages.fileTooLarge|{"maxMb":25}');
    expect(resolveTranslatedText("en", key)).toBe("File too large. Max 25 MB allowed");
    expect(resolveTranslatedText("fr", key)).toBe("Fichier trop volumineux. Taille maximale : 25 Mo");
  });

  it("keeps keys without values unchanged", () => {
    expect(createI18nKey("serverMessages.quoteNotFound")).toBe("__i18n__:serverMessages.quoteNotFound");
    expect(createI18nKey("serverMessages.quoteNotFound", {})).toBe("__i18n__:serverMessages.quoteNotFound");
  });

  it("translates the plain status words shared helpers still return", () => {
    expect(resolveTranslatedText("fr", "Forbidden")).toBe(fr.forbidden);
    expect(resolveTranslatedText("fr", "Unauthorized")).toBe(fr.unauthorized);
    expect(resolveTranslatedText("fr", "Feature disabled")).toBe(fr.featureDisabled);
    expect(resolveTranslatedText("fr", "Company suspended")).toBe(fr.companySuspended);
    expect(resolveTranslatedText("en", "Some other text")).toBe("Some other text");
  });
});

describe("messageMatchText", () => {
  it("turns a key into plain words, so wording checks keep working", () => {
    expect(messageMatchText(createI18nKey("serverMessages.userNotFound"))).toBe("user not found");
    expect(messageMatchText(createI18nKey("serverMessages.expenseNotFound"))).toContain("not found");
    expect(messageMatchText(createI18nKey("serverMessages.fileTooLarge", { maxMb: 25 }))).toBe("file too large");
    expect(messageMatchText("Account Suspended")).toBe("account suspended");
    expect(messageMatchText(undefined)).toBe("");
  });
});

describe("unexpectedErrorMessage", () => {
  it("returns the generic translated message and never the error details", () => {
    const original = console.error;
    console.error = () => undefined;
    try {
      const message = unexpectedErrorMessage(new Error("MongoServerError: E11000 duplicate key"), "Error deleting client");
      expect(message).toBe(createI18nKey("serverMessages.unexpectedError"));
      expect(resolveTranslatedText("fr", message)).toBe(fr.unexpectedError);
    } finally {
      console.error = original;
    }
  });
});
