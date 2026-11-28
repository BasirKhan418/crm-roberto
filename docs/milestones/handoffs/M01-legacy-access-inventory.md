# M01: Legacy tenant access inventory (input for B5 and B7)

Collected read-only during the M01 session on 2026-11-29, **before** B2/B5. Line numbers are approximate after B2.
B2 has already added `companyId` stamping on the create paths in §A. B5 must convert the read, update and delete paths in §B, §C and §D.

**Scope labels used below**
- **CS**: the company scope from `getCompanyUserObjectIds` / `buildUserScopeQuery` (`lib/company-scope.ts`), giving `{field: {$in: companyUserIds}}`.
- **AS**: `authorizeCompanyRoute(...).scope(field)`.
- **OWN**: `resolveCompanyOwnerUserId` (company owner's user id).
- **MEM**: `resolveCompanyMemberUserIds`.
- **GOA**: `getCompanyOwnerAccess` (`lib/company-owner-access.ts`).
- **PARENT**: the query filters on the parent document's own `userId`.

## A. Create paths (DONE in B2)
- **Session creates:** clients, suppliers, catalogue, notes, quotes and duplicates, interactions, client attachments and activity logs now stamp `companyId` from the session.
- **Invoices** stamp it in three places:
  - `invoices/route.ts` (session);
  - `smart-actions` (from the quote);
  - `lib/recurrence/core.ts` (from the source invoice).
  
  `lib/invoice-number.ts createInvoiceWithUniqueNumber` resolves it from `payload.userId` when it is missing.
- **Payments:**
  - manual: `invoices/[id]/payments`;
  - Stripe: `lib/payments/finalizeStripeInvoiceCheckoutSession.ts`, which takes it from the invoice.
- **QuoteSignature** (`app/api/sign/[token]`) takes it from the quote.
- **Upserts:** ReminderSettings (`reminders/settings` PATCH and `reset`) and the QuoteSequence upsert use `$setOnInsert`. StripeConnect create uses the session.
- **Everything else** goes through the model plugin `db/models/plugins/company-id-from-owner.ts`: it covers ReminderLog (routes and `lib/cron/reminder-pass.ts`), Notification (cron) and CompanyProfile.

## B. Read / update / delete paths to convert in B5

### Repositories
- **`client.ts`**
  - `getClientById`, `updateClientById`, `deleteClientById` (also `Note.deleteMany`), `listClientTimelineNotes` and `listClients` all use `userScopeQuery`.
  - `listClients` also runs `Quote.aggregate` and `Invoice.aggregate`; the invoice one has a `$lookup` on Payment. Both start with a user-scoped `$match`.
- **`supplier.ts`**: every query uses `userScopeQuery`.
- **`catalogue.ts`**: every query uses `userScopeQuery`.
- **`note.ts`**: every query is user-scoped, plus the `Note.findById(created._id)` after create.
- **`interaction.ts`** and **`attachment.ts`** use `user: {$in}`.
- **`activity.ts`**
  - The per-user feed (`list`, `get`, `update`, `markAll`, `delete`) filters on `user: userId`. It is per user by design: keep the user filter and add `companyId`.
  - `listClientActivities` uses `$in` CS.
- **`quote.ts`**
  - `listQuotes`, `getQuoteById`, `updateQuoteById`, `updateQuoteStatusById`, `duplicate`, `deleteQuoteById` and `getClientSnapshot` use `userScopeQuery`. In update, `getClientSnapshot` is given only the single `quote.user`.
  - `getMaxExistingQuoteCounter` is an aggregate over MEM.
  - `ensureTenantScopedQuoteNumberIndex` runs `Quote.find({})` over the whole collection and only drops the legacy `quoteNumber_1` index.
- **`cprofile.ts`** uses `user: userId`, where callers pass OWN/GOA. Keep the owner and add `companyId`.
- **`dashboard.ts`**: queries use `$in` CS; `Quote.aggregate` starts with a scoped `$match`.
- **`financial-dashboard.ts`**
  - `scopedUserObjectIds` holds the company or "own" scope, depending on role.
  - `Invoice.find` and `Invoice.aggregate` filter on `userId $in`.
  - **`Payment.aggregate` matches `invoiceId $in` only.**
  - `Supplier.find` is scoped.
- **`accountant-portal.ts`**
  - Invoice and Supplier queries use the local `$in` company-user helper. CompanyProfile uses `company.ownerUserId`.
  - **The Payment aggregate and the two `Payment.find` calls match `invoiceId` only.**
  - It also has `findById` ×1 (Company).
- **`accountant-exports.ts`**: `Invoice.find` uses the local `$in` helper. It also has `findById` ×1 (Company).
- **`expense.ts`**
  - **`Supplier.findById` in `resolveSupplierName` is unscoped.**
  - **`Supplier.find` in the `listExpenses` search is UNSCOPED** and is a cross-company leak.
  - `ExpenseAttachment.findById` is a new-style tenant model.
- **`expense-ocr.ts`**: `Supplier.find` filters on `user: createdBy` (a single user).
- **`ensureInvoiceIndexes.ts`**: `Invoice.find({})` scans the whole collection, then `bulkWrite` renumbers and `syncIndexes` runs. Safe for the new indexes.

### Routes
- **Routes using `getMe` + `requireModulePermission` + CS** (they must move to `authorizeCompanyRoute` so a suspended company gets 403):
  - clients, clients/[id]
  - suppliers, suppliers/[id]
  - catalogue, catalogue/[id]
  - notes, notes/[id]
  - quotes, quotes/[id], quotes/[id]/duplicate, /status, /send, /pdf, quotes/kpis, quotes/action-counts, quotes/next-number
  - invoices, invoices/[id], invoices/kpis, invoices/next-number, invoices/[id]/payments, /paymentsDone, /pdf, /send
  - dashboard/stats, /activity, /followups, /reminders, /smart-actions, /financial, /smart-alerts
- **Routes using `getMe` + GOA (owner records):** cprofile, cprofile/logo, reminders/settings, reminders/settings/reset, stripe/connect. stripe/connect/status and stripe/connect/callback use OWN with **no permission check**.
- **Routes using `getMe` only:**
  - activity, activity/[id], activity/read-all, notifications, notifications/read-all and notifications/[id]/read (single user). Plan: `authorizeSelfRoute` plus the user filter.
  - sidebar/badges and sidebar/mark-read (CS).
- **Routes already on AS (21):**
  - invoices/[id]/recurrence and /recurrence/generate;
  - invoices/[id]/reminders/* (pause, resume, skip, send, logs, legal-notice/pdf, legal-recovery/*);
  - quotes/[id]/acknowledge and /reject-reply;
  - stripe/checkout (checkoutDone re-exports its POST);
  - clients/[id]/attachments, interactions and notes;
  - suppliers/[id]/notes.
  
  Inside them, follow-up queries are PARENT (`{_id, userId: invoice.userId}`), and Payment / ReminderLog are matched by invoice owner.
- **Other auth:**
  - `authorizeExpenseRoute` (expenses/lookups: Supplier, Client and Invoice through the local `$in` helper);
  - `getAccountantSession` (accountant/*, sidebar/badges with CS);
  - `authorizeCompanyExportRoute` (exports/*).
- **Public token and background paths (no session; resolve the company from the token record):**
  - **sign/[token]:** `Quote.findOne` by token, `QuoteSignature` by token, then **`Quote.findById(signature.quoteId)`**.
  - **sign/[token]/reply:** **`Quote.findByIdAndUpdate`**.
  - **pay/[token]:** `Invoice` by `paymentToken`; Payment aggregate by PARENT.
  - **pay/[token]/confirm:** **`Invoice.findById(metadata.invoiceId)`**.
  - **`lib/payments/finalizeStripe…`:** `Invoice.findById` (that folder is outside the findById scan).
  - **`sendPaymentReceipt…`:** `Payment` by `_id`.
  - **`lib/cron/recurrence-pass.ts` and `reminder-pass.ts`:** global `Invoice.find`, plus a **Payment aggregate by `invoiceId` only**.

## C. findById-family calls in app/api + db/repository (allow-list today: 20 files / 33 calls)
- **Tenant legacy (B5 must remove these):**
  - `pay/[token]/confirm` `Invoice.findById`
  - `sign/[token]` `Quote.findById`
  - `sign/[token]/reply` `Quote.findByIdAndUpdate`
  - `note.ts` `Note.findById`
  - `expense.ts` `Supplier.findById`
- **New-style tenant (B5 should remove where practical):**
  - `ticket.ts` `Ticket.findById`, `TicketMessage.findById` ×2, `Ticket.findByIdAndUpdate`
  - `expense.ts` `ExpenseAttachment.findById`
- **Non-tenant, allowed to stay:**
  - User: cprofile/route, expenses/[id], me/events, me/route, onboarding/guide ×3, sign/reply, sign, admin.ts, company-owner.ts ×2, company.ts, cprofile.ts, super-admin.ts
  - Company: email-ingest, me/events, accountant-exports, accountant-portal, company-owner.ts, company.ts ×2
  - Admin: admin/_shared

## D. Numbering
- **Invoices:** `lib/invoice-number.ts`
  - `getNextInvoiceNumberForYear(scope, year)` takes the max `invoiceNumberSequence` across `userId $in`, with a fallback regex scan of FAC/INV numbers.
  - `createInvoiceWithUniqueNumber` creates the invoice, then checks for an earlier clash and retries.
  - Callers: invoices/route (CS), smart-actions (CS), recurrence/core (MEM).
  - Preview: `invoices/next-number` calls `getNextInvoiceNumberForYear` after `ensureInvoiceIndexes`.
- **Quotes:** `db/repository/quote.ts`
  - `allocateNextQuoteNumber` increments `QuoteSequence {user: OWN, year}` with `$inc lastCounter`, seeded with `$max` from the aggregate over MEM.
  - Preview: `quotes/next-number` calls `getLastQuoteNumber(me.user.id)`, then `nextQuoteNumber()` from `lib/price.ts`.
- **B5 target:** Counter keys `invoice:<year>` and `quote:<year>`, using `nextSequence` and `peekSequence` from `db/repository/counter.ts`. The seed must call `ensureSequenceAtLeast`: Alpha and Beta invoices FAC-2026-001..003 → 3; quotes DEV-2026-001..004 → 4.
