# Testing Guide: M07 Progress, amendments, flexible invoicing, completion & acceptance

Written for whoever runs the M07 manual QA: Khaled on **staging**, with one iPhone and one Android phone, a desktop
browser, and **three mailboxes you can read** (yours + two others) to play the customer and the extra invoice
recipients. Plan about 75 minutes: checks 2–9 follow the worked example of M07 §5.1 on one project, in order.
Automation already covers every screen, role, permission, money rule and API of M07 (see §6). This guide only covers
what automation cannot prove:
- a real customer signing on a real phone (amendment link, completion on site, completion remote link);
- real invoice emails with their PDFs, to several recipients;
- a real Stripe payment link (deposit) on a standard invoice;
- the signed completion PDF where the office will look for it;
- the §5.1 numbers on a real screen and in the real PDFs;
- comma decimals typed on a phone keyboard, and the cron that proposes (never issues) a planned invoice.

> **Safety:** use staging only. Never production. The staging database must not hold real customer data.

> **⚠ Before production (read this even if you only test staging):**
> - **Quote and invoice emails need the document-delivery worker.** With `PDF_RENDER_MODE=queue` (the default) the
>   PDF is rendered and the email sent by `npm run worker:document-delivery` (PM2 `roby-worker-document-delivery`,
>   or the docker-compose worker service, with the same `VALKEY_URL` / `MONGO_URI` / SMTP / storage settings as the
>   app). **If that worker does not run, the send button still answers but no quote or invoice email is ever
>   delivered.** A host without the worker (e.g. Vercel alone) must set `PDF_RENDER_MODE=inline`.
>   See `docs/deployment/DEPLOYMENT.md` §4 and §5.
> - **The public completion link limits signing attempts per IP** (30 per minute). The IP is the first value of the
>   `x-forwarded-for` header. Vercel sets it; behind nginx use `proxy_set_header X-Forwarded-For $remote_addr;`
>   (not `$proxy_add_x_forwarded_for`, which keeps a value the visitor can fake). Never expose port 3000 directly.

---

## 1. Staging setup (once, before the checks)

1. **Document-delivery worker** (see the warning above). On staging, either run
   `npm run worker:document-delivery` next to the app with `PDF_RENDER_MODE=queue`, or set `PDF_RENDER_MODE=inline`.
   Test the mode production will use.
2. **Invoice schedule cron.** Add `invoice-schedule` to the scheduler's `CRON_SCHEDULER_JOBS`
   (`docs/deployment/DEPLOYMENT.md` §3; it runs daily at 06:00 Luxembourg and inside every `/api/cron/reminders`
   run). For check 10 you call it by hand:
   `curl -H "Authorization: Bearer $CRON_SECRET" https://<staging>/api/cron/invoice-schedule`.
3. **Email:** staging SMTP must deliver real emails (amendments, invoices, completion links, signed PDFs).
4. **Stripe (check 11):** staging uses Stripe **test** keys and the staging company has its Stripe account
   connected (as before M07). Test card: `4242 4242 4242 4242`, any future date, any CVC.
5. **Company:** the test company has the **construction** module on (Super Admin → company → Feature access).
6. **Photos:** the M06 media setup (TESTING-GUIDE-M06 §1 step 1) is needed for the photos of checks 4 and 8.
7. **Proxy:** staging behind Vercel or nginx as described in the warning above.

## 2. Logins

Use staging accounts of one construction company:

| Role | Use for |
|---|---|
| Administrator | settings, Billing tab, credit note |
| Manager (supervisor of the test project) | quote, project, amendments, invoices, schedule, completion report |
| Technician (app installed on the iPhone, TESTING-GUIDE-M05) | progress on the phone, "Report extra work", no money anywhere |
| External accountant | accountant portal (`/accountant-portal/login`): credit note shown negative |
| Super Admin (`/admin/login`) | only if the construction module must be switched on |

Customer = your own mailbox; extra invoice recipients = the two other mailboxes.
For automated test data, the seed logins are `<role>@alpha.test` / `Test1234!` (`<role>` = `administrator`,
`manager`, `standard_user`, `secretary`, `technician`, `read_only`; external accountant
`external_accountant@alpha.test`) and `admin@roby.test` / `Admin1234!` (test servers only, never staging).

## 3. Prepare the test project (10 minutes)

1. Manager → **Clients** → new client with **your email** (this is the customer).
2. **Quotes** → new quote for that client with **one line**: "Waterproofing", unit m², quantity **100**, unit price
   **100.00 €** excl. VAT, VAT **17 %**. Total 10,000.00 € excl. VAT. Mark it **sent**, then **accepted**.
3. On the accepted quote → **Create project**: supervisor = the manager, team = the technician.
4. Download the quote PDF now and keep it (check 4 compares it).

## 4. Checks (tick each line; note the result next to it)

Amounts are excl. VAT (HT) unless marked TTC. Every number must match **to the cent**, on screen AND in the PDF.

1. [ ] **No money for the technician.** Technician on the iPhone → the project → **Progress** tab: work items,
   bars and quantities only, no € anywhere. The **Billing** tab is not shown. Open **Report extra work** (on `/field`
   and on the project): description, photos and suggested lines, **no prices**.
2. [ ] **Advance 30 %.** Manager (desktop) → project → **Billing** → **New invoice** → *Advance (percentage)* →
   `30` → Next → the preview shows **3,000.00** excl. VAT, VAT 510.00, **3,510.00** TTC → step 4 shows the warning
   "An issued invoice can't be changed…" → **Issue only**. The number is the next **FAC-YYYY-NNN** of the company's
   normal invoice series (advance, progress and final invoices all stay in that one series).
3. [ ] **Progress 40 % with a comma, outdoors.** Technician on the phone, outside if you can (sun, gloves): Progress →
   tap the work item → mode **Quantity** → **`40`** → Save. Open it again → mode **%** → type **`40,5`**: the phone's
   decimal keyboard gives a comma and it is accepted; then set it back to **`40`**. Inputs and buttons are easy to
   hit with a thumb. Also try **End of day** once (one row, Save).
   Manager → Billing → New invoice → *Progress invoice* → preview: work billed 4,000.00, advance deduction
   1,200.00, **2,800.00** excl. VAT / 476.00 VAT / **3,276.00** TTC → **Issue only**. Open its **PDF**: the same
   numbers, the progress table (previously invoiced / cumulative / this invoice) and the advance deduction.
4. [ ] **Amendment signed on a real phone.** Technician → **Report extra work**: title "Extra drainage", one photo,
   suggested line "Drainage, unit, 12" → **Send the report**. The manager gets a bell entry → project →
   **Amendments** → open it → **Add a line** → *New item*, "Extra drainage", quantity **12**, unit price **100.00**,
   VAT 17 → wait for "Saved": **Contract impact** shows 10,000.00 → **11,200.00**. **Send to the customer** →
   recipient = your email → **Send**.
   On the **Android phone** (not logged in), open the email link (`/amendment/…`): company, lines, totals; **Open the
   PDF** shows the original contract, this amendment and the new contract total. Draw your signature with a finger,
   tick "I accept this amendment" → **Accept and sign** → "Amendment accepted".
   Desktop: the amendment has its number **AVN-YYYY-NNN**, "Accepted and signed by …", **Download the signed PDF**
   works; Billing → *Contract total* **11,200.00** (incl. amendments +1,200.00); Progress lists "Extra drainage".
   Download the quote PDF again: same content as the one kept in §3 step 4.
5. [ ] **Progress invoice #2 + payments.** Technician: WI-1 → **75** %; Extra drainage → quantity **9**.
   Manager → New invoice → *Progress invoice* → **3,221.43** excl. VAT / 547.64 VAT / **3,769.07** TTC → Issue only.
   On each invoice page → **Record payment**: advance 3,510.00, progress #1 3,276.00, progress #2 **2,000.00**.
   Billing tab: *Invoiced* 9,021.43, *Paid* 8,786.00 TTC, **Outstanding 1,769.07** TTC, **Remaining to invoice
   2,178.57**, *Completed, not invoiced* 0.00.
6. [ ] **Real invoice email to several recipients.** Progress invoice #2 → **Send** → **Several recipients or a
   copy** → Recipients: your email + mailbox 2; Cc: mailbox 3 → send. All **3 mailboxes** receive the email with the
   **PDF attached** (number, progress table, 3,769.07 TTC). A send without opening "Several recipients or a copy"
   still goes to the client's email only, as before.
7. [ ] **Final invoice, immutability, credit note AV-YYYY-001.** Technician: WI-1 → 100 %, Extra drainage → 12.
   Manager → New invoice → *Final balance* → **2,178.57** excl. VAT / 370.36 VAT / **2,548.93** TTC; *Remaining to
   invoice afterwards* 0.00 → **Issue and send** (recipient = your email; it arrives with the PDF).
   Billing: Invoiced 11,200.00, Remaining 0.00, Outstanding 4,318.00 TTC.
   Try to change an issued invoice: progress invoice #1 has no Edit action, and typing `/invoices/<its id>/edit` in
   the address bar lands back on the invoice page, which shows the notice "Issued invoices can't be changed.
   Corrections require a credit note."
   Billing → on progress #1 → **Credit note** → *A partial amount* → `200` → reason "Surface remeasured" →
   **Preview** (200.00 / 234.00 TTC) → **Issue the credit note**. Its number is **AV-YYYY-001** (the company's first
   credit note of the year). It is nested under progress #1 as **−200.00**; *Invoiced* 11,000.00, *Remaining to
   invoice* **200.00**, *Outstanding* 4,084.00 TTC. Its PDF opens.
   External accountant → accountant portal → sales invoices: the credit note has its kind badge and a link to
   progress #1, and counts **negative**; the company dashboard revenue is 200.00 lower.
8. [ ] **Completion signed on site, on the supervisor's phone.** Manager on the iPhone → project → **Completion** →
   **Create the completion report** → select a few photos (Before / During / After) → add a reservation → **Save the
   report** → **Sign on site**. The screen fills the phone; turn it sideways for a larger box. Hand the phone to "the
   customer": name, one more reservation, draw the signature → **Confirm the signature** → "Report signed" with the
   PDF link. Open the PDF on the phone: work, amendment, photos, reservations, signature.
   Desktop: project → **Documents** tab → "Completion report v1 – …" is listed and downloads. Then **Documents**
   in the sidebar (`/documents`) → client filter = the customer → the same document is listed with the client.
   (There is no Documents section on the client page itself: M07-D25.) The signed report cannot be edited;
   **New version** creates version 2 as a draft.
9. [ ] **Completion signed remotely by link.** Version 2 → **Send for remote signature** → recipient = your email →
   **Send the link**. On the Android phone (not logged in) open the email link (`/completion/…`): **Open the report
   (PDF)** works; add a reservation; sign with a finger → **Sign the report** → "Thank you, the report is signed". The
   signed PDF arrives by email. Desktop: version 2 *Signed* ("Signed remotely (secure link)"), version 1 *Replaced*.
   Open the link again → "This report is already signed".
10. [ ] **Schedule proposal via cron: nothing is issued.** On a second project (another accepted quote → project) →
    Billing → **Invoicing schedule** → **Add a step**: Advance, % of contract, `10`, planned date **today** → **Save
    the schedule**. Count the invoices in the Billing tab and on `/invoices`. Run the cron (§1 step 2). The managers
    get the bell / push "Invoice ready to issue" and an email; the step shows **Ready to issue**. **No invoice was
    created** (counts unchanged). Run the cron again: no second notification. **Review & issue** opens the wizard
    prefilled (Advance 10 %); issue it → the step becomes *Issued*.
11. [ ] **Stripe deposit link on a standard invoice (unchanged).** **Invoices** → new standard invoice (not from a
    project) with a 30 % deposit → send it to your email. Open the payment link from the email / PDF (`/pay/…`): it
    offers the **deposit** amount → pay with the test card. Back in ROBY the invoice is *Partly paid* with a deposit
    payment. This is the pre-M07 flow and must behave exactly as before.

## 5. What to report

For every failed line: the check number, the account and role, the device (phone model + browser, or desktop
browser), the time, the expected and the shown amount (to the cent) and a screenshot. For emails: forward the email
(with its PDF) or screenshot the inbox. Send them to the developer. Do not retry on production.

**Known limitations (not bugs, no need to report):**
- **Removal after an advance (M07-D23).** An amendment that removes work after an advance invoice is not blocked. If
  the invoiced amount now exceeds the new contract, the Billing tab shows *Remaining to invoice* below zero
  (over-invoiced). The fix is a **credit note on the advance invoice**.
- **Fractional credited quantities (M07-D24).** A credit note by quantity with decimals (e.g. 2.5 m²) can leave
  *Remaining to invoice* at ±0.01 € after the final invoice.
- **Credit notes are dated today (M07-D26).** A credit note has no date field: it carries the day it is issued, so
  it falls in the current period of the accountant lists and exports even when it corrects an older invoice.

## 6. What automation already proves (no need to test by hand)
- The §5.1 worked example and its credit-note / removal fixtures to the cent, multi-VAT, rounding stress and a
  500-project property test with amendments and credit notes; 100 % branch coverage of the finance engine and the
  amendment / completion state machines — `tests/unit/construction/*`.
- The same money chain through every route, the original quote PDF byte-identical after an amendment, archive
  documents with sha256, progress atomicity and races, one invoice from a double issue, the schedule pass idempotent
  and never issuing — `tests/integration/construction/*`, `tests/integration/regression/m07-*`.
- Every M07 route: 401/403 per role and module, construction off, other company's ids, transitions and immutability
  (409), money absent for technicians, the opt-in include params, token reuse / expiry / cancel, rate limits, mass
  assignment, signature size limits — `tests/api/m07/*`, `tests/security/m07-*`.
- The full money journey (advance → progress → amendment signed by the customer → progress #2 → payments → final →
  credit note → completion signed on site → PDF in Documents and under the client) on desktop Chrome, Android Chrome
  and iPhone Safari; the amendment refusal path; the technician never sees money — `tests/e2e/m07/*`.
- Accessibility (0 serious issues; keyboard-only invoice wizard; signature pads with a typed-name alternative and a
  Clear button) on every M07 screen and public page — `tests/a11y/m07-*`.
- Standard invoice PDF and the deposit payment link unchanged, no reminders for credit notes, accountant exports net
  of credit notes — `tests/integration/regression/m07-t8-*`. Volume budgets — the M07 rows of `tests/perf/budgets.json`.
