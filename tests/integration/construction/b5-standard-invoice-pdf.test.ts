/**
 * M07/B5 (T8): a STANDARD invoice renders exactly as before M07. The SHA-256 of each rendered PDF (system time
 * frozen, so the PDF creation date is fixed) was captured from lib/pdf/InvoicePdfTemplate.tsx BEFORE the M07 change
 * (commit c4f7dd1) for four standard variants: plain lines, structured lines + payments + paid status, custom fields
 * + legal mentions + footer + payment link (EN), and a deposit / overdue invoice with late fees. Byte-identical output
 * proves the project-billing additions never touch a standard invoice. The text is compared too, for a readable diff.
 */
import { createHash } from "crypto";

import { renderToBuffer, type DocumentProps } from "@react-pdf/renderer";
import React from "react";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

import { InvoicePdfTemplate } from "@/lib/pdf/InvoicePdfTemplate";
import { extractPdfText } from "@/tests/setup/pdf-text";

type Props = React.ComponentProps<typeof InvoicePdfTemplate>;

const company = {
  companyName: "Roby Bau SARL",
  ownerName: "Roberto",
  streetNumber: "12",
  streetName: "rue du Fort",
  postalCode: "1234",
  city: "Luxembourg",
  country: "LU",
  phone: "+352 123 456",
  businessEmail: "contact@roby.test",
  vatNumber: "LU12345678",
  rcsNumber: "B123456",
  businessAuthorizationNumber: "10012345/1",
  matriculeNumber: "2020 1234 567",
  iban: "LU28 0019 4006 4475 0000",
  bankName: "BCEE",
  logoUrl: null,
};

const line = (name: string, quantity: number, unit: number, extra: Record<string, unknown> = {}) => ({
  name,
  quantity,
  baseUnitPriceExcludingTax: unit,
  discountPercentage: 0,
  discountAmountExcludingTax: 0,
  vatRate: 17,
  totalExcludingTax: Math.round(quantity * unit),
  ...extra,
});

const STANDARD_VARIANTS: Array<[string, Props]> = [
  [
    "plain-fr",
    {
      invoice: {
        status: "unpaid",
        invoiceNumber: "FAC-2026-001",
        quoteNumber: null,
        date: new Date("2026-12-01T09:00:00Z"),
        dueDate: new Date("2026-12-31T00:00:00Z"),
        clientSnapshot: { fullName: "Client SA", address: "1 rue de la Gare, 1611 Luxembourg", email: "client@example.test", phone: "+352 1" },
        lineItems: [line("Carrelage", 2, 10000), line("Pose", 3.5, 4500), line("Note libre", 1, 0, { lineType: "free_text" })],
        totalExcludingTaxBeforeDiscount: 35750,
        totalDiscountExcludingTax: 0,
        totalExcludingTax: 35750,
        totalVat: 6078,
        totalIncludingTax: 41828,
        depositPercentage: 100,
        notes: "Merci pour votre confiance.",
        payments: [],
      },
      company,
      paymentUrl: null,
      locale: "fr",
    },
  ],
  [
    "structured-paid-fr",
    {
      invoice: {
        status: "paid",
        invoiceNumber: "FAC-2026-002",
        quoteNumber: "DEV-2026-004",
        date: new Date("2026-11-15T09:00:00Z"),
        dueDate: new Date("2026-12-15T00:00:00Z"),
        clientSnapshot: { fullName: "Mme Dupont", companyName: "Dupont SA", addressDetails: { streetNumber: "3", streetName: "rue Haute", postalCode: "4000", city: "Esch", country: "LU" } },
        lineItems: [
          line("LOT 1", 0, 0, { kind: "section", number: "1", level: 0 }),
          line("Chape", 20.5, 3000, { kind: "item", number: "1.1", level: 1, unit: "m²" }),
          line("Remarque", 0, 0, { kind: "note", number: null, level: 1 }),
        ],
        totalExcludingTaxBeforeDiscount: 61500,
        totalDiscountExcludingTax: 0,
        totalExcludingTax: 61500,
        totalVat: 10455,
        totalIncludingTax: 71955,
        depositPercentage: 100,
        notes: null,
        payments: [
          { amount: 50000, method: "bank_transfer", type: "deposit", paidAt: new Date("2026-11-20T10:00:00Z") },
          { amount: 21955, method: "card", type: "remaining_balance", paidAt: new Date("2026-11-25T10:00:00Z") },
        ],
      },
      company,
      paymentUrl: null,
      locale: "fr",
    },
  ],
  [
    "custom-fields-en",
    {
      invoice: {
        customFieldRows: [
          { label: "Site", value: "Esch-sur-Alzette" },
          { label: "Surface", value: "12.5 m²" },
        ],
        legalMentions: "Late payment penalties apply.",
        footerText: "Thank you.",
        status: "partial_paid",
        invoiceNumber: "FAC-2026-003",
        date: new Date("2026-10-01T09:00:00Z"),
        dueDate: null,
        clientSnapshot: { fullName: "Client Ltd" },
        lineItems: [line("Consulting", 1, 125000, { discountPercentage: 10, discountAmountExcludingTax: 12500, totalExcludingTax: 112500 })],
        totalExcludingTaxBeforeDiscount: 125000,
        totalDiscountExcludingTax: 12500,
        totalExcludingTax: 112500,
        totalVat: 19125,
        totalIncludingTax: 131625,
        payments: [{ amount: 30000, method: "cash", type: "deposit", createdAt: new Date("2026-10-05T10:00:00Z") }],
      },
      company: { ...company, companyName: null },
      paymentUrl: "http://localhost/pay/token-abc",
      locale: "en",
    },
  ],
  [
    "late-fees-en",
    {
      invoice: {
        status: "overdue",
        invoiceNumber: "FAC-2025-099",
        date: "2025-12-01T09:00:00.000Z",
        dueDate: "2025-12-31T00:00:00.000Z",
        clientSnapshot: { fullName: "Late Payer" },
        lineItems: [line("Service", 1, 50000)],
        totalExcludingTaxBeforeDiscount: 50000,
        totalDiscountExcludingTax: 0,
        totalExcludingTax: 50000,
        totalVat: 8500,
        totalIncludingTax: 58500,
        lateFeeAmountCents: 4000,
        depositPercentage: 30,
      },
      company: null,
      locale: "en",
    },
  ],
];

/**
 * Captured from the pre-M07 template (c4f7dd1) with the system time frozen at 2026-12-04T10:00:00Z; re-captured after
 * the deliberate layout change of Roberto's review (R-01 logo, R-02 legal footer, R-03 payment summary), whose text is
 * checked in tests/integration/pdf/invoice-pdf-layout.test.ts. "structured-paid-fr" re-captured once more for report v3
 * I16 (subtotal rows read "Sous-total section 1"). All four re-captured for the client report of 16 Dec 2026 (bank
 * details labelled « Banque : / IBAN : » and left out when empty). The three without a discount re-captured for the
 * client report of 17 Dec 2026 (R7: no « Total HT » before discount nor « Remise » row when the discount is 0).
 * "structured-paid-fr" re-captured for the garage QA report of 18 Dec 2026 (RG14: the invoice converted from a quote
 * prints « Devis : DEV-2026-004 » under the customer). Any other change to a standard invoice still fails here.
 */
const EXPECTED_SHA256: Record<string, string> = {
  "plain-fr": "37c85ca814a9e37619802ca5ef82f1afe2b9061df55e0d04d95e794b0b3954ba",
  "structured-paid-fr": "539024201dfc258b1ce94d755329d3551c48a16f967c678ad0fe247367ae1d78",
  "custom-fields-en": "8a051ac998cbba864110e726610d981ae2a0606f62644df20d043057c88570e9",
  "late-fees-en": "ce527f3bb043260c853586961f38a80bb8401cb20e83f9fa818ee90b07c17820",
};

async function render(props: Props): Promise<Buffer> {
  return renderToBuffer(React.createElement(InvoicePdfTemplate, props) as unknown as React.ReactElement<DocumentProps>);
}

beforeAll(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date("2026-12-04T10:00:00Z"));
});
afterAll(() => {
  vi.useRealTimers();
});

describe("standard invoice PDF is unchanged by M07 (byte-identical)", () => {
  it.each(STANDARD_VARIANTS)("%s", async (name, props) => {
    const first = await render(props);
    const second = await render(props);
    // Deterministic with a frozen clock (the comparison below is meaningful).
    expect(second.equals(first)).toBe(true);
    const sha = createHash("sha256").update(first).digest("hex");
    expect(sha, `${name}: ${(await extractPdfText(first)).join("\n---\n")}`).toBe(EXPECTED_SHA256[name]);
  });
});
