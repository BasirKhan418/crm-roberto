# M07 – How ROBY books the new invoice kinds (for Khaled and the accountant)

M07 adds four new kinds of document to ROBY's invoices. They all share the company's normal numbering.

| Kind | Example number | What it is | How ROBY counts it |
|---|---|---|---|
| Standard invoice | FAC-2026-001 | Unchanged from before M07 | Revenue |
| Advance invoice (facture d'acompte) | FAC-2026-002 | A share of the contract, invoiced before the work | Revenue, like any invoice |
| Progress invoice (situation de travaux) | FAC-2026-003 | The work completed since the last invoice, minus a share of the advance | Revenue, like any invoice |
| Final invoice (facture de solde) | FAC-2026-004 | All remaining work, minus whatever advance is left | Revenue, like any invoice |
| Credit note (avoir) | AV-2026-001 | Corrects an invoice that has already been issued | Revenue **negative**: HT, VAT and TTC |

## Rules

- **One invoice series.** Advance, progress and final invoices take the next number in the normal invoice series (FAC-…), so the series stays unique and continuous, as the law requires. Credit notes have their own series (AV-YYYY-NNN). The prefix can be configured later.
- **An issued invoice can never be changed.** A mistake is corrected by a credit note that points to the original invoice.
- **Credit notes are stored with positive amounts and counted negative everywhere:**
  - the financial dashboard (revenue, VAT collected, monthly trend);
  - the invoice KPIs (amounts are net; invoice counts do not include credit notes);
  - project profitability;
  - the accountant portal sales list (shown negative, with a "Credit note" badge and the number of the credited invoice);
  - the accounting rows export and the VAT summary.
- **General ledger.** A credit note reverses the sale, with positive amounts on the opposite sides:
  - credit 411 Customers (TTC);
  - debit 706 Sales (HT);
  - debit 44571 Output VAT.
- **Nothing to collect on a credit note.** Its status is "paid", it never gets a payment link, reminders, overdue marking or legal recovery, and it is not counted as unpaid or overdue.
- **Advances are deducted from later invoices.** Each progress invoice deducts a share of the advances, in proportion to the work it bills ("prorata" mode, the default). The final invoice deducts everything still left. The deduction is printed on the invoice and split by VAT rate. Over the whole project, the HT of all advance + progress + final invoices adds up exactly to the contract total (original contract plus accepted amendments).
- **Recurrence** is only possible on standard invoices.

## What the accountant sees in exports

| Kind of row | In the exports | HT, VAT, TTC |
|---|---|---|
| Sale invoice, any kind including advance, progress and final | Sale row | Positive |
| Credit note | Sale row | Negative |

Advances recovered on a progress or final invoice are already netted into that invoice's HT and VAT. No separate recovery row is exported.
