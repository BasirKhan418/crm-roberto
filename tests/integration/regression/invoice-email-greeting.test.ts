/**
 * Roberto's review R-04: invoice FAC-2026-002 reached the customer with "Bonjour ZENITH," twice: the email layout
 * adds a greeting and the prefilled send message (or a company template) opens with one too. The layout now adds its
 * greeting only when the message has none. The PDF stays attached and the invoice details stay in the email.
 */
import { beforeEach, describe, expect, it } from "vitest";

import { messageStartsWithGreeting, sendInvoice } from "@/lib/email";
import { clearOutbox, getOutbox } from "@/lib/testing/outbox";

const count = (html: string, needle: string) => html.split(needle).length - 1;

async function send(messageBody: string | undefined, locale: "fr" | "en" = "fr") {
  clearOutbox();
  await sendInvoice({
    to: "compta@zenith.lu",
    clientName: "ZENITH",
    invoiceNumber: "FAC-2026-002",
    paymentUrl: null,
    amount: "494,91 €",
    companyName: "Garage Martin",
    pdfBuffer: Buffer.from("%PDF-1.4 test"),
    locale,
    messageBody,
  } as Parameters<typeof sendInvoice>[0]);
  const [message] = getOutbox();
  return message;
}

beforeEach(() => clearOutbox());

describe("R-04 invoice email greeting", () => {
  it("shows the greeting once when the message already starts with it (the prefilled send message)", async () => {
    const message = await send("Bonjour ZENITH,\n\nVeuillez trouver ci-joint votre facture FAC-2026-002.\n\nCordialement,\nGarage Martin");
    expect(count(message.html ?? "", "Bonjour ZENITH,")).toBe(1);
    expect(message.attachments.map((file) => file.filename)).toEqual(["FAC-2026-002.pdf"]);
    expect(message.html).toContain("FAC-2026-002");
    expect(message.html).toContain("494,91 €");
  });

  it("still greets the customer when the message has no greeting (default text)", async () => {
    const message = await send(undefined);
    expect(count(message.html ?? "", "Bonjour ZENITH,")).toBe(1);
  });

  it("recognises the usual greetings, not ordinary first lines", () => {
    for (const greeting of ["Bonjour ZENITH,", "Dear ZENITH,", "Hello,", "Madame, Monsieur,", "Chère cliente,", "Good morning Paul,"]) {
      expect(messageStartsWithGreeting(`${greeting}\n\nText`), greeting).toBe(true);
    }
    for (const body of ["Veuillez trouver votre facture.", "Here is your invoice.", "Hier ist Ihre Rechnung.", ""]) {
      expect(messageStartsWithGreeting(body), body).toBe(false);
    }
  });
});
