/** M04/B1: legacy (unstructured) quote and invoice used to prove the PDFs print exactly as before M04. */
const lines = [
  { name: "Carrelage", quantity: 2, baseUnitPriceExcludingTax: 10000, unitPriceExcludingTax: 10000, discountPercentage: 0, vatRate: 17, totalExcludingTaxBeforeDiscount: 20000, discountAmountExcludingTax: 0, totalExcludingTax: 20000, vatAmount: 3400, totalIncludingTax: 23400 },
  { name: "Pose avec remise", quantity: 3, baseUnitPriceExcludingTax: 5000, unitPriceExcludingTax: 4500, discountPercentage: 10, vatRate: 17, totalExcludingTaxBeforeDiscount: 15000, discountAmountExcludingTax: 1500, totalExcludingTax: 13500, vatAmount: 2295, totalIncludingTax: 15795 },
  { name: "Note libre", quantity: 1, baseUnitPriceExcludingTax: 0, unitPriceExcludingTax: 0, discountPercentage: 0, vatRate: 0, totalExcludingTaxBeforeDiscount: 0, discountAmountExcludingTax: 0, totalExcludingTax: 0, vatAmount: 0, totalIncludingTax: 0, lineType: "free_text" as const },
  { name: "Plinthes", quantity: 1000, baseUnitPriceExcludingTax: 150, unitPriceExcludingTax: 150, discountPercentage: 0, vatRate: 8, totalExcludingTaxBeforeDiscount: 150000, discountAmountExcludingTax: 0, totalExcludingTax: 150000, vatAmount: 12000, totalIncludingTax: 162000 },
];

const totals = {
  totalExcludingTaxBeforeDiscount: 185000,
  totalDiscountExcludingTax: 1500,
  totalExcludingTax: 183500,
  totalVat: 17695,
  totalIncludingTax: 201195,
};

export const legacyPdfQuote = {
  quoteNumber: "DEV-2026-042",
  date: new Date("2026-12-01T00:00:00Z"),
  status: "sent" as const,
  clientSnapshot: { fullName: "Client SA", email: "c@example.test" },
  lineItems: lines,
  ...totals,
  validityDays: 30,
};

export const legacyPdfInvoice = {
  invoiceNumber: "FAC-2026-042",
  date: new Date("2026-12-01T00:00:00Z"),
  dueDate: new Date("2026-12-31T00:00:00Z"),
  status: "unpaid" as const,
  clientSnapshot: { fullName: "Client SA" },
  lineItems: lines,
  ...totals,
};
