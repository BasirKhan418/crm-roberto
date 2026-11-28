# ROBY HUB: Agreed Scope (client-approved)

Client: APPLUX (ROBY HUB / roby.lu). Developer: Aniket. Approved on 28 Nov 2026.
Proposal PDF: `docs/proposal/ROBY-HUB-Development-Plan.pdf` (source: `roby-hub-proposal.html`).
Source requirements: `~/Downloads/ROBY_HUB_Construction_Requirements_Addendum_v2.pdf` and `docs/CRM-ROBY-Technical-Assessment.pdf`.

## Commercials & timeline
- **$600 fixed**: original one-week plan plus the construction addendum.
- **+$180**: Stripe subscriptions (approved), built right after the main week, in 2–3 days.
- Start **Mon 30 Nov 2026**, Days 1–7 run to Sun 6 Dec, full demo **Mon 7 Dec 2026**.
- Pilot companies, set up right after delivery: APPLUX, ZENITH, Faya Meubles Marques, AC Création.
- Khaled: keeps the separate test/staging version and deploys approved updates.

## Day plan (as promised to the client)
- **Days 1–2:** company ID on every record (clients, quotes, invoices, catalogue, suppliers, notes, payments, reminders, settings), safe migration (backup → verify → reversible), per-company files behind a permission check, automatic cross-company security tests. Custom fields (text, number, date, list, yes/no, amount+unit) shown in forms, lists with filters, PDFs and exports. Per-company quote and invoice numbering (invoices unique and continuous). Custom workflows with steps, who can advance them, and simple automatic actions. Company settings: payment terms, VAT defaults, legal texts, email templates. Storage quotas, backups, import and export (addendum 15).
- **Days 3–4:** Business Center: projects, tasks with a supervision view, calendar (ICS view in Google or Outlook), document versions and decision log, secure expiring share links (email/WhatsApp), basic profitability. Addendum 01 tender→quote, 02 quote→project, 03 planning, 05 checklists and reminders, 10 employee accounts and absences.
- **Days 5–6:** every module switchable per company. Plans (Starter/Pro/Business) covering modules, users and storage. Super Admin: plans, trials, renewals, suspension, licence overview. Industry template tool with 6 templates (construction, retail, graphic design, IT, cleaning, professional services) and profession picked at sign-up (13). Construction as a paid module (14). Addendum 04 materials/stock/purchase orders, 06 photos, 07 amendments and credit notes, 08 flexible invoicing, 09 project communication, 11 completion report and signature, plus the PWA with push.
- **Day 7:** security and stability check, backup/restore test, docs, training.

## Client clarifications (approved message, 28 Nov)
1. **Tender/BOQ import:** the original is always preserved. The quote must keep the original structure, categories, numbering, descriptions, units, quantities and exact item order. The company only reviews lines and fills prices. Both the original tender and the submitted quote stay accessible in the project. Test with public tender docs and the client's screenshots (reference link: thermexcel.com/french/program/log_dev2.htm). French OCR (`fra.traineddata`) already exists.
2. **Progress invoicing:** progress is recorded per work item, by % or completed quantity. ROBY auto-calculates completed work value, previously invoiced amounts and the remaining amount to invoice.
3. **Global construction dashboard (top priority):** active and upcoming projects, teams and employees, progress bars, delay and material alerts, contractual amounts, completed work value, invoiced and paid amounts, completed work remaining to invoice, global stats and financial KPIs. Modern, visual, mobile-friendly.
4. **Email integration (addendum 12):** postponed to a future phase.
5. **Stripe subscriptions (+$180):**
   - Self-service sign-up on roby.lu: pick a package plus extra modules, pay via Stripe, licences auto-activate and auto-renew.
   - Super Admin has full control with no developer needed: plans and packages, individual module prices, modules included per package, monthly and annual prices, free trial periods, and module availability (public, private or company-specific).
   - Keep the architecture ready for promo offers, discount codes and referrals. Do NOT implement them now.
   - Also handle failed payments, cancellations, suspension and VAT (Luxembourg/EU) on subscription invoices.

## Out of scope
Advanced time tracking, advanced profitability, offline mode, email integration build, WhatsApp Business API, two-way calendar sync, migrating data from old software, third-party running costs (hosting, AI/OCR, SMS, Stripe and email fees), and NAS backup setup for a specific customer.

## Existing code to reuse
Quotes with signing (`app/api/sign`, `QuoteSignature`), Stripe Checkout, Connect, deposit and webhook (`app/api/stripe/*`, one-off payments only, no subscriptions yet), expense OCR worker (`workers/expense-draft-ocr-worker.ts`), tickets with attachments and messages, reminder cron (`cron/`, `lib/cron`), recurring invoices (`lib/recurrence`), `RoleMatrix`, `AuditLog`, Super Admin (`app/admin`), accountant portal, S3 eu-west-3 storage. Older models (Client, Quote, Invoice, Supplier, Note, Catalogue) find their company through the user, which is why Days 1–2 add a company ID to every record.
