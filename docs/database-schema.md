# CRM Roberto Database Schema

Last updated: 2026-12-05 (M10: §13 construction/platform relationships, §14 M10 changes, §15 state machines, §16 complete generated model reference; §1–§12 are the original 2026-05-25 overview)

The database layer uses MongoDB with Mongoose models in `db/models`. Most financial amounts are stored as integer cents where the model name includes `Cents`; quote/invoice line-item totals are stored as numeric values used by existing calculation helpers.

## 1. Entity Relationship Overview

**Accounts and companies.** `Account` is the login (one per email: password, lock-out). `User` is the membership of one
company (role, status, invitation): a person in three companies has one `Account` and three `User` documents with the
same email. Business data only ever refers to `User` and `companyId`, so companies stay isolated. See
`db/repository/accounts.ts` and `lib/session.ts`.

```mermaid
erDiagram
  Company ||--o{ User : has
  User ||--o{ Client : owns
  User ||--o{ Supplier : owns
  User ||--o{ Catalogue : owns
  User ||--o{ Quote : owns
  User ||--o{ Invoice : owns
  User ||--o{ Note : owns
  User ||--o{ Interaction : owns
  User ||--o{ ActivityLog : creates
  Company ||--o{ Expense : contains
  Company ||--o{ Ticket : contains
  Client ||--o{ Quote : quoted
  Client ||--o{ Invoice : billed
  Client ||--o{ Interaction : has
  Client ||--o{ ClientAttachment : has
  Supplier ||--o{ Expense : supplies
  Expense ||--o{ ExpenseAttachment : has
  Invoice ||--o{ Payment : receives
  Invoice ||--o{ ReminderLog : generates
  Ticket ||--o{ TicketMessage : has
  Ticket ||--o{ TicketAttachment : has
  User ||--|| ReminderSettings : configures
  User ||--|| StripeConnect : connects
```

## 2. Identity And Company Models

### User

Purpose: Application user, session subject, role owner, invitation target, and audit actor.

Important fields:

- `name`, `email`, `password`, `locale`
- `isOnboardingComplete`, `onboardingGuideSeenPages`, `isEmailVerified`
- `account_status`: `active`, `suspended`
- `companyId`: reference to `Company`
- `role`: `super_admin`, `administrator`, `manager`, `standard_user`, `secretary`, `technician`, `read_only`, `external_accountant`
- `invitationStatus`: `none`, `pending`, `accepted`, `revoked`, `expired`
- `invitedBy`, `invitationTokenHash`, `invitationExpiresAt`
- `accessRevokedAt`, `forceLogoutAfter`, `lastLoginAt`, `failedLoginCount`, `lockedUntil`

Indexes:

- Unique `email`
- `companyId`
- `role`
- `invitationStatus`
- `accessRevokedAt`
- Compound `{ companyId, role }`

### Company

Purpose: Company/workspace container.

Important fields:

- `name`, `slug`
- `status`: `active`, `suspended`
- `ownerUserId`

Indexes:

- Unique `slug`
- `status`
- `ownerUserId`
- `{ ownerUserId, status }`
- `{ createdAt: -1 }`

### CompanyProfile

Purpose: Legal, contact, billing, bank, and logo profile for documents.

Important fields:

- `user`: unique owner reference
- `companyName`, `ownerName`, `phone`, `businessEmail`
- Address: `streetNumber`, `streetName`, `postalCode`, `city`, `country`, `address`
- Legal: `vatNumber`, `rcsNumber`, `businessAuthorizationNumber`, `matriculeNumber`, `legalIdentifier`
- Banking: `iban`, `bankName`
- Logo: `logoUrl`, `logoKey`

## 3. CRM Models

### Client

Purpose: Customer account/person used in notes, interactions, quotes, and invoices.

Important fields:

- `user`
- `clientType`: `company`, `individual`
- `fullName`, `email`, `phone`, `address`, `addressDetails`
- Company/legal fields: `companyName`, `vatNumber`, `rcsNumber`, `businessAuthorizationNumber`, `matriculeNumber`
- Contact fields: `title`, `firstName`, `lastName`, `responsibleEmail`, `billingEmail`, `companyPhone`, `privatePhone`, `mobilePhone`
- Billing/bank fields: `billingAddress`, `bankName`, `iban`
- `additionalDescription`

Indexes:

- Text index on name/email/phone/company/contact fields
- `{ user, createdAt: -1 }`

### Supplier

Purpose: Vendor/supplier records used by expenses and supplier notes.

Important fields:

- `user`, `fullName`, `contactName`
- `category`: `materials`, `logistics`, `services`, `technology`, `other`
- `email`, `phone`, address fields, `companyName`, `vatNumber`, `iban`, `notes`
- `tags`: `important`, `pending`, `partner`

Indexes:

- Text index on identity/contact/address fields
- `{ user, createdAt: -1 }`
- `{ user, category, createdAt: -1 }`
- `{ user, tags, createdAt: -1 }`

### Note

Purpose: Follow-up notes linked to clients or suppliers.

Important fields:

- `user`, `title`, `description`
- `linkedType`: `client`, `supplier`
- `linkedId`
- `followUpDate`

Indexes:

- `{ user, createdAt: -1 }`
- `{ followUpDate: 1 }`
- Text index on `title`, `description`

### Interaction

Purpose: Client timeline events.

Important fields:

- `user`, `clientId`
- `type`: `call`, `meeting`, `email`, `discussion`
- `title`, `notes`, `date`, `followUpDate`

Index: `{ user, clientId, date: -1 }`

## 4. Catalogue Model

### Catalogue

Purpose: Product/service library used as source line items for quotes and invoices.

Important fields:

- `user`, `name`, `description`
- `type`: `product`, `service`
- `priceExcludingTax`, `priceIncludingTax`, `vatRate`
- `currency`: currently `EUR`
- Attachment metadata: `attachmentUrl`, `attachmentKey`, `attachmentMimeType`, `attachmentName`

Indexes:

- `{ user, createdAt: -1 }`
- `{ user, type }`
- Text index on `name`, `description`

## 5. Quote Model

### Quote

Purpose: Commercial offer with immutable client snapshot, line items, totals, public signature token, and conversion status.

Statuses:

- `draft`
- `sent`
- `accepted`
- `refused`
- `rejected`

Signed statuses:

- `not_signed`
- `signed`

Important fields:

- `user`, `quoteNumber`, `quoteNumberYear`, `quoteNumberSequence`
- `date`, `status`, `signedStatus`, `statusHistory`
- `clientId`, `clientSnapshot`
- `lineItems`: product/catalog or custom line data, quantity, base price, discount, VAT, totals
- Totals: `totalExcludingTax`, `totalExcludingTaxBeforeDiscount`, `totalDiscountExcludingTax`, `totalVat`, `totalIncludingTax`
- `rejectionComment`, `notes`, `paymentTerms`, `validityDays`, `subject`
- Signature: `signatureToken`, `signatureTokenExpiry`, `signedAt`
- Conversion: `convertedToInvoice`, `invoiceId`
- Client conversation: `rejectedSignToken`, `adminReplyMessage`, `conversationMessages`
- Document URLs: `quotepdfUrl`, `invoicepdfUrl`
- `ownerHasUnread`

Numbering:

- Canonical format: `DEV-YYYY-###`
- Parsed and normalized in pre-validation hook.

Indexes:

- `{ user, createdAt: -1 }`
- Unique `{ user, quoteNumber }`
- Unique sequence `{ user, quoteNumberYear, quoteNumberSequence }`
- `{ user, status }`
- `{ user, date: -1 }`
- Text index on `quoteNumber` and `clientSnapshot.fullName`

## 6. Invoice And Payment Models

### Invoice

Purpose: Issued billing document with immutable client snapshot, payment token, reminder state, recurrence configuration, and status.

Statuses:

- `unpaid`
- `partial_paid`
- `paid`
- `overdue`

Important fields:

- `invoiceNumber`, `invoiceNumberYear`, `invoiceNumberSequence`
- `quoteId`, `quoteNumber`
- `date`, `dueDate`, `sentAt`, `subject`, `status`
- `clientId`, `clientSnapshot`
- `lineItems`: product/catalog/custom/free-text/item lines, quantity, pricing, discount, VAT, totals
- Totals: `totalExcludingTax`, `totalVat`, `totalIncludingTax`
- Deposit: `depositPercentage`, `depositAmount`
- `notes`, `userId`
- Stripe/payment: `stripePaymentLinkId`, `stripeDepositLinkId`, `paymentToken`, `paymentTokenExpiry`
- Legal recovery: `legalRecoveryCourtLocation`
- `reminderState`: level, last sent, next scheduled, pause, late fee, formal notice, legal recovery metadata
- `recurrence`: frequency, custom interval, next occurrence, last generated invoice, end/stop fields, auto-generate/send, template
- `ownerHasUnread`

Numbering:

- Canonical format: `FAC-YYYY-###`
- Parsed and normalized in pre-validation hook.

Indexes:

- Unique `{ userId, invoiceNumber }`
- Unique sequence `{ userId, invoiceNumberYear, invoiceNumberSequence }`
- `{ userId, createdAt: -1 }`
- `{ userId, status }`
- `{ userId, quoteId }`
- Sparse `reminderState.nextScheduledAt`
- Sparse `recurrence.nextOccurrenceAt`
- Unique partial `paymentToken`

### Payment

Purpose: Payment ledger entries for invoice status and receipts.

Types:

- `deposit`
- `full`
- `remaining_balance`

Statuses:

- `pending`
- `succeeded`
- `failed`

Sources:

- `stripe`
- `manual`

Important fields:

- `userId`, `invoiceId`, `stripePaymentId`
- `amount`, `currency`, `type`, `status`, `method`, `source`
- `paidAt`, `receiptSentAt`, `receiptDispatchingAt`

Indexes:

- `{ invoiceId }`
- Unique `stripePaymentId`
- `{ userId, createdAt: -1 }`

## 7. Expense Models

### Expense

Purpose: Company-scoped operating expense with supplier/category links, draft lifecycle, payment state, attachments, duplicate tracking, and audit support.

Important fields:

- `companyId`
- `status`: defined by `EXPENSE_STATUS`, default `draft`
- `paymentStatus`: defined by `EXPENSE_PAYMENT_STATUS`, default `unpaid`
- Amounts: `amountExclVatCents`, `vatRate`, `vatAmountCents`, `amountInclVatCents`
- Dates: `expenseDate`, `paidAt`, `dueDate`, `archivedAt`, `deletedAt`
- Links: `supplierId`, `categoryId`, `clientId`, `invoiceId`
- Payment: `paymentMethod`, `paidBy`, `amountPaidCents`
- `supplierRef`, `expenseType`, `notes`, `projectId`
- User audit: `createdBy`, `updatedBy`
- OCR state: `ocrStatus`, `ocrError`, `ocrQueuedAt`, `ocrStartedAt`, `ocrCompletedAt`, `ocrFailedAt`
- OCR payload: `ocrText`, `ocrConfidence`, `ocrExtraction`
- Duplicate tracking: `isDuplicate`, `duplicatedFromExpenseId`, `duplicatedAt`

Indexes:

- `{ companyId, expenseDate: -1 }`
- `{ companyId, status, createdAt: -1 }`
- `{ companyId, supplierId, expenseDate: -1 }`
- `{ companyId, categoryId, expenseDate: -1 }`
- `{ companyId, paymentStatus, expenseDate: -1 }`
- `ocrStatus`

Draft OCR behavior:

- Upload-created drafts start with `ocrStatus: pending`, then move through `queued`, `processing`, `completed`, or `failed`.
- The worker only patches expenses that are still in `draft` status.
- OCR patching is conservative: it fills empty or default draft fields and avoids overwriting values already entered manually.

### ExpenseCategory

Purpose: Company-scoped category lookup for expenses. See model for exact visual metadata fields.

### ExpenseAttachment

Purpose: S3-backed expense document metadata.

Important fields:

- `companyId`, `expenseId`, `uploadedBy`
- `originalName`, `displayName`, `mimeType`, `extension`, `sizeBytes`
- `storageKey`, `url`, `checksum`

Index: `{ companyId, expenseId, createdAt: -1 }`

### ExpensePaymentLine

Purpose: Additional expense payment line support where enabled by UI/workflow.

## 8. Ticket Models

### Ticket

Purpose: Company-scoped operational tickets with assignments, linked records, status, and unread tracking.

Important fields:

- `companyId`, `title`
- `type`: from `TICKET_TYPES`
- `status`: from `TICKET_STATUSES`
- `createdBy`, `assignedTo`
- `linkedType`: from `TICKET_LINKED_TYPES`
- `linkedId`
- `unreadBy`
- `resolvedAt`, `archivedAt`

Indexes:

- `{ companyId, status, updatedAt: -1 }`
- `{ companyId, assignedTo, status, updatedAt: -1 }`
- `{ companyId, linkedType, linkedId, updatedAt: -1 }`

### TicketMessage

Purpose: Ticket conversation messages.

Important fields:

- `companyId`, `ticketId`, `authorId`
- `body`
- `attachmentIds`

Indexes:

- `{ companyId, ticketId, createdAt: 1 }`
- `{ ticketId, createdAt: 1 }`

### TicketAttachment

Purpose: S3-backed ticket attachment metadata.

Important fields:

- `companyId`, `ticketId`, `messageId`, `uploadedBy`
- `originalName`, `displayName`, `mimeType`, `extension`, `sizeBytes`
- `storageKey`, `url`, `checksum`

Indexes:

- `{ companyId, ticketId, createdAt: -1 }`
- `{ companyId, messageId, createdAt: -1 }`

## 9. Reminder Models

### ReminderSettings

Purpose: Per-user reminder configuration, email templates, late fees, legal notice, recovery, and channel settings.

Important fields:

- `userId`
- `offsets`: `soft`, `medium`, `firm`, `formalNotice`
- `templates.en` and `templates.fr`: `soft`, `medium`, `firm`, `formalNotice`
- `messageLocale`: `auto`, `en`, `fr`
- `lateFee`: global and per-stage fixed/percentage values
- `legalNotice`: delay days, interest clause, footer
- `legalRecovery`: claim threshold, court location, courts, representative data
- `channels.email.enabled`, `channels.whatsapp.enabled`

### ReminderLog

Purpose: Reminder audit history.

Important fields:

- `userId`, `invoiceId`
- `level`: 1 to 4
- `channel`: `email`, `whatsapp`
- `status`: `sent`, `failed`, `skipped`, `paused`, `resumed`
- `skippedReason`, `subject`, `bodyPreview`, `recipientEmail`
- `lateFeeAmount`, `error`, `sentAt`, `pdfAttached`

Index: `{ userId, invoiceId, sentAt: -1 }`

## 10. Activity, Audit, Notification Models

### ActivityLog

Purpose: User-facing activity feed and unread state.

Important fields:

- `user`
- `action`: client/supplier/note/product/quote/invoice/reminder/recurrence/ticket event enum
- `entityType`: `client`, `supplier`, `note`, `product`, `quote`, `invoice`, `reminder`, `recurrence`, `ticket`
- `entityName`, `entityId`, `metadata`
- `isRead`, `readAt`

Indexes:

- `{ user, createdAt: -1 }`
- `{ user, isRead, createdAt: -1 }`

### AuditLog

Purpose: Compliance-oriented audit trail for sensitive business operations.

Important fields:

- `entityType`: `expense`, `invoice`, `supplier`, `user`, `ticket`
- `entityId`, `companyId`
- `action`: `created`, `updated`, `deleted`, `archived`, `duplicated`, `status_changed`, `marked_paid`, `payment_added`
- `fieldName`, `oldValue`, `newValue`
- `performedBy`, `performedAt`, `ipAddress`, `source`: `ui`, `api`, `system`

Indexes:

- `{ companyId, entityType, entityId, performedAt: -1 }`
- `{ companyId, action, performedAt: -1 }`

### Notification

Purpose: User notification records for reminders, tickets, and dashboard events. Review model fields before extending notification UI.

## 11. Integration Models

### StripeConnect

Purpose: Store connected Stripe account status for a user.

Important fields:

- `userId`, `stripeAccountId`
- `chargesEnabled`, `payoutsEnabled`, `onboardingComplete`
- `connectedAt`

Indexes:

- Unique `{ userId }`
- Unique `{ stripeAccountId }`

### QuoteSequence And Invoice Sequences

Purpose: Maintain or assist canonical sequential numbering. Since M10 the per-user unique indexes are gone: numbers are unique per company (`unique_company_invoice_number_v2`, `unique_company_quote_number_v2`, see §14). Per-company counters live in `Counter` (`companyId` + `key`, e.g. `amendment:<year>`, `creditNote:<year>`).

## 12. Schema Extension Rules

- Prefer adding indexed `companyId` to new company-scoped collections.
- Preserve client snapshots on commercial documents; do not depend on live client fields for issued documents.
- Store money as cents for new financial fields unless the existing model already uses line-item numeric totals.
- Add indexes for dashboard filters, status filters, date ranges, and token lookups.
- For public-token flows, make token indexes unique partial indexes and include token expiry checks in route handlers.
- Update this document whenever enum values, required fields, relationships, or indexes change.

## 13. Construction And Platform Relationships (M03–M10)

Every model below carries `companyId` (required, indexed) and is always queried with `{ companyId }` first, inside the
repository (`db/repository/*`). Money of M07+ is integer cents.

```mermaid
erDiagram
  Client ||--o{ TenderDocument : "tender for"
  TenderDocument ||--o| Quote : "validated into"
  Quote ||--o| Project : "creates (sourceQuoteId)"
  Client ||--o{ Project : "customer of"
  Project ||--o{ WorkItem : "work breakdown"
  WorkItem ||--o{ ProgressEntry : "progress (append-only)"
  Project ||--o{ Amendment : "extra work"
  Amendment ||--o{ WorkItem : "adds (sourceAmendmentId)"
  Project ||--o| InvoiceSchedule : "billing plan"
  Project ||--o{ Invoice : "advance / progress / final / credit note"
  Project ||--o{ CompletionReport : "acceptance (versions)"
  Project ||--o{ ProjectAssignment : "planning"
  Project ||--o{ ProjectChecklist : "preparation"
  Project ||--o{ Task : "tasks"
  Project ||--o{ TimeEntry : "time"
  Project ||--o{ MaterialRequirement : "needs"
  Material ||--o{ MaterialRequirement : "for"
  Material ||--o{ StockMovement : "stock"
  Supplier ||--o{ PurchaseOrder : "orders"
  PurchaseOrder ||--o{ StockMovement : "receipts"
  Project ||--o{ ProjectMedia : "photos"
  Project ||--o{ ProjectThread : "communication"
  ProjectThread ||--o{ ProjectMessage : "messages"
  Project ||--o{ ExternalParticipant : "external chat (token)"
  Project ||--o{ Document : "documents (archived PDFs)"
  Company ||--o| CompanySubscription : "licence (M09)"
  Company ||--o{ CompanyExport : "data exports (M10)"
  Company ||--o{ CompanyUsage : "usage"
```

Platform catalogue models (not tenant data, no `companyId` filter): `Plan`, `ModuleDefinition`, `IndustryTemplate`
(M09; seeded by `npm run seed:catalogue` and `npm run seed:templates`). `CompanySubscription.planKey` points to
`Plan.key`.

## 14. M10 Changes (release hardening)

- **`companyId` is required** (`required: true`, still indexed) on the 17 legacy models of the M01 list
  (`LEGACY_COLLECTIONS` in `scripts/migrations/20261130-backfill-company-id.ts`): Client, Supplier, Catalogue, Note,
  Quote, QuoteSequence, QuoteSignature, Invoice, Payment, ReminderLog, ReminderSettings, CompanyProfile, StripeConnect,
  Interaction, ClientAttachment, ActivityLog, Notification. A create path that forgets it now fails validation.
- **Per-company unique numbers.** `scripts/migrations/20261206-finalize-company-scope.ts`
  (`npm run migrate:finalize-company-scope`, M10-D2) drops the per-user uniques `unique_user_invoice_number`,
  `unique_user_invoice_number_sequence`, `unique_user_quote_number`, `unique_user_quote_number_sequence`, creates the
  non-partial uniques `unique_company_invoice_number_v2` `{ companyId: 1, invoiceNumber: 1 }` and
  `unique_company_quote_number_v2` `{ companyId: 1, quoteNumber: 1 }`, then drops the partial
  `unique_company_invoice_number` / `unique_company_quote_number`. The Invoice and Quote schemas declare only the `_v2`
  indexes. `--rollback <report>` recreates exactly the dropped indexes from the apply report and drops the `_v2` ones.
- `LEGACY_SCOPE_FALLBACK` defaults to `"false"`: the M01 owner-field fallback in `companyScopeFilter` (`lib/tenant.ts`)
  only runs when the variable is exactly `"true"` (rollback lever only).
- **New model `CompanyExport`** (Super Admin per-company export, M10/B4): see §15.10 and the generated reference.

## 15. State Machines

Transitions are enforced server side with atomic conditional updates (`{ _id, companyId, status: <from> }`); anything
else answers 409. The files named in each heading are the single source of truth.

### 15.1 Project (`lib/projects/status.ts`)

| From | To |
|---|---|
| `draft` | `planned`, `cancelled` |
| `planned` | `in_progress`, `on_hold`, `cancelled` |
| `in_progress` | `on_hold`, `completed`, `cancelled` |
| `on_hold` | `in_progress`, `cancelled` |
| `completed` | `in_progress` (administrator / super_admin only, `project.reopenAdminOnly`) |
| `cancelled` | — (terminal) |

A project created from a quote starts as `planned` unless the request chooses `draft` or `in_progress`
(`QUOTE_PROJECT_START_STATUSES`, `validators/work-item.schema.ts`).

### 15.2 Task (`lib/tasks/constants.ts`, `db/repository/task.ts`)

Statuses `todo`, `in_progress`, `blocked`, `done`, `cancelled`; open = `todo | in_progress | blocked`. Any status may
move to any other status (same status → 409 `tasks.sameStatus`); the update is optimistic (only if the status did not
change in between). `completedAt` is set when the task becomes `done` and cleared when it leaves `done`
(`completedAtAfter`). Tasks can also carry an M02 `workflowStep` driven by the company's workflow definition
(`lib/workflows/engine.ts` `canTransition`).

### 15.3 TenderDocument (`lib/tenders/constants.ts`, `db/repository/tender.ts`, `lib/tenders/process.ts`)

```
upload ──▶ queued ──(worker claims)──▶ extracting ──▶ review ──validate──▶ validated (quote created, quoteId set)
             │                              │
             │ enqueue failed               └──▶ failed ──retry──▶ queued
             └──▶ failed
```

- `uploaded` is the schema default; the upload creates the tender directly as `queued`. The extraction claim accepts
  `uploaded | queued | extracting` (a crashed job is claimed again).
- `validate` moves `review → validated` with an optimistic `updatedAt` check; if the quote creation then fails, the
  tender is released back to `review` (`validated` with `quoteId: null` → `review`).
- `archived` exists in the enum but no code path sets it in this release; deleting a tender sets `deletedAt`.

### 15.4 WorkItem (`db/repository/progress.ts`, `db/repository/amendment-public.ts`)

Statuses `not_started`, `in_progress`, `done`, `removed` (M07-D2: "active" = status ≠ `removed`).

- Progress recalculates the status: cumulative 0 → `not_started`, > 0 → `in_progress`, 100 % → `done`; a correction
  moves it back. `removed` items refuse progress (409 `progress.workItemRemoved`).
- An accepted amendment that removes the full quantity sets `removed`; added lines create items with
  `source: "amendment"` and `sourceAmendmentId`.
- `PATCH /api/work-items/[id]` may also set any of the four statuses directly (`validators/work-item.schema.ts`).

### 15.5 PurchaseOrder (`lib/materials/po-state.ts`)

| Action | From → To |
|---|---|
| edit / delete | `draft` (stays `draft`) |
| submit | `draft` → `pending_approval` |
| approve | `pending_approval` → `approved` (the approver may not be the submitter, unless administrator) |
| reject | `pending_approval` → `draft` |
| send / resend | `approved` → `sent`; `sent` → `sent` |
| receive | `sent` or `partially_received` → `partially_received`, or `received` when every line is delivered |
| close_short | `sent` or `partially_received` → `received` (missing quantities go back to the shortages) |
| cancel | `draft`, `pending_approval`, `approved` → `cancelled`; `sent` → `cancelled` only without any receipt |

### 15.6 Amendment (`lib/construction/amendment-state.ts`)

| Action | From → To |
|---|---|
| price | `reported` → `draft` (a manager prices a field report) |
| edit / delete | `reported`, `draft` (stay) |
| send | `draft` → `sent` (number allocated at the first send and kept; token + PDF + email) |
| accept / refuse | `sent` → `accepted` / `refused` (public token only) |
| expire | `sent` → `expired` (daily pass, `validUntil` passed) |
| cancel | `reported`, `draft`, `sent` → `cancelled` (cancelling `sent` invalidates the token) |
| reopen | `expired` → `draft` (keeps its number; a new send creates a new token) |

`accepted`, `refused`, `cancelled` are terminal. Acceptance applies the lines to the work items (§15.4).

### 15.7 Invoice kinds and statuses (`db/models/Invoice.ts`, `db/repository/project-billing.ts`)

| `invoiceKind` | Created by | Numbering |
|---|---|---|
| `standard` (default; missing = standard) | the classic invoice screens / quote → invoice | invoice series (per-company Counter, `FAC-YYYY-NNN` or the company pattern) |
| `advance` | project billing `issue` (advance) | invoice series |
| `progress` | project billing `issue` from recorded progress | invoice series |
| `final` | project billing `issue` (final / "full") | invoice series |
| `credit_note` | `POST /api/invoices/[id]/credit-note` | own series (`CompanySettings.numbering.creditNote`, default `AV-{YYYY}-{SEQ:3}`, Counter `creditNote:<year>`), no `invoiceNumberYear/Sequence` (M07-D6) |

- Credit notes are POSITIVE documents with status `paid` and never a payment token; every aggregate counts them
  negative. A credit note by quantities reduces `WorkItem.invoicedQuantity`; by amount it does not (M07-D10).
- Issued invoices are never edited; `issue` recomputes every amount server side in one transaction.
- Payment status: `unpaid` → `partial_paid` → `paid` as payments are recorded; `overdue` marks an open invoice past
  due. The reminder pass treats `unpaid | partial_paid | overdue` as open.
- `InvoiceSchedule.entries[]`: type `advance | progress | final | fixed`, status `planned` → `proposed` (daily
  invoice-schedule pass when `plannedDate` ≤ today) → `issued` (invoice created) or `skipped`; a changed `proposed`
  entry goes back to `planned`.

### 15.8 CompletionReport (`lib/construction/completion-state.ts`)

| Action | From → To |
|---|---|
| edit | `draft` (stays) — only a draft is editable |
| send_remote | `draft` → `sent`; `sent` → `sent` (resend: new token, the old one stops working) |
| sign_onsite | `draft` or `sent` → `signed` |
| sign_remote | `sent` → `signed` (public token) |
| refuse_remote | `sent` → `refused` (public token) |
| new_version | previous `sent` or `refused` → `superseded`, and a version + 1 `draft` is created; a previous `signed` stays `signed` (the correction references it) |
| resolve_reservation | `signed` (stays; the signed PDF never changes) |

`signed` is terminal and immutable (content actions answer `immutable`). The signed PDF is written once (sha256
stored) and archived in the project and customer documents (`archivedDocumentIds`).

### 15.9 CompanySubscription (`lib/modules/subscription-state.ts`, `lib/cron/licence-pass.ts`)

Manual transitions (Super Admin): `trialing` → `active | past_due | cancelled`; `active` → `past_due | cancelled |
suspended`; `past_due` → `active | grace | suspended`; `grace` → `active | suspended | cancelled`; `suspended` →
`active`; `cancelled` → `active`. The same status is a no-op.

Daily licence pass (`/api/cron/licences` and every `/api/cron/reminders` run): `trialing` past `trialEndsAt` →
`past_due`; `past_due` one day after the period end → `grace`; `grace` (or `past_due`) after period end + grace days →
`suspended` (Company.status synced to `suspended`; a move back to `active` syncs it back); `cancelled` past `cancelAt`
→ recorded once (only the core modules stay); manual `active` licences get one renewal reminder 7 days before
`renewalDate`. One subscription per company (`companyId` unique); `history` is append-only. A company without a
subscription resolves to its legacy feature flags.

### 15.10 CompanyExport (`db/repository/company-exports.ts`, `lib/exports/company-export.ts`)

```
request ──▶ queued ──(worker or in-process)──▶ running ──▶ ready ──(expiresAt passed)──▶ expired (ZIP deleted, storageKey null)
               │                                  │
               └───────(build error, or queued/running for more than 2 h)───────▶ failed
```

- One `queued`/`running` export per company (409 `adminCompanyExport.errors.alreadyRunning`); each request first marks
  exports stuck for more than 2 h (`STALE_AFTER_MS`) as `failed` (M10-D12).
- A `ready` export expires 7 days after it finished (`EXPORT_RETENTION_DAYS`); readers see a past-due `ready` export
  as `expired`, and the list call persists it and deletes the ZIP.

## 16. Model Reference (generated)

Every Mongoose model of `db/models` with its fields and the indexes its schema declares. Regenerate with:

```bash
npx tsx scripts/docs/generate-model-list.ts > /tmp/models.md
```

and replace everything between the markers below. The script only imports the model files (no database connection,
no env). "Required: cond." = required by a function (depends on other fields).

<!-- BEGIN GENERATED MODEL LIST -->

76 models (generated by `npx tsx scripts/docs/generate-model-list.ts`).

#### AbsenceRequest

Collection `absencerequests`.

| Field | Type | Required | Notes |
|---|---|---|---|
| `companyId` | ObjectId | yes | ref Company |
| `userId` | ObjectId | yes | ref User |
| `type` | String | yes | enum: holiday, sickness, training, unpaid, other |
| `startDate` | Date | yes |  |
| `endDate` | Date | yes |  |
| `halfDayStart` | Boolean |  | default false |
| `halfDayEnd` | Boolean |  | default false |
| `reason` | String |  |  |
| `attachment` | Embedded |  | default null |
| `attachment[].storageKey` | String | yes |  |
| `attachment[].fileName` | String | yes |  |
| `attachment[].mimeType` | String | yes |  |
| `attachment[].sizeBytes` | Number |  | default null |
| `status` | String |  | enum: pending, approved, rejected, cancelled; default pending |
| `reviewedBy` | ObjectId |  | ref User; default null |
| `reviewedAt` | Date |  | default null |
| `reviewNote` | String |  |  |
| `createdBy` | ObjectId | yes | ref User |
| `_id` | ObjectId |  |  |
| `createdAt` | Date |  |  |
| `updatedAt` | Date |  |  |

Indexes declared by the schema (field-level `index: true` / `unique` included; `_id` not listed):
- `{"companyId":1}`
- `{"status":1}`
- `{"companyId":1,"userId":1,"startDate":1}`
- `{"companyId":1,"status":1,"startDate":1}`

#### Account

Collection `accounts`.

| Field | Type | Required | Notes |
|---|---|---|---|
| `email` | String | yes | unique |
| `name` | String |  |  |
| `locale` | String |  | enum: en, fr; default fr |
| `password` | String |  | default null |
| `isEmailVerified` | Boolean |  | default false |
| `failedLoginCount` | Number |  | default 0 |
| `lockedUntil` | Date |  | default null |
| `forceLogoutAfter` | Date |  | default null |
| `lastUserId` | ObjectId |  | ref User; default null |
| `_id` | ObjectId |  |  |
| `createdAt` | Date |  |  |
| `updatedAt` | Date |  |  |

Indexes declared by the schema (field-level `index: true` / `unique` included; `_id` not listed):
- `{"email":1}` {"unique":true}

#### ActivityLog

Collection `activitylogs`.

| Field | Type | Required | Notes |
|---|---|---|---|
| `companyId` | ObjectId | yes | ref Company; default null |
| `user` | ObjectId | yes | ref User |
| `action` | String | yes | enum: client_created, client_updated, client_deleted, supplier_created, supplier_updated, supplier_deleted, note_created, note_updated, note_deleted, product_created, product_updated, product_deleted, quote_created, quote_updated, quote_deleted, quote_sent, quote_client_replied, quote_status_changed, quote_duplicated, invoice_created, invoice_payment_received, invoice_payment_updated, invoice_payment_deleted, invoice_reminder_sent, invoice_reminder_failed, invoice_reminder_skipped, invoice_reminder_paused, invoice_reminder_resumed, invoice_formal_notice_sent, invoice_legal_recovery_initiated, invoice_legal_recovery_sent_to_court, invoice_recurrence_created, invoice_recurrence_stopped, invoice_recurrence_generated, invoice_recurrence_due, ticket_created, ticket_replied, ticket_resolved, workflow_automation, project_assigned, task_assigned, task_delegated, task_comment, task_due_soon, task_overdue, calendar_reminder, assignment_created, assignment_reminder, absence_requested, absence_reviewed, checklist_reminder, checklist_completed, absence_conflict, materials_available, delivery_risk, po_pending_approval, po_received, project_message, media_added, progress_recorded, amendment_reported, amendment_accepted, amendment_refused, invoice_proposal_ready, completion_signed, completion_refused, licence_changed, licence_renewal_reminder |
| `entityType` | String | yes | enum: client, supplier, note, product, quote, invoice, reminder, recurrence, ticket, project, task, calendar, assignment, absence, checklist, material, purchaseOrder, media, thread, progress, amendment, invoiceSchedule, completionReport, subscription |
| `entityName` | String | yes |  |
| `entityId` | ObjectId |  | default null |
| `metadata` | Mixed |  | default null |
| `isRead` | Boolean |  | default false |
| `readAt` | Date |  | default null |
| `_id` | ObjectId |  |  |
| `createdAt` | Date |  |  |
| `updatedAt` | Date |  |  |

Indexes declared by the schema (field-level `index: true` / `unique` included; `_id` not listed):
- `{"companyId":1}`
- `{"user":1}`
- `{"isRead":1}`
- `{"user":1,"createdAt":-1}`
- `{"user":1,"isRead":1,"createdAt":-1}`
- `{"companyId":1,"createdAt":-1}`

#### Admin

Collection `admins`.

| Field | Type | Required | Notes |
|---|---|---|---|
| `name` | String | yes |  |
| `email` | String | yes | unique |
| `password` | String | yes |  |
| `_id` | ObjectId |  |  |
| `createdAt` | Date |  |  |
| `updatedAt` | Date |  |  |

Indexes declared by the schema (field-level `index: true` / `unique` included; `_id` not listed):
- `{"email":1}` {"unique":true}

#### Amendment

Collection `amendments`.

| Field | Type | Required | Notes |
|---|---|---|---|
| `companyId` | ObjectId | yes | ref Company |
| `parentType` | String |  | enum: project; default project |
| `projectId` | ObjectId | yes | ref Project |
| `number` | String |  | default null |
| `numberSequence` | Number |  | default null |
| `title` | String | yes |  |
| `description` | String |  | default null |
| `origin` | String |  | enum: field_report, customer_request, manager; default manager |
| `reportedBy` | ObjectId |  | ref User; default null |
| `reportMediaIds` | Array |  | default [] |
| `suggestedLines` | Array<subdoc> |  | default [] |
| `suggestedLines[].description` | String | yes |  |
| `suggestedLines[].unit` | String |  | default null |
| `suggestedLines[].quantity` | Number |  | default null |
| `status` | String |  | enum: reported, draft, sent, accepted, refused, cancelled, expired; default draft |
| `lines` | Array<subdoc> |  | default [] |
| `lines[].action` | String | yes | enum: add, remove, modify_quantity |
| `lines[].workItemId` | ObjectId |  | ref WorkItem; default null |
| `lines[].number` | String |  | default null |
| `lines[].description` | String | yes |  |
| `lines[].unit` | String |  | default null |
| `lines[].quantityDelta` | Number | yes |  |
| `lines[].unitPriceExclTax` | Number | yes |  |
| `lines[].vatRate` | Number | yes |  |
| `lines[].totalExclTax` | Number |  | default 0 |
| `lines[].vatAmount` | Number |  | default 0 |
| `lines[].totalInclTax` | Number |  | default 0 |
| `lines[]._id` | ObjectId |  |  |
| `totals` | Embedded |  | default (computed) |
| `totals[].netExclTax` | Number |  | default 0 |
| `totals[].vat` | Number |  | default 0 |
| `totals[].netInclTax` | Number |  | default 0 |
| `contractTotalsBefore` | Embedded |  | default (computed) |
| `contractTotalsBefore[].exclTax` | Number |  | default null |
| `contractTotalsBefore[].inclTax` | Number |  | default null |
| `contractTotalsAfter` | Embedded |  | default (computed) |
| `contractTotalsAfter[].exclTax` | Number |  | default null |
| `contractTotalsAfter[].inclTax` | Number |  | default null |
| `validUntil` | Date |  | default null |
| `sentAt` | Date |  | default null |
| `sentTo` | Array |  | default [] |
| `signing` | Embedded |  | default (computed) |
| `signing[].tokenHash` | String |  | default null |
| `signing[].tokenExpiresAt` | Date |  | default null |
| `signing[].usedAt` | Date |  | default null |
| `signing[].decision` | String |  | enum: accepted, refused, null; default null |
| `signing[].signerName` | String |  | default null |
| `signing[].signatureStorageKey` | String |  | default null |
| `signing[].signedAt` | Date |  | default null |
| `signing[].ip` | String |  | default null |
| `signing[].userAgent` | String |  | default null |
| `signing[].refusalReason` | String |  | default null |
| `pdfStorageKey` | String |  | default null |
| `pdfSha256` | String |  | default null |
| `signedPdfStorageKey` | String |  | default null |
| `signedPdfSha256` | String |  | default null |
| `appliedAt` | Date |  | default null |
| `archivedDocumentId` | ObjectId |  | ref Document; default null |
| `cancelledAt` | Date |  | default null |
| `createdBy` | ObjectId | yes | ref User |
| `updatedBy` | ObjectId |  | ref User; default null |
| `deletedAt` | Date |  | default null |
| `_id` | ObjectId |  |  |
| `createdAt` | Date |  |  |
| `updatedAt` | Date |  |  |

Indexes declared by the schema (field-level `index: true` / `unique` included; `_id` not listed):
- `{"companyId":1}`
- `{"companyId":1,"projectId":1,"status":1,"createdAt":-1,"_id":-1}`
- `{"companyId":1,"projectId":1,"createdAt":-1,"_id":-1}`
- `amendment_signing_token` `{"signing.tokenHash":1}` {"unique":true,"partialFilterExpression":{"signing.tokenHash":{"$type":"string"}}}
- `amendment_company_number` `{"companyId":1,"number":1}` {"unique":true,"partialFilterExpression":{"number":{"$type":"string"}}}
- `{"status":1,"validUntil":1}`

#### AuditLog

Collection `auditlogs`.

| Field | Type | Required | Notes |
|---|---|---|---|
| `entityType` | String | yes | enum: expense, invoice, supplier, user, ticket, report, client, quote, catalogue, customField, workflow, companySettings, project, task, calendarEvent, document, decision, shareLink, timeEntry, tender, workItem, assignment, absence, checklist, checklistTemplate, reminderRule, material, materialRequirement, purchaseOrder, projectMedia, progress, amendment, invoiceSchedule, completionReport, module, plan, subscription, companyExport, platform, registration |
| `entityId` | String | yes |  |
| `companyId` | ObjectId | yes | ref Company |
| `action` | String | yes | enum: created, updated, deleted, archived, duplicated, status_changed, marked_paid, payment_added, exported, downloaded, restored, reordered, activated, deactivated, workflow.transition, workflow.automation, linked, unlinked, delegated, commented, version_added, shared, revoked, accessed, emailed, validated, rows_edited, extraction_retried, approved, rejected, cancelled, item_confirmed, item_unconfirmed, completed, module_requested, template_applied, template_apply_failed, company_export.requested, company_export.downloaded, subscription_requested, trial_started, trial_reminder_sent, trial_expired, trial_converted, company_purged |
| `fieldName` | String |  | default null |
| `oldValue` | Mixed |  | default null |
| `newValue` | Mixed |  | default null |
| `performedBy` | ObjectId | yes | ref User |
| `performedAt` | Date |  | default (computed) |
| `ipAddress` | String |  | default null |
| `source` | String |  | enum: ui, api, system; default api |
| `_id` | ObjectId |  |  |
| `createdAt` | Date |  |  |

Indexes declared by the schema (field-level `index: true` / `unique` included; `_id` not listed):
- `{"entityType":1}`
- `{"entityId":1}`
- `{"companyId":1}`
- `{"action":1}`
- `{"performedAt":1}`
- `{"companyId":1,"entityType":1,"entityId":1,"performedAt":-1}`
- `{"companyId":1,"action":1,"performedAt":-1}`
- `{"companyId":1,"entityType":1,"performedAt":-1}`
- `audit_entity_timeline` `{"companyId":1,"entityType":1,"entityId":1,"performedAt":-1,"_id":-1}`
- `audit_action_recent` `{"action":1,"performedAt":-1,"_id":-1}`

#### CalendarEvent

Collection `calendarevents`.

| Field | Type | Required | Notes |
|---|---|---|---|
| `companyId` | ObjectId | yes | ref Company |
| `title` | String | yes |  |
| `description` | String |  | default null |
| `location` | String |  | default null |
| `type` | String |  | enum: appointment, site_visit, meeting, reminder, other; default appointment |
| `start` | Date | yes |  |
| `end` | Date | yes |  |
| `allDay` | Boolean |  | default false |
| `attendeeUserIds` | Array |  | default [] |
| `clientId` | ObjectId |  | ref Client; default null |
| `projectId` | ObjectId |  | ref Project; default null |
| `reminders` | Array<subdoc> |  | default [] |
| `reminders[].minutesBefore` | Number | yes |  |
| `reminders[].channels` | Array |  | enum: in_app, email; default ["in_app"] |
| `reminders[].sentAt` | Date |  | default null |
| `createdBy` | ObjectId | yes | ref User |
| `updatedBy` | ObjectId |  | ref User; default null |
| `deletedAt` | Date |  | default null |
| `_id` | ObjectId |  |  |
| `createdAt` | Date |  |  |
| `updatedAt` | Date |  |  |

Indexes declared by the schema (field-level `index: true` / `unique` included; `_id` not listed):
- `{"companyId":1}`
- `{"companyId":1,"start":1}`
- `{"companyId":1,"attendeeUserIds":1,"start":1}`
- `{"companyId":1,"projectId":1,"start":1}`
- `{"reminders.sentAt":1,"start":1}` {"partialFilterExpression":{"deletedAt":{"$type":"null"}}}

#### Catalogue

Collection `catalogues`.

| Field | Type | Required | Notes |
|---|---|---|---|
| `companyId` | ObjectId | yes | ref Company; default null |
| `user` | ObjectId | yes | ref User |
| `name` | String | yes |  |
| `priceExcludingTax` | Number | yes |  |
| `costPriceExcludingTax` | Number |  | default null |
| `priceIncludingTax` | Number | yes |  |
| `vatRate` | Number | yes | default 17 |
| `currency` | String | yes | enum: EUR; default EUR |
| `type` | String | yes | enum: product, service |
| `description` | String |  | default null |
| `attachmentUrl` | String |  | default null |
| `attachmentKey` | String |  | default null |
| `attachmentMimeType` | String |  | default null |
| `attachmentName` | String |  | default null |
| `customFields` | Mixed |  | default (computed) |
| `workflowStep` | String |  | default null |
| `workflowHistory` | Array<subdoc> |  | default [] |
| `workflowHistory[].from` | String |  | default null |
| `workflowHistory[].to` | String | yes |  |
| `workflowHistory[].by` | ObjectId |  | ref User |
| `workflowHistory[].at` | Date |  | default (computed) |
| `workflowHistory[].comment` | String |  | default null |
| `_id` | ObjectId |  |  |
| `createdAt` | Date |  |  |
| `updatedAt` | Date |  |  |

Indexes declared by the schema (field-level `index: true` / `unique` included; `_id` not listed):
- `{"companyId":1}`
- `{"user":1}`
- `{"companyId":1,"workflowStep":1,"updatedAt":-1}`
- `{"user":1,"createdAt":-1}`
- `{"user":1,"type":1}`
- `catalogue_search_index` `{"name":"text","description":"text"}`
- `{"companyId":1,"createdAt":-1}`

#### ChecklistTemplate

Collection `checklisttemplates`.

| Field | Type | Required | Notes |
|---|---|---|---|
| `companyId` | ObjectId | yes | ref Company |
| `name` | String | yes |  |
| `items` | Array<subdoc> |  | default [] |
| `items[].itemId` | String | yes |  |
| `items[].category` | String | yes | enum: materials, tools, machinery, safety, documents, instructions, other |
| `items[].label` | String | yes |  |
| `items[].required` | Boolean |  | default true |
| `isDefault` | Boolean |  | default false |
| `archivedAt` | Date |  | default null |
| `createdBy` | ObjectId |  | ref User; default null |
| `updatedBy` | ObjectId |  | ref User; default null |
| `_id` | ObjectId |  |  |
| `createdAt` | Date |  |  |
| `updatedAt` | Date |  |  |

Indexes declared by the schema (field-level `index: true` / `unique` included; `_id` not listed):
- `{"companyId":1}`
- `{"companyId":1,"archivedAt":1}`
- `checklist_template_one_default` `{"companyId":1,"isDefault":1}` {"unique":true,"partialFilterExpression":{"isDefault":true}}

#### Client

Collection `clients`.

| Field | Type | Required | Notes |
|---|---|---|---|
| `companyId` | ObjectId | yes | ref Company; default null |
| `user` | ObjectId | yes | ref User |
| `clientType` | String | yes | enum: company, individual; default company |
| `fullName` | String | yes |  |
| `email` | String |  | default null |
| `phone` | String |  | default null |
| `address` | String |  | default null |
| `addressDetails` | Embedded |  | default null |
| `addressDetails[].streetNumber` | String |  | default null |
| `addressDetails[].streetName` | String |  | default null |
| `addressDetails[].postalCode` | String |  | default null |
| `addressDetails[].city` | String |  | default null |
| `addressDetails[].country` | String |  | default null |
| `companyName` | String |  | default null |
| `vatNumber` | String |  | default null |
| `rcsNumber` | String |  | default null |
| `businessAuthorizationNumber` | String |  | default null |
| `matriculeNumber` | String |  | default null |
| `title` | String |  | default null |
| `firstName` | String |  | default null |
| `lastName` | String |  | default null |
| `bankName` | String |  | default null |
| `iban` | String |  | default null |
| `responsibleEmail` | String |  | default null |
| `billingEmail` | String |  | default null |
| `billingAddress` | String |  | default null |
| `companyPhone` | String |  | default null |
| `privatePhone` | String |  | default null |
| `mobilePhone` | String |  | default null |
| `additionalDescription` | String |  | default null |
| `customFields` | Mixed |  | default (computed) |
| `workflowStep` | String |  | default null |
| `workflowHistory` | Array<subdoc> |  | default [] |
| `workflowHistory[].from` | String |  | default null |
| `workflowHistory[].to` | String | yes |  |
| `workflowHistory[].by` | ObjectId |  | ref User |
| `workflowHistory[].at` | Date |  | default (computed) |
| `workflowHistory[].comment` | String |  | default null |
| `_id` | ObjectId |  |  |
| `createdAt` | Date |  |  |
| `updatedAt` | Date |  |  |

Indexes declared by the schema (field-level `index: true` / `unique` included; `_id` not listed):
- `{"companyId":1}`
- `{"user":1}`
- `{"clientType":1}`
- `{"companyId":1,"workflowStep":1,"updatedAt":-1}`
- `{"fullName":"text","email":"text","phone":"text","companyName":"text","firstName":"text","lastName":"text"}`
- `{"user":1,"createdAt":-1}`
- `{"companyId":1,"createdAt":-1}`

#### ClientAttachment

Collection `clientattachments`.

| Field | Type | Required | Notes |
|---|---|---|---|
| `companyId` | ObjectId | yes | ref Company; default null |
| `user` | ObjectId | yes | ref User |
| `clientId` | ObjectId | yes | ref Client |
| `fileName` | String | yes |  |
| `fileUrl` | String | yes |  |
| `fileType` | String |  | default null |
| `fileSize` | Number |  | default null |
| `s3Key` | String |  | default null |
| `projectId` | ObjectId |  | ref Project; default null |
| `_id` | ObjectId |  |  |
| `createdAt` | Date |  |  |
| `updatedAt` | Date |  |  |

Indexes declared by the schema (field-level `index: true` / `unique` included; `_id` not listed):
- `{"companyId":1}`
- `{"user":1}`
- `{"clientId":1}`
- `{"user":1,"clientId":1,"createdAt":-1}`
- `{"companyId":1,"createdAt":-1}`
- `{"companyId":1,"projectId":1}`

#### Company

Collection `companies`.

| Field | Type | Required | Notes |
|---|---|---|---|
| `name` | String | yes |  |
| `slug` | String | yes | unique |
| `status` | String |  | enum: active, suspended; default active |
| `ownerUserId` | ObjectId | yes | ref User |
| `featureFlags` | Embedded |  | default (computed) |
| `featureFlags[].expenses` | Boolean |  | default true |
| `featureFlags[].tickets` | Boolean |  | default true |
| `featureFlags[].financialDashboard` | Boolean |  | default true |
| `featureFlags[].accountantPortal` | Boolean |  | default true |
| `featureFlags[].exports` | Boolean |  | default true |
| `featureFlags[].advancedRoles` | Boolean |  | default false |
| `featureFlags[].customFields` | Boolean |  | default true |
| `featureFlags[].workflows` | Boolean |  | default true |
| `featureFlags[].businessCenter` | Boolean |  | default true |
| `featureFlags[].construction` | Boolean |  | default false |
| `featureFlags[].aiTenderImport` | Boolean |  | default null |
| `featureFlags[].voiceMessages` | Boolean |  | default false |
| `featureFlags[].videoMessages` | Boolean |  | default false |
| `featureFlags[].aiTranscription` | Boolean |  | default false |
| `quotas.storageGb` | Number |  | default 10 |
| `quotas.voiceMinutesPerMonth` | Number |  | default 0 |
| `quotas.videoGbPerMonth` | Number |  | default 0 |
| `quotas.transcriptionMinutesPerMonth` | Number |  | default 0 |
| `suspendedAt` | Date |  | default null |
| `industryKey` | String |  | default null |
| `appliedTemplates` | Array<subdoc> |  | default [] |
| `appliedTemplates[].key` | String | yes |  |
| `appliedTemplates[].version` | Number | yes |  |
| `appliedTemplates[].appliedAt` | Date | yes |  |
| `appliedTemplates[].appliedBy` | ObjectId |  | default null |
| `appliedTemplates[].summary` | Mixed |  | default null |
| `deletedAt` | Date |  | default null |
| `signupSource` | String |  | enum: self_service, admin, bootstrap, null; default null |
| `trial` | Embedded |  | default null |
| `trial[].status` | String | yes | enum: active, expired, converted |
| `trial[].startedAt` | Date | yes |  |
| `trial[].endsAt` | Date | yes |  |
| `trial[].expiredAt` | Date |  | default null |
| `trial[].convertedAt` | Date |  | default null |
| `trial[].retentionEndsAt` | Date |  | default null |
| `trial[].remindersSent` | Array |  | default [] |
| `trial[].deletionWarningSentAt` | Date |  | default null |
| `_id` | ObjectId |  |  |
| `createdAt` | Date |  |  |
| `updatedAt` | Date |  |  |

Indexes declared by the schema (field-level `index: true` / `unique` included; `_id` not listed):
- `{"slug":1}` {"unique":true}
- `{"status":1}`
- `{"ownerUserId":1}`
- `{"deletedAt":1}`
- `{"ownerUserId":1,"status":1}`
- `{"trial.status":1,"trial.endsAt":1}` {"sparse":true}
- `{"createdAt":-1}`

#### CompanyExport

Collection `companyexports`.

| Field | Type | Required | Notes |
|---|---|---|---|
| `companyId` | ObjectId | yes | ref Company |
| `requestedByAdminId` | ObjectId | yes | ref Admin |
| `status` | String | yes | enum: queued, running, ready, failed, expired; default queued |
| `includeFiles` | Boolean |  | default false |
| `storageKey` | String |  | default null |
| `sizeBytes` | Number |  | default 0 |
| `counts` | Map |  | default (computed) |
| `counts.$*` | Number |  |  |
| `checksumSha256` | String |  | default null |
| `error` | String |  | default null |
| `expiresAt` | Date | yes |  |
| `startedAt` | Date |  | default null |
| `finishedAt` | Date |  | default null |
| `_id` | ObjectId |  |  |
| `createdAt` | Date |  |  |
| `updatedAt` | Date |  |  |

Indexes declared by the schema (field-level `index: true` / `unique` included; `_id` not listed):
- `{"companyId":1}`
- `{"companyId":1,"createdAt":-1}`

#### CompanyProfile

Collection `companyprofiles`.

| Field | Type | Required | Notes |
|---|---|---|---|
| `companyId` | ObjectId | yes | ref Company; default null |
| `user` | ObjectId | yes | ref User; unique |
| `companyName` | String | yes |  |
| `ownerName` | String | yes |  |
| `phone` | String |  |  |
| `businessEmail` | String | yes |  |
| `streetNumber` | String |  | default null |
| `streetName` | String |  | default null |
| `postalCode` | String |  | default null |
| `city` | String |  | default null |
| `country` | String |  | default null |
| `address` | String |  | default null |
| `vatNumber` | String |  |  |
| `rcsNumber` | String |  | default null |
| `businessAuthorizationNumber` | String |  | default null |
| `matriculeNumber` | String |  | default null |
| `iban` | String |  | default null |
| `bankName` | String |  | default null |
| `legalIdentifier` | String |  | default null |
| `logoUrl` | String |  | default null |
| `logoKey` | String |  | default null |
| `_id` | ObjectId |  |  |
| `createdAt` | Date |  |  |
| `updatedAt` | Date |  |  |

Indexes declared by the schema (field-level `index: true` / `unique` included; `_id` not listed):
- `{"companyId":1}`
- `{"user":1}` {"unique":true}

#### CompanyRegistration

Collection `companyregistrations`.

| Field | Type | Required | Notes |
|---|---|---|---|
| `tokenHash` | String | yes | unique |
| `status` | String |  | enum: pending_verification, pending_approval, approved, rejected; default pending_verification |
| `companyName` | String | yes |  |
| `ownerName` | String | yes |  |
| `email` | String | yes |  |
| `phone` | String |  | default null |
| `country` | String |  | default null |
| `vatNumber` | String |  | default null |
| `industryKey` | String |  | default null |
| `locale` | String |  | enum: en, fr; default fr |
| `passwordHash` | String |  | default null |
| `codeHash` | String |  | default null |
| `codeExpiresAt` | Date |  | default null |
| `codeAttempts` | Number |  | default 0 |
| `codesSent` | Number |  | default 0 |
| `lastCodeSentAt` | Date |  | default null |
| `verifiedAt` | Date |  | default null |
| `reviewedAt` | Date |  | default null |
| `reviewedByAdminId` | ObjectId |  | default null |
| `rejectionReason` | String |  | default null |
| `companyId` | ObjectId |  | ref Company; default null |
| `userId` | ObjectId |  | ref User; default null |
| `ipHash` | String |  | default null |
| `userAgent` | String |  | default null |
| `expiresAt` | Date |  | default null |
| `_id` | ObjectId |  |  |
| `createdAt` | Date |  |  |
| `updatedAt` | Date |  |  |

Indexes declared by the schema (field-level `index: true` / `unique` included; `_id` not listed):
- `{"tokenHash":1}` {"unique":true}
- `{"status":1}`
- `{"email":1}`
- `{"expiresAt":1}` {"expireAfterSeconds":0}
- `{"status":1,"createdAt":-1}`
- `{"createdAt":-1}`

#### CompanySettings

Collection `companysettings`.

| Field | Type | Required | Notes |
|---|---|---|---|
| `companyId` | ObjectId | yes | ref Company; unique |
| `numbering.quote` | Embedded |  | default (computed) |
| `numbering.quote[].pattern` | String |  | default DEV-{YYYY}-{SEQ:3} |
| `numbering.quote[].resetPolicy` | String |  | enum: yearly, never; default yearly |
| `numbering.invoice` | Embedded |  | default (computed) |
| `numbering.invoice[].pattern` | String |  | default FAC-{YYYY}-{SEQ:3} |
| `numbering.invoice[].resetPolicy` | String |  | enum: yearly, never; default yearly |
| `numbering.project` | Embedded |  | default (computed) |
| `numbering.project[].pattern` | String |  | default PRJ-{YYYY}-{SEQ:3} |
| `numbering.project[].resetPolicy` | String |  | enum: yearly, never; default yearly |
| `numbering.amendment` | Embedded |  | default (computed) |
| `numbering.amendment[].pattern` | String |  | default AVN-{YYYY}-{SEQ:3} |
| `numbering.amendment[].resetPolicy` | String |  | enum: yearly, never; default yearly |
| `numbering.creditNote` | Embedded |  | default (computed) |
| `numbering.creditNote[].pattern` | String |  | default AV-{YYYY}-{SEQ:3} |
| `numbering.creditNote[].resetPolicy` | String |  | enum: yearly, never; default yearly |
| `numbering.history` | Array<subdoc> |  | default [] |
| `numbering.history[].docType` | String | yes | enum: quote, invoice |
| `numbering.history[].pattern` | String | yes |  |
| `numbering.history[].resetPolicy` | String | yes | enum: yearly, never |
| `numbering.history[].changedAt` | Date | yes |  |
| `numbering.history[].changedBy` | ObjectId |  | ref User; default null |
| `defaults.paymentTermsDays` | Number |  | default 30 |
| `defaults.paymentTermsText.en` | String |  | default null |
| `defaults.paymentTermsText.fr` | String |  | default null |
| `defaults.quoteValidityDays` | Number |  | default 30 |
| `defaults.defaultVatRate` | Number |  | default 17 |
| `defaults.allowedVatRates` | Array |  | default [0,3,8,14,17] |
| `defaults.currency` | String |  | default EUR |
| `documentTexts.quoteIntro.en` | String |  | default null |
| `documentTexts.quoteIntro.fr` | String |  | default null |
| `documentTexts.quoteFooter.en` | String |  | default null |
| `documentTexts.quoteFooter.fr` | String |  | default null |
| `documentTexts.invoiceFooter.en` | String |  | default null |
| `documentTexts.invoiceFooter.fr` | String |  | default null |
| `documentTexts.legalMentions.en` | String |  | default null |
| `documentTexts.legalMentions.fr` | String |  | default null |
| `documentTexts.termsAndConditions.en` | String |  | default null |
| `documentTexts.termsAndConditions.fr` | String |  | default null |
| `emailTemplates.quoteSend` | Embedded |  | default (computed) |
| `emailTemplates.quoteSend[].subject.en` | String |  | default null |
| `emailTemplates.quoteSend[].subject.fr` | String |  | default null |
| `emailTemplates.quoteSend[].body.en` | String |  | default null |
| `emailTemplates.quoteSend[].body.fr` | String |  | default null |
| `emailTemplates.invoiceSend` | Embedded |  | default (computed) |
| `emailTemplates.invoiceSend[].subject.en` | String |  | default null |
| `emailTemplates.invoiceSend[].subject.fr` | String |  | default null |
| `emailTemplates.invoiceSend[].body.en` | String |  | default null |
| `emailTemplates.invoiceSend[].body.fr` | String |  | default null |
| `smsEnabled` | Boolean |  | default false |
| `media.keepGps` | Boolean |  | default false |
| `media.maxUploadMb` | Number |  | default 25 |
| `materials.autoReserveOnReceipt` | Boolean |  | default true |
| `billing.advanceRecoveryMode` | String |  | enum: prorata, final; default prorata |
| `billing.allowProgressOverrun` | Boolean |  | default false |
| `billing.hideAmountsOnCompletion` | Boolean |  | default false |
| `billing.amendmentValidityDays` | Number |  | default 30 |
| `billing.completionLinkValidityDays` | Number |  | default 14 |
| `terminology` | Map |  | default (computed) |
| `terminology.$*` | Embedded |  |  |
| `terminology.$*[].en` | String |  |  |
| `terminology.$*[].fr` | String |  |  |
| `productUnits` | Array<subdoc> |  | default [] |
| `productUnits[].code` | String | yes |  |
| `productUnits[].label.en` | String |  |  |
| `productUnits[].label.fr` | String |  |  |
| `dashboardWidgets` | Array<subdoc> |  | default [] |
| `dashboardWidgets[].key` | String | yes |  |
| `dashboardWidgets[].order` | Number |  | default 0 |
| `updatedBy` | ObjectId |  | ref User; default null |
| `_id` | ObjectId |  |  |
| `createdAt` | Date |  |  |
| `updatedAt` | Date |  |  |

Indexes declared by the schema (field-level `index: true` / `unique` included; `_id` not listed):
- `{"companyId":1}` {"unique":true}

#### CompanySubscription

Collection `companysubscriptions`.

| Field | Type | Required | Notes |
|---|---|---|---|
| `companyId` | ObjectId | yes | ref Company; unique |
| `planKey` | String |  | default null |
| `billingCycle` | String |  | enum: monthly, yearly, custom; default custom |
| `status` | String |  | enum: trialing, active, past_due, grace, cancelled, suspended; default active |
| `source` | String |  | enum: manual, stripe; default manual |
| `addons` | Array<subdoc> |  | default [] |
| `addons[].moduleKey` | String | yes |  |
| `addons[].quantity` | Number |  | default 1 |
| `addons[].addedAt` | Date |  | default (computed) |
| `addons[].addedBy` | ObjectId |  | default null |
| `addons[].source` | String |  | enum: manual, stripe; default manual |
| `extraUsers` | Number |  | default 0 |
| `extraStorageGb` | Number |  | default 0 |
| `overrides` | Array<subdoc> |  | default [] |
| `overrides[].moduleKey` | String | yes |  |
| `overrides[].enabled` | Boolean | yes |  |
| `overrides[].reason` | String |  |  |
| `overrides[].setBy` | ObjectId |  | default null |
| `overrides[].setAt` | Date |  | default (computed) |
| `hiddenModuleKeys` | Array |  | default [] |
| `trialEndsAt` | Date |  | default null |
| `currentPeriodStart` | Date |  | default null |
| `currentPeriodEnd` | Date |  | default null |
| `renewalDate` | Date |  | default null |
| `graceDays` | Number |  | default 14 |
| `cancelAt` | Date |  | default null |
| `cancelledAt` | Date |  | default null |
| `cancellationReason` | String |  | default null |
| `suspendedAt` | Date |  | default null |
| `lastRenewalReminderFor` | Date |  | default null |
| `cancelExpiredFor` | Date |  | default null |
| `suspendedUserIds` | Array |  | default [] |
| `stripeCustomerId` | String |  | default null |
| `stripeSubscriptionId` | String |  | default null |
| `stripeItemIds` | Map |  | default (computed) |
| `stripeItemIds.$*` | String |  |  |
| `appliedPromotions` | Array<subdoc> |  | default [] |
| `appliedPromotions[].code` | String | yes |  |
| `appliedPromotions[].kind` | String | yes | enum: percent, amount, free_months |
| `appliedPromotions[].value` | Number | yes |  |
| `appliedPromotions[].appliedAt` | Date |  | default (computed) |
| `appliedPromotions[].expiresAt` | Date |  | default null |
| `appliedPromotions[].source` | String |  | enum: manual, stripe; default manual |
| `referral.referredByCompanyId` | ObjectId |  | default null |
| `referral.referralCode` | String |  | default null |
| `history` | Array<subdoc> |  | default [] |
| `history[].at` | Date | yes |  |
| `history[].by` | ObjectId |  | default null |
| `history[].action` | String | yes |  |
| `history[].from` | Mixed |  | default null |
| `history[].to` | Mixed |  | default null |
| `_id` | ObjectId |  |  |
| `createdAt` | Date |  |  |
| `updatedAt` | Date |  |  |

Indexes declared by the schema (field-level `index: true` / `unique` included; `_id` not listed):
- `{"companyId":1}` {"unique":true}
- `{"status":1,"currentPeriodEnd":1}`
- `{"planKey":1}`
- `{"trialEndsAt":1}`

#### CompanyUsage

Collection `companyusages`.

| Field | Type | Required | Notes |
|---|---|---|---|
| `companyId` | ObjectId | yes | ref Company |
| `period` | String | yes |  |
| `storageBytes` | Number |  | default 0 |
| `voiceSeconds` | Number |  | default 0 |
| `videoBytes` | Number |  | default 0 |
| `transcriptionSeconds` | Number |  | default 0 |
| `_id` | ObjectId |  |  |
| `createdAt` | Date |  |  |
| `updatedAt` | Date |  |  |

Indexes declared by the schema (field-level `index: true` / `unique` included; `_id` not listed):
- `{"companyId":1}`
- `{"companyId":1,"period":1}` {"unique":true}

#### CompletionReport

Collection `completionreports`.

| Field | Type | Required | Notes |
|---|---|---|---|
| `companyId` | ObjectId | yes | ref Company |
| `projectId` | ObjectId | yes | ref Project |
| `clientId` | ObjectId | yes | ref Client |
| `version` | Number |  | default 1 |
| `supersedesId` | ObjectId |  | ref CompletionReport; default null |
| `status` | String |  | enum: draft, sent, signed, refused, superseded; default draft |
| `completionDate` | Date | yes |  |
| `summary` | String |  | default null |
| `workSnapshot` | Array<subdoc> |  | default [] |
| `workSnapshot[].workItemId` | ObjectId | yes | ref WorkItem |
| `workSnapshot[].number` | String |  | default null |
| `workSnapshot[].description` | String |  |  |
| `workSnapshot[].unit` | String |  | default null |
| `workSnapshot[].contractQuantity` | Number |  | default 0 |
| `workSnapshot[].completedQuantity` | Number |  | default 0 |
| `workSnapshot[].completedPercent` | Number |  | default 0 |
| `workSnapshot[].contractAmountExclTax` | Number |  | default null |
| `amendmentSnapshot` | Array<subdoc> |  | default [] |
| `amendmentSnapshot[].amendmentId` | ObjectId | yes | ref Amendment |
| `amendmentSnapshot[].number` | String |  | default null |
| `amendmentSnapshot[].title` | String |  |  |
| `amendmentSnapshot[].netExclTax` | Number |  | default 0 |
| `mediaIds` | Array |  | default [] |
| `reservations` | Array<subdoc> |  | default [] |
| `reservations[].description` | String | yes |  |
| `reservations[].mediaIds` | Array |  | default [] |
| `reservations[].dueDate` | Date |  | default null |
| `reservations[].addedBy` | String |  | enum: company, customer; default company |
| `reservations[].resolvedAt` | Date |  | default null |
| `reservations[].resolvedBy` | ObjectId |  | ref User; default null |
| `reservations[]._id` | ObjectId |  |  |
| `customerComments` | String |  | default null |
| `signature` | Embedded |  | default (computed) |
| `signature[].method` | String |  | enum: onsite, remote, null; default null |
| `signature[].signerName` | String |  | default null |
| `signature[].signerEmail` | String |  | default null |
| `signature[].signatureStorageKey` | String |  | default null |
| `signature[].signedAt` | Date |  | default null |
| `signature[].ip` | String |  | default null |
| `signature[].userAgent` | String |  | default null |
| `signature[].geo` | Embedded |  | default null |
| `signature[].geo[].lat` | Number |  |  |
| `signature[].geo[].lng` | Number |  |  |
| `signature[].tokenHash` | String |  | default null |
| `signature[].tokenExpiresAt` | Date |  | default null |
| `signature[].usedAt` | Date |  | default null |
| `signature[].refusalReason` | String |  | default null |
| `sentAt` | Date |  | default null |
| `sentTo` | Array |  | default [] |
| `pdfStorageKey` | String |  | default null |
| `pdfSha256` | String |  | default null |
| `archivedDocumentIds` | Embedded |  | default (computed) |
| `archivedDocumentIds[].project` | ObjectId |  | ref Document; default null |
| `archivedDocumentIds[].client` | ObjectId |  | ref Document; default null |
| `createdBy` | ObjectId | yes | ref User |
| `updatedBy` | ObjectId |  | ref User; default null |
| `_id` | ObjectId |  |  |
| `createdAt` | Date |  |  |
| `updatedAt` | Date |  |  |

Indexes declared by the schema (field-level `index: true` / `unique` included; `_id` not listed):
- `{"companyId":1}`
- `{"companyId":1,"projectId":1,"version":-1}`
- `completion_company_project_version` `{"companyId":1,"projectId":1,"version":1}` {"unique":true}
- `completion_signature_token` `{"signature.tokenHash":1}` {"unique":true,"partialFilterExpression":{"signature.tokenHash":{"$type":"string"}}}

#### ConnectionLog

Collection `connectionlogs`.

| Field | Type | Required | Notes |
|---|---|---|---|
| `userId` | ObjectId |  | ref User; default null |
| `companyId` | ObjectId |  | ref Company; default null |
| `role` | String |  | default null |
| `eventType` | String | yes | enum: login_success, login_failed, logout, portal_login_success, portal_login_failed, force_logout, revoke_access, impersonation_start, impersonation_stop |
| `ipAddress` | String |  | default null |
| `userAgent` | String |  | default null |
| `deviceLabel` | String |  | default null |
| `_id` | ObjectId |  |  |
| `createdAt` | Date |  |  |
| `updatedAt` | Date |  |  |

Indexes declared by the schema (field-level `index: true` / `unique` included; `_id` not listed):
- `{"userId":1}`
- `{"companyId":1}`
- `{"eventType":1}`
- `{"companyId":1,"createdAt":-1}`
- `{"userId":1,"createdAt":-1}`
- `{"eventType":1,"createdAt":-1}`
- `{"companyId":1,"userId":1,"eventType":1,"createdAt":-1}`

#### Counter

Collection `counters`.

| Field | Type | Required | Notes |
|---|---|---|---|
| `companyId` | ObjectId | yes | ref Company |
| `key` | String | yes |  |
| `seq` | Number |  | default 0 |
| `_id` | ObjectId |  |  |
| `createdAt` | Date |  |  |
| `updatedAt` | Date |  |  |

Indexes declared by the schema (field-level `index: true` / `unique` included; `_id` not listed):
- `{"companyId":1}`
- `unique_company_counter_key` `{"companyId":1,"key":1}` {"unique":true}

#### CustomFieldDefinition

Collection `customfielddefinitions`.

| Field | Type | Required | Notes |
|---|---|---|---|
| `companyId` | ObjectId | yes | ref Company |
| `entity` | String | yes | enum: client, supplier, catalogue, quote, invoice, project, task |
| `key` | String | yes |  |
| `label.en` | String | yes |  |
| `label.fr` | String | yes |  |
| `type` | String | yes | enum: text, number, date, list, boolean, amount_unit |
| `options` | Array<subdoc> |  | default [] |
| `options[].value` | String | yes |  |
| `options[].label.en` | String |  |  |
| `options[].label.fr` | String |  |  |
| `options[].archived` | Boolean |  | default false |
| `multiple` | Boolean |  | default false |
| `unit` | String |  | default null |
| `allowedUnits` | Array |  | default [] |
| `decimals` | Number |  | default 2 |
| `required` | Boolean |  | default false |
| `helpText.en` | String |  | default null |
| `helpText.fr` | String |  | default null |
| `showInForm` | Boolean |  | default true |
| `showInList` | Boolean |  | default false |
| `filterable` | Boolean |  | default false |
| `showOnPdf` | Boolean |  | default false |
| `includeInExport` | Boolean |  | default true |
| `order` | Number |  | default 0 |
| `archivedAt` | Date |  | default null |
| `createdBy` | ObjectId | yes | ref User |
| `updatedBy` | ObjectId |  | ref User; default null |
| `_id` | ObjectId |  |  |
| `createdAt` | Date |  |  |
| `updatedAt` | Date |  |  |

Indexes declared by the schema (field-level `index: true` / `unique` included; `_id` not listed):
- `{"companyId":1}`
- `custom_field_company_entity_key` `{"companyId":1,"entity":1,"key":1}` {"unique":true}
- `custom_field_company_entity_active_order` `{"companyId":1,"entity":1,"archivedAt":1,"order":1}`

#### DecisionLog

Collection `decisionlogs`.

| Field | Type | Required | Notes |
|---|---|---|---|
| `companyId` | ObjectId | yes | ref Company |
| `projectId` | ObjectId | yes | ref Project |
| `title` | String | yes |  |
| `decision` | String | yes |  |
| `decidedBy` | ObjectId |  | ref User; default null |
| `decidedAt` | Date | yes |  |
| `participants` | Array |  | default [] |
| `relatedDocumentIds` | Array |  | default [] |
| `createdBy` | ObjectId | yes | ref User |
| `updatedBy` | ObjectId |  | ref User; default null |
| `deletedAt` | Date |  | default null |
| `_id` | ObjectId |  |  |
| `createdAt` | Date |  |  |
| `updatedAt` | Date |  |  |

Indexes declared by the schema (field-level `index: true` / `unique` included; `_id` not listed):
- `{"companyId":1}`
- `{"companyId":1,"projectId":1,"decidedAt":-1}`

#### Document

Collection `documents`.

| Field | Type | Required | Notes |
|---|---|---|---|
| `companyId` | ObjectId | yes | ref Company |
| `name` | String | yes |  |
| `category` | String |  | enum: contract, plan, photo, quote, invoice, report, admin, other, tender_original; default other |
| `projectId` | ObjectId |  | ref Project; default null |
| `clientId` | ObjectId |  | ref Client; default null |
| `supplierId` | ObjectId |  | ref Supplier; default null |
| `versions` | Array<subdoc> |  | default [] |
| `versions[].version` | Number | yes |  |
| `versions[].storageKey` | String | yes |  |
| `versions[].fileName` | String | yes |  |
| `versions[].mimeType` | String | yes |  |
| `versions[].size` | Number | yes |  |
| `versions[].sha256` | String |  | default null |
| `versions[].uploadedBy` | ObjectId | yes | ref User |
| `versions[].uploadedAt` | Date | yes |  |
| `versions[].note` | String |  | default null |
| `versions[]._id` | ObjectId |  |  |
| `currentVersion` | Number |  | default 1 |
| `tags` | Array |  | default [] |
| `immutable` | Boolean |  | default false |
| `createdBy` | ObjectId | yes | ref User |
| `updatedBy` | ObjectId |  | ref User; default null |
| `deletedAt` | Date |  | default null |
| `_id` | ObjectId |  |  |
| `createdAt` | Date |  |  |
| `updatedAt` | Date |  |  |

Indexes declared by the schema (field-level `index: true` / `unique` included; `_id` not listed):
- `{"companyId":1}`
- `{"companyId":1,"projectId":1,"updatedAt":-1}`
- `{"companyId":1,"clientId":1,"updatedAt":-1}`
- `{"companyId":1,"category":1}`
- `{"companyId":1,"updatedAt":-1}`
- `{"companyId":1,"versions.storageKey":1}`

#### Expense

Collection `expenses`.

| Field | Type | Required | Notes |
|---|---|---|---|
| `companyId` | ObjectId | yes | ref Company |
| `status` | String |  | enum: draft, active, archived; default draft |
| `paymentStatus` | String |  | enum: paid, unpaid, partial; default unpaid |
| `accountantProcessed` | Boolean |  | default false |
| `amountExclVatCents` | Number | yes | default 0 |
| `vatRate` | Number | yes | default 17 |
| `vatAmountCents` | Number | yes | default 0 |
| `amountInclVatCents` | Number | yes | default 0 |
| `expenseDate` | Date |  | default null |
| `supplierId` | ObjectId |  | ref Supplier; default null |
| `categoryId` | ObjectId |  | ref ExpenseCategory; default null |
| `paymentMethod` | String |  | enum: bank_transfer, card, cash, direct_debit, cheque; default null |
| `paidBy` | String |  | enum: company, private, employee, associate; default null |
| `amountPaidCents` | Number |  | default 0 |
| `paidAt` | Date |  | default null |
| `dueDate` | Date |  | default null |
| `supplierRef` | String |  | default null |
| `expenseType` | String |  | enum: supplier_expense, manual_expense_note, business, personal_reimbursable; default supplier_expense |
| `notes` | String |  | default null |
| `clientId` | ObjectId |  | ref Client; default null |
| `projectId` | String |  | default null |
| `invoiceId` | ObjectId |  | ref Invoice; default null |
| `createdBy` | ObjectId | yes | ref User |
| `updatedBy` | ObjectId | yes | ref User |
| `ocrStatus` | String |  | enum: pending, queued, processing, completed, failed; default null |
| `ocrError` | String |  | default null |
| `ocrQueuedAt` | Date |  | default null |
| `ocrStartedAt` | Date |  | default null |
| `ocrCompletedAt` | Date |  | default null |
| `ocrFailedAt` | Date |  | default null |
| `ocrText` | String |  | default null |
| `ocrConfidence` | Number |  | default null |
| `ocrExtraction` | Mixed |  | default null |
| `archivedAt` | Date |  | default null |
| `deletedAt` | Date |  | default null |
| `isDuplicate` | Boolean |  | default false |
| `duplicatedFromExpenseId` | ObjectId |  | ref Expense; default null |
| `duplicatedAt` | Date |  | default null |
| `_id` | ObjectId |  |  |
| `createdAt` | Date |  |  |
| `updatedAt` | Date |  |  |

Indexes declared by the schema (field-level `index: true` / `unique` included; `_id` not listed):
- `{"companyId":1}`
- `{"status":1}`
- `{"paymentStatus":1}`
- `{"accountantProcessed":1}`
- `{"expenseDate":1}`
- `{"supplierId":1}`
- `{"categoryId":1}`
- `{"createdBy":1}`
- `{"ocrStatus":1}`
- `{"deletedAt":1}`
- `{"isDuplicate":1}`
- `{"duplicatedFromExpenseId":1}`
- `{"companyId":1,"expenseDate":-1}`
- `{"companyId":1,"status":1,"createdAt":-1}`
- `{"companyId":1,"supplierId":1,"expenseDate":-1}`
- `{"companyId":1,"categoryId":1,"expenseDate":-1}`
- `{"companyId":1,"paymentStatus":1,"expenseDate":-1}`
- `{"companyId":1,"status":1,"paymentStatus":1,"expenseDate":-1}`
- `{"companyId":1,"paymentStatus":1,"dueDate":1}`

#### ExpenseAttachment

Collection `expenseattachments`.

| Field | Type | Required | Notes |
|---|---|---|---|
| `companyId` | ObjectId | yes | ref Company |
| `expenseId` | ObjectId | yes | ref Expense |
| `uploadedBy` | ObjectId | yes | ref User |
| `originalName` | String | yes |  |
| `displayName` | String | yes |  |
| `mimeType` | String | yes |  |
| `extension` | String | yes |  |
| `sizeBytes` | Number | yes |  |
| `storageKey` | String | yes |  |
| `url` | String | yes |  |
| `checksum` | String |  | default null |
| `_id` | ObjectId |  |  |
| `createdAt` | Date |  |  |

Indexes declared by the schema (field-level `index: true` / `unique` included; `_id` not listed):
- `{"companyId":1}`
- `{"expenseId":1}`
- `{"companyId":1,"expenseId":1,"createdAt":-1}`

#### ExpenseCategory

Collection `expensecategories`.

| Field | Type | Required | Notes |
|---|---|---|---|
| `companyId` | ObjectId | yes | ref Company |
| `name` | String | yes |  |
| `nameEn` | String |  |  |
| `nameFr` | String |  |  |
| `slug` | String | yes |  |
| `canonicalKey` | String |  |  |
| `isDefault` | Boolean |  | default false |
| `isEnabled` | Boolean |  | default true |
| `sortOrder` | Number |  | default 0 |
| `_id` | ObjectId |  |  |
| `createdAt` | Date |  |  |
| `updatedAt` | Date |  |  |

Indexes declared by the schema (field-level `index: true` / `unique` included; `_id` not listed):
- `{"companyId":1}`
- `{"isEnabled":1}`
- `{"companyId":1,"slug":1}` {"unique":true}
- `{"companyId":1,"canonicalKey":1}` {"unique":true,"partialFilterExpression":{"canonicalKey":{"$type":"string","$gt":""}}}
- `{"companyId":1,"isEnabled":1,"sortOrder":1,"name":1}`

#### ExpensePaymentLine

Collection `expensepaymentlines`.

| Field | Type | Required | Notes |
|---|---|---|---|
| `companyId` | ObjectId | yes | ref Company |
| `expenseId` | ObjectId | yes | ref Expense |
| `amountPaidCents` | Number | yes |  |
| `paidAt` | Date | yes |  |
| `paymentMethod` | String |  | enum: bank_transfer, card, cash, direct_debit, cheque; default null |
| `paidBy` | String |  | enum: company, private, employee, associate; default null |
| `createdBy` | ObjectId | yes | ref User |
| `source` | String | yes | enum: manual_create, add_payment, settle_expense, legacy_migration; default add_payment |
| `_id` | ObjectId |  |  |
| `createdAt` | Date |  |  |
| `updatedAt` | Date |  |  |

Indexes declared by the schema (field-level `index: true` / `unique` included; `_id` not listed):
- `{"companyId":1}`
- `{"expenseId":1}`
- `{"paidAt":1}`
- `{"createdBy":1}`
- `{"companyId":1,"expenseId":1,"paidAt":-1,"createdAt":-1}`
- `{"companyId":1,"createdBy":1,"createdAt":-1}`

#### ExternalParticipant

Collection `externalparticipants`.

| Field | Type | Required | Notes |
|---|---|---|---|
| `companyId` | ObjectId | yes | ref Company |
| `projectId` | ObjectId | yes | ref Project |
| `role` | String | yes | enum: customer, supplier, architect, subcontractor, other |
| `name` | String | yes |  |
| `email` | String | yes |  |
| `phone` | String |  | default null |
| `clientId` | ObjectId |  | ref Client; default null |
| `supplierId` | ObjectId |  | ref Supplier; default null |
| `tokenHash` | String | yes |  |
| `tokenExpiresAt` | Date | yes |  |
| `revokedAt` | Date |  | default null |
| `lastSeenAt` | Date |  | default null |
| `lastEmailedAt` | Date |  | default null |
| `permissions.canPost` | Boolean |  | default true |
| `permissions.canUpload` | Boolean |  | default true |
| `permissions.canSeeSharedMedia` | Boolean |  | default true |
| `invitedBy` | ObjectId | yes | ref User |
| `_id` | ObjectId |  |  |
| `createdAt` | Date |  |  |
| `updatedAt` | Date |  |  |

Indexes declared by the schema (field-level `index: true` / `unique` included; `_id` not listed):
- `{"companyId":1}`
- `{"companyId":1,"projectId":1}`
- `{"tokenHash":1}` {"unique":true}

#### Feedback

Collection `feedbacks`.

| Field | Type | Required | Notes |
|---|---|---|---|
| `companyId` | ObjectId | yes | ref Company |
| `userId` | ObjectId | yes | ref User |
| `userName` | String | yes |  |
| `userEmail` | String | yes |  |
| `companyName` | String |  |  |
| `feedbackType` | String | yes | enum: bug, suggestion, question, blocking_issue |
| `moduleName` | String | yes |  |
| `modulePath` | String | yes |  |
| `message` | String | yes |  |
| `screenshots` | Array<subdoc> |  | default [] |
| `screenshots[].originalName` | String | yes |  |
| `screenshots[].mimeType` | String | yes |  |
| `screenshots[].sizeBytes` | Number | yes |  |
| `screenshots[].storageKey` | String | yes |  |
| `emailSent` | Boolean |  | default false |
| `_id` | ObjectId |  |  |
| `createdAt` | Date |  |  |
| `updatedAt` | Date |  |  |

Indexes declared by the schema (field-level `index: true` / `unique` included; `_id` not listed):
- `{"companyId":1}`
- `{"createdAt":-1}`
- `{"companyId":1,"createdAt":-1}`

#### IndustryTemplate

Collection `industrytemplates`.

| Field | Type | Required | Notes |
|---|---|---|---|
| `key` | String | yes | unique |
| `name` | Embedded |  | default (computed) |
| `name[].en` | String |  |  |
| `name[].fr` | String |  |  |
| `description` | Embedded |  | default (computed) |
| `description[].en` | String |  |  |
| `description[].fr` | String |  |  |
| `icon` | String |  | default Briefcase |
| `version` | Number |  | default 1 |
| `isPublished` | Boolean |  | default false |
| `sortOrder` | Number |  | default 0 |
| `suggestedPlanKey` | String |  | default null |
| `moduleKeys` | Array |  | default [] |
| `terminology` | Map |  | default (computed) |
| `terminology.$*` | Embedded |  |  |
| `terminology.$*[].en` | String |  |  |
| `terminology.$*[].fr` | String |  |  |
| `customFields` | Array |  | default [] |
| `workflows` | Array |  | default [] |
| `productUnits` | Array<subdoc> |  | default [] |
| `productUnits[].code` | String | yes |  |
| `productUnits[].label` | Embedded |  | default (computed) |
| `productUnits[].label[].en` | String |  |  |
| `productUnits[].label[].fr` | String |  |  |
| `dashboardWidgets` | Array<subdoc> |  | default [] |
| `dashboardWidgets[].key` | String | yes |  |
| `dashboardWidgets[].order` | Number |  | default 0 |
| `defaults.paymentTermsDays` | Number |  | default null |
| `defaults.defaultVatRate` | Number |  | default null |
| `defaults.legalMentions` | Embedded |  | default null |
| `defaults.legalMentions[].en` | String |  |  |
| `defaults.legalMentions[].fr` | String |  |  |
| `seedHash` | String |  | default null |
| `createdBy` | ObjectId |  | default null |
| `updatedBy` | ObjectId |  | default null |
| `_id` | ObjectId |  |  |
| `createdAt` | Date |  |  |
| `updatedAt` | Date |  |  |

Indexes declared by the schema (field-level `index: true` / `unique` included; `_id` not listed):
- `{"key":1}` {"unique":true}
- `{"isPublished":1,"sortOrder":1}`

#### Interaction

Collection `interactions`.

| Field | Type | Required | Notes |
|---|---|---|---|
| `companyId` | ObjectId | yes | ref Company; default null |
| `user` | ObjectId | yes | ref User |
| `clientId` | ObjectId | yes | ref Client |
| `type` | String | yes | enum: call, meeting, email, discussion |
| `title` | String | yes |  |
| `notes` | String |  | default null |
| `date` | Date | yes |  |
| `followUpDate` | Date |  | default null |
| `_id` | ObjectId |  |  |
| `createdAt` | Date |  |  |
| `updatedAt` | Date |  |  |

Indexes declared by the schema (field-level `index: true` / `unique` included; `_id` not listed):
- `{"companyId":1}`
- `{"user":1}`
- `{"clientId":1}`
- `{"user":1,"clientId":1,"date":-1}`
- `{"companyId":1,"createdAt":-1}`
- `{"companyId":1,"followUpDate":1}`

#### Invoice

Collection `invoices`.

| Field | Type | Required | Notes |
|---|---|---|---|
| `invoiceNumber` | String | yes |  |
| `invoiceNumberYear` | Number |  | default null |
| `invoiceNumberSequence` | Number |  | default null |
| `invoiceNumberPattern` | String |  | default null |
| `quoteId` | ObjectId |  | ref Quote; default null |
| `quoteNumber` | String |  | default null |
| `date` | Date | yes | default (computed) |
| `dueDate` | Date |  | default null |
| `sentAt` | Date |  | default null |
| `subject` | String |  | default null |
| `status` | String | yes | enum: unpaid, partial_paid, paid, overdue; default unpaid |
| `accountantProcessed` | Boolean |  | default false |
| `clientId` | ObjectId | yes | ref Client |
| `clientSnapshot` | Embedded | yes |  |
| `clientSnapshot[].fullName` | String | yes |  |
| `clientSnapshot[].email` | String |  | default null |
| `clientSnapshot[].phone` | String |  | default null |
| `clientSnapshot[].address` | String |  | default null |
| `clientSnapshot[].addressDetails` | Embedded |  | default null |
| `clientSnapshot[].addressDetails[].streetNumber` | String |  | default null |
| `clientSnapshot[].addressDetails[].streetName` | String |  | default null |
| `clientSnapshot[].addressDetails[].postalCode` | String |  | default null |
| `clientSnapshot[].addressDetails[].city` | String |  | default null |
| `clientSnapshot[].addressDetails[].country` | String |  | default null |
| `clientSnapshot[].companyName` | String |  | default null |
| `clientSnapshot[].vatNumber` | String |  | default null |
| `lineItems` | Array<subdoc> | yes |  |
| `lineItems[].lineType` | String |  | enum: catalog, custom, free_text, item; default custom |
| `lineItems[].productId` | ObjectId |  | ref CatalogueItem; default null |
| `lineItems[].productImageUrl` | String |  | default null |
| `lineItems[].name` | String | yes |  |
| `lineItems[].quantity` | Number | yes | default 1 |
| `lineItems[].unitPriceExcludingTax` | Number | yes |  |
| `lineItems[].baseUnitPriceExcludingTax` | Number | yes |  |
| `lineItems[].discountPercentage` | Number | yes | default 0 |
| `lineItems[].vatRate` | Number | yes |  |
| `lineItems[].totalExcludingTaxBeforeDiscount` | Number |  | default 0 |
| `lineItems[].discountAmountExcludingTax` | Number |  | default 0 |
| `lineItems[].totalExcludingTax` | Number | yes |  |
| `lineItems[].vatAmount` | Number |  | default 0 |
| `lineItems[].totalIncludingTax` | Number |  | default 0 |
| `lineItems[].kind` | String |  | enum: item, section, note, subtotal; default item |
| `lineItems[].number` | String |  | default null |
| `lineItems[].level` | Number |  | default 0 |
| `lineItems[].unit` | String |  | default null |
| `lineItems[].sourceRowId` | String |  | default null |
| `lineItems[]._id` | ObjectId |  |  |
| `totalExcludingTax` | Number | yes |  |
| `totalVat` | Number | yes |  |
| `totalIncludingTax` | Number | yes |  |
| `depositPercentage` | Number |  | default 100 |
| `depositAmount` | Number |  | default 0 |
| `notes` | String |  | default null |
| `companyId` | ObjectId | yes | ref Company; default null |
| `userId` | ObjectId | yes | ref User |
| `stripePaymentLinkId` | String |  | default null |
| `stripeDepositLinkId` | String |  | default null |
| `paymentToken` | String |  | default null |
| `paymentTokenExpiry` | Date |  | default null |
| `legalRecoveryCourtLocation` | String |  | enum: luxembourg, esch_sur_alzette, diekirch, null; default null |
| `reminderState` | Embedded |  | default null |
| `reminderState[].level` | Number |  | default 0 |
| `reminderState[].lastSentAt` | Date |  | default null |
| `reminderState[].nextScheduledAt` | Date |  | default null |
| `reminderState[].isPaused` | Boolean |  | default false |
| `reminderState[].lateFeeAmount` | Number |  | default 0 |
| `reminderState[].formalNoticeSentAt` | Date |  | default null |
| `reminderState[].formalNoticeDeadline` | Date |  | default null |
| `reminderState[].legalRecoveryInitiatedAt` | Date |  | default null |
| `reminderState[].legalRecoverySentToCourtAt` | Date |  | default null |
| `reminderState[].legalRecoveryRegisteredMailNumber` | String |  | default null |
| `reminderState[].legalRecoveryRegisteredMailDate` | Date |  | default null |
| `reminderState[].legalRecoveryClaimAmount` | Number |  | default null |
| `recurrence` | Embedded |  | default null |
| `recurrence[].isActive` | Boolean |  | default false |
| `recurrence[].frequency` | String |  | enum: monthly, quarterly, yearly, custom; default null |
| `recurrence[].customIntervalDays` | Number |  | default null |
| `recurrence[].nextOccurrenceAt` | Date |  | default null |
| `recurrence[].lastGeneratedAt` | Date |  | default null |
| `recurrence[].lastGeneratedInvoiceId` | ObjectId |  | ref Invoice; default null |
| `recurrence[].endDate` | Date |  | default null |
| `recurrence[].stoppedAt` | Date |  | default null |
| `recurrence[].stoppedReason` | String |  | default null |
| `recurrence[].autoGenerate` | Boolean |  | default false |
| `recurrence[].autoSend` | Boolean |  | default false |
| `recurrence[].template` | Embedded |  | default null |
| `recurrence[].template[].lineItems` | Array<subdoc> |  |  |
| `recurrence[].template[].lineItems[].lineType` | String |  | enum: catalog, custom, free_text, item; default custom |
| `recurrence[].template[].lineItems[].productId` | ObjectId |  | ref CatalogueItem; default null |
| `recurrence[].template[].lineItems[].productImageUrl` | String |  | default null |
| `recurrence[].template[].lineItems[].name` | String | yes |  |
| `recurrence[].template[].lineItems[].quantity` | Number | yes | default 1 |
| `recurrence[].template[].lineItems[].unitPriceExcludingTax` | Number | yes |  |
| `recurrence[].template[].lineItems[].baseUnitPriceExcludingTax` | Number | yes |  |
| `recurrence[].template[].lineItems[].discountPercentage` | Number | yes | default 0 |
| `recurrence[].template[].lineItems[].vatRate` | Number | yes |  |
| `recurrence[].template[].lineItems[].totalExcludingTaxBeforeDiscount` | Number |  | default 0 |
| `recurrence[].template[].lineItems[].discountAmountExcludingTax` | Number |  | default 0 |
| `recurrence[].template[].lineItems[].totalExcludingTax` | Number | yes |  |
| `recurrence[].template[].lineItems[].vatAmount` | Number |  | default 0 |
| `recurrence[].template[].lineItems[].totalIncludingTax` | Number |  | default 0 |
| `recurrence[].template[].lineItems[].kind` | String |  | enum: item, section, note, subtotal; default item |
| `recurrence[].template[].lineItems[].number` | String |  | default null |
| `recurrence[].template[].lineItems[].level` | Number |  | default 0 |
| `recurrence[].template[].lineItems[].unit` | String |  | default null |
| `recurrence[].template[].lineItems[].sourceRowId` | String |  | default null |
| `recurrence[].template[].lineItems[]._id` | ObjectId |  |  |
| `recurrence[].template[].totalExcludingTax` | Number |  | default null |
| `recurrence[].template[].totalVat` | Number |  | default null |
| `recurrence[].template[].totalIncludingTax` | Number |  | default null |
| `recurrence[].template[].depositPercentage` | Number |  | default null |
| `recurrence[].template[].notes` | String |  | default null |
| `ownerHasUnread` | Boolean |  | default true |
| `projectId` | ObjectId |  | ref Project; default null |
| `invoiceKind` | String |  | enum: standard, advance, progress, final, credit_note; default standard |
| `isTestDocument` | Boolean |  | default false |
| `progressLines` | Array<subdoc> |  |  |
| `progressLines[].workItemId` | ObjectId | yes | ref WorkItem |
| `progressLines[].number` | String |  | default null |
| `progressLines[].description` | String |  |  |
| `progressLines[].unit` | String |  | default null |
| `progressLines[].contractQuantity` | Number |  | default 0 |
| `progressLines[].unitPriceExclTax` | Number |  | default 0 |
| `progressLines[].vatRate` | Number |  | default 0 |
| `progressLines[].previousQuantity` | Number |  | default 0 |
| `progressLines[].cumulativeQuantity` | Number |  | default 0 |
| `progressLines[].thisQuantity` | Number |  | default 0 |
| `progressLines[].cumulativePercent` | Number |  | default 0 |
| `progressLines[].thisAmountExclTax` | Number |  | default 0 |
| `advanceRecovery` | Embedded |  | default null |
| `advanceRecovery[].amountExclTax` | Number |  | default 0 |
| `advanceRecovery[].vatByRate` | Array<subdoc> |  | default [] |
| `advanceRecovery[].vatByRate[].vatRate` | Number |  | default 0 |
| `advanceRecovery[].vatByRate[].amountExclTax` | Number |  | default 0 |
| `advanceRecovery[].vatByRate[].vatAmount` | Number |  | default 0 |
| `advanceSettings` | Embedded |  | default null |
| `advanceSettings[].mode` | String |  | enum: percent, fixed |
| `advanceSettings[].value` | Number |  | default null |
| `advanceSettings[].baseContractTotal` | Number |  | default null |
| `creditNoteOfInvoiceId` | ObjectId |  | ref Invoice; default null |
| `creditNoteReason` | String |  | default null |
| `creditedAmountExclTax` | Number |  | default 0 |
| `recipients` | Array |  |  |
| `sendHistory` | Array<subdoc> |  |  |
| `sendHistory[].sentAt` | Date | yes |  |
| `sendHistory[].sentBy` | ObjectId |  | ref User; default null |
| `sendHistory[].to` | Array |  | default [] |
| `sendHistory[].cc` | Array |  | default [] |
| `scheduleEntryId` | ObjectId |  | default null |
| `billingSnapshot` | Embedded |  | default null |
| `billingSnapshot[].projectNumber` | String |  | default null |
| `billingSnapshot[].projectName` | String |  | default null |
| `billingSnapshot[].sequence` | Number |  | default null |
| `billingSnapshot[].contractOriginal` | Number |  | default null |
| `billingSnapshot[].amendmentsTotal` | Number |  | default null |
| `billingSnapshot[].contractTotal` | Number |  | default null |
| `billingSnapshot[].invoicedToDate` | Number |  | default null |
| `billingSnapshot[].remainingToInvoice` | Number |  | default null |
| `billingSnapshot[].workBilled` | Number |  | default null |
| `billingSnapshot[].originalInvoiceNumber` | String |  | default null |
| `customFields` | Mixed |  | default (computed) |
| `workflowStep` | String |  | default null |
| `workflowHistory` | Array<subdoc> |  | default [] |
| `workflowHistory[].from` | String |  | default null |
| `workflowHistory[].to` | String | yes |  |
| `workflowHistory[].by` | ObjectId |  | ref User |
| `workflowHistory[].at` | Date |  | default (computed) |
| `workflowHistory[].comment` | String |  | default null |
| `_id` | ObjectId |  |  |
| `createdAt` | Date |  |  |
| `updatedAt` | Date |  |  |

Indexes declared by the schema (field-level `index: true` / `unique` included; `_id` not listed):
- `{"quoteId":1}`
- `{"accountantProcessed":1}`
- `{"clientId":1}`
- `{"companyId":1}`
- `{"userId":1}`
- `{"ownerHasUnread":1}`
- `{"companyId":1,"workflowStep":1,"updatedAt":-1}`
- `{"companyId":1,"projectId":1}`
- `{"companyId":1,"projectId":1,"invoiceKind":1,"date":1}`
- `{"companyId":1,"creditNoteOfInvoiceId":1}`
- `invoice_project_timeline` `{"companyId":1,"projectId":1,"date":-1,"_id":-1}`
- `{"companyId":1,"status":1,"dueDate":1}`
- `{"companyId":1,"date":1}`
- `{"userId":1,"createdAt":-1}`
- `{"userId":1,"status":1}`
- `{"userId":1,"quoteId":1}`
- `unique_company_invoice_number_v2` `{"companyId":1,"invoiceNumber":1}` {"unique":true}
- `{"companyId":1,"status":1,"createdAt":-1}`
- `{"companyId":1,"createdAt":-1}`
- `{"companyId":1,"invoiceNumberYear":-1,"invoiceNumberSequence":-1,"createdAt":-1}`
- `{"reminderState.nextScheduledAt":1}` {"sparse":true}
- `{"recurrence.nextOccurrenceAt":1}` {"sparse":true}
- `unique_invoice_payment_token` `{"paymentToken":1}` {"unique":true,"partialFilterExpression":{"paymentToken":{"$type":"string"}}}

#### InvoiceSchedule

Collection `invoiceschedules`.

| Field | Type | Required | Notes |
|---|---|---|---|
| `companyId` | ObjectId | yes | ref Company |
| `projectId` | ObjectId | yes | ref Project |
| `advanceRecoveryMode` | String |  | enum: prorata, final; default prorata |
| `entries` | Array<subdoc> |  | default [] |
| `entries[].type` | String | yes | enum: advance, progress, final, fixed |
| `entries[].mode` | String | yes | enum: percent, fixed, from_progress |
| `entries[].value` | Number |  | default null |
| `entries[].label` | String |  | default null |
| `entries[].plannedDate` | Date | yes |  |
| `entries[].status` | String |  | enum: planned, proposed, issued, skipped; default planned |
| `entries[].proposedAt` | Date |  | default null |
| `entries[].invoiceId` | ObjectId |  | ref Invoice; default null |
| `entries[].autoPropose` | Boolean |  | default true |
| `entries[]._id` | ObjectId |  |  |
| `updatedBy` | ObjectId |  | ref User; default null |
| `_id` | ObjectId |  |  |
| `createdAt` | Date |  |  |
| `updatedAt` | Date |  |  |

Indexes declared by the schema (field-level `index: true` / `unique` included; `_id` not listed):
- `{"companyId":1}`
- `invoice_schedule_company_project` `{"companyId":1,"projectId":1}` {"unique":true}
- `{"entries.status":1,"entries.plannedDate":1}`

#### Material

Collection `materials`.

| Field | Type | Required | Notes |
|---|---|---|---|
| `companyId` | ObjectId | yes | ref Company |
| `sku` | String |  | default null |
| `name` | String | yes |  |
| `description` | String |  | default null |
| `unit` | String | yes |  |
| `category` | String |  | default null |
| `catalogueItemId` | ObjectId |  | ref CatalogueItem; default null |
| `defaultSupplierId` | ObjectId |  | ref Supplier; default null |
| `purchasePriceExclTax` | Number |  | default 0 |
| `vatRate` | Number |  | default 17 |
| `reorderLevel` | Number |  | default 0 |
| `stockOnHand` | Number |  | default 0 |
| `stockReserved` | Number |  | default 0 |
| `externalRef.provider` | String |  | default null |
| `externalRef.id` | String |  | default null |
| `isActive` | Boolean |  | default true |
| `createdBy` | ObjectId |  | ref User; default null |
| `updatedBy` | ObjectId |  | ref User; default null |
| `deletedAt` | Date |  | default null |
| `_id` | ObjectId |  |  |
| `createdAt` | Date |  |  |
| `updatedAt` | Date |  |  |

Indexes declared by the schema (field-level `index: true` / `unique` included; `_id` not listed):
- `{"companyId":1}`
- `{"companyId":1,"name":1}`
- `material_company_sku` `{"companyId":1,"sku":1}` {"unique":true,"partialFilterExpression":{"sku":{"$type":"string"}}}
- `{"companyId":1,"isActive":1,"updatedAt":-1}`
- `material_list` `{"companyId":1,"name":1,"_id":1}`

#### MaterialRequirement

Collection `materialrequirements`.

| Field | Type | Required | Notes |
|---|---|---|---|
| `companyId` | ObjectId | yes | ref Company |
| `projectId` | ObjectId | yes | ref Project |
| `workItemId` | ObjectId |  | ref WorkItem; default null |
| `materialId` | ObjectId | yes | ref Material |
| `requiredQty` | Number | yes |  |
| `reservedQty` | Number |  | default 0 |
| `orderedQty` | Number |  | default 0 |
| `receivedQty` | Number |  | default 0 |
| `consumedQty` | Number |  | default 0 |
| `neededBy` | Date |  | default null |
| `status` | String |  | enum: open, partially_reserved, reserved, ordered, partially_received, available, consumed, cancelled; default open |
| `notes` | String |  | default null |
| `createdBy` | ObjectId | yes | ref User |
| `updatedBy` | ObjectId |  | ref User; default null |
| `deletedAt` | Date |  | default null |
| `_id` | ObjectId |  |  |
| `createdAt` | Date |  |  |
| `updatedAt` | Date |  |  |

Indexes declared by the schema (field-level `index: true` / `unique` included; `_id` not listed):
- `{"companyId":1}`
- `{"companyId":1,"projectId":1,"status":1}`
- `{"companyId":1,"materialId":1,"status":1}`
- `{"companyId":1,"neededBy":1,"status":1}`

#### ModuleDefinition

Collection `moduledefinitions`.

| Field | Type | Required | Notes |
|---|---|---|---|
| `key` | String | yes | unique |
| `name` | Embedded |  | default (computed) |
| `name[].en` | String |  |  |
| `name[].fr` | String |  |  |
| `description` | Embedded |  | default (computed) |
| `description[].en` | String |  |  |
| `description[].fr` | String |  |  |
| `category` | String | yes | enum: core, addon, premium |
| `moduleKeys` | Array |  | default [] |
| `dependsOn` | Array |  | default [] |
| `visibility` | String |  | enum: public, private, company_specific; default public |
| `allowedCompanyIds` | Array |  | default [] |
| `isActive` | Boolean |  | default true |
| `sortOrder` | Number |  | default 0 |
| `prices` | Embedded |  | default (computed) |
| `prices[].monthlyCents` | Number |  | default null |
| `prices[].yearlyCents` | Number |  | default null |
| `prices[].currency` | String |  | default EUR |
| `trialDays` | Number |  | default 0 |
| `quota.storageGb` | Number |  | default null |
| `quota.voiceMinutes` | Number |  | default null |
| `quota.videoMinutes` | Number |  | default null |
| `quota.aiTranscriptionMinutes` | Number |  | default null |
| `stripeProductId` | String |  | default null |
| `stripePriceIds` | Embedded |  | default (computed) |
| `stripePriceIds[].monthly` | String |  | default null |
| `stripePriceIds[].yearly` | String |  | default null |
| `priceHistory` | Array<subdoc> |  | default [] |
| `priceHistory[].monthlyCents` | Number |  | default null |
| `priceHistory[].yearlyCents` | Number |  | default null |
| `priceHistory[].changedAt` | Date | yes |  |
| `priceHistory[].changedBy` | ObjectId |  | default null |
| `metadata` | Map |  | default (computed) |
| `metadata.$*` | String |  |  |
| `_id` | ObjectId |  |  |
| `createdAt` | Date |  |  |
| `updatedAt` | Date |  |  |

Indexes declared by the schema (field-level `index: true` / `unique` included; `_id` not listed):
- `{"key":1}` {"unique":true}
- `{"isActive":1,"sortOrder":1}`

#### Note

Collection `notes`.

| Field | Type | Required | Notes |
|---|---|---|---|
| `companyId` | ObjectId | yes | ref Company; default null |
| `user` | ObjectId | yes | ref User |
| `title` | String | yes |  |
| `description` | String | yes |  |
| `linkedType` | String | yes | enum: client, supplier |
| `linkedId` | ObjectId | yes |  |
| `followUpDate` | Date |  | default null |
| `_id` | ObjectId |  |  |
| `createdAt` | Date |  |  |
| `updatedAt` | Date |  |  |

Indexes declared by the schema (field-level `index: true` / `unique` included; `_id` not listed):
- `{"companyId":1}`
- `{"user":1}`
- `{"user":1,"createdAt":-1}`
- `{"followUpDate":1}`
- `{"title":"text","description":"text"}`
- `{"companyId":1,"createdAt":-1}`

#### Notification

Collection `notifications`.

| Field | Type | Required | Notes |
|---|---|---|---|
| `companyId` | ObjectId | yes | ref Company; default null |
| `userId` | ObjectId | yes | ref User |
| `type` | String | yes | enum: reminder_sent, formal_notice_sent, recurrence_due, recurrence_generated, workflow_step_changed, workflow_automation, task_assigned, task_delegated, task_comment, task_due_soon, task_overdue, calendar_reminder, project_assigned, assignment_created, assignment_reminder, absence_requested, absence_reviewed, checklist_reminder, checklist_completed, absence_conflict, materials_available, delivery_risk, po_pending_approval, po_received, project_message, media_added, progress_recorded, amendment_reported, amendment_accepted, amendment_refused, invoice_proposal_ready, completion_signed, completion_refused, licence_changed, licence_renewal_reminder |
| `title` | String | yes |  |
| `message` | String | yes |  |
| `invoiceId` | ObjectId |  | ref Invoice; default null |
| `invoiceNumber` | String |  | default null |
| `isRead` | Boolean |  | default false |
| `link` | String |  | default null |
| `entityType` | String |  | default null |
| `entityId` | ObjectId |  | default null |
| `_id` | ObjectId |  |  |
| `createdAt` | Date |  |  |

Indexes declared by the schema (field-level `index: true` / `unique` included; `_id` not listed):
- `{"companyId":1}`
- `{"userId":1}`
- `{"userId":1,"isRead":1,"createdAt":-1}`

#### NotificationThrottle

Collection `notificationthrottles`.

| Field | Type | Required | Notes |
|---|---|---|---|
| `companyId` | ObjectId | yes | ref Company |
| `key` | String | yes |  |
| `lastSentAt` | Date | yes |  |
| `_id` | ObjectId |  |  |

Indexes declared by the schema (field-level `index: true` / `unique` included; `_id` not listed):
- `notification_throttle_key` `{"companyId":1,"key":1}` {"unique":true}

#### Payment

Collection `payments`.

| Field | Type | Required | Notes |
|---|---|---|---|
| `companyId` | ObjectId | yes | ref Company; default null |
| `userId` | ObjectId | yes | ref User |
| `invoiceId` | ObjectId | yes | ref Invoice |
| `stripePaymentId` | String | yes |  |
| `amount` | Number | yes |  |
| `currency` | String | yes | default eur |
| `type` | String | yes | enum: deposit, full, remaining_balance; default full |
| `status` | String | yes | enum: pending, succeeded, failed; default pending |
| `method` | String | yes |  |
| `source` | String | yes | enum: stripe, manual; default stripe |
| `paidAt` | Date |  | default null |
| `receiptSentAt` | Date |  | default null |
| `receiptDispatchingAt` | Date |  | default null |
| `_id` | ObjectId |  |  |
| `createdAt` | Date |  |  |
| `updatedAt` | Date |  |  |

Indexes declared by the schema (field-level `index: true` / `unique` included; `_id` not listed):
- `{"companyId":1}`
- `{"userId":1}`
- `{"source":1}`
- `payment_invoice_lookup` `{"invoiceId":1}`
- `unique_stripe_payment_id` `{"stripePaymentId":1}` {"unique":true}
- `{"userId":1,"createdAt":-1}`
- `{"companyId":1,"createdAt":-1}`

#### Plan

Collection `plans`.

| Field | Type | Required | Notes |
|---|---|---|---|
| `key` | String | yes | unique |
| `name` | Embedded |  | default (computed) |
| `name[].en` | String |  |  |
| `name[].fr` | String |  |  |
| `description` | Embedded |  | default (computed) |
| `description[].en` | String |  |  |
| `description[].fr` | String |  |  |
| `includedModuleKeys` | Array |  | default [] |
| `limits.maxUsers` | Number |  | default null |
| `limits.storageGb` | Number |  | default null |
| `prices` | Embedded |  | default (computed) |
| `prices[].monthlyCents` | Number |  | default null |
| `prices[].yearlyCents` | Number |  | default null |
| `prices[].currency` | String |  | default EUR |
| `trialDays` | Number |  | default 14 |
| `visibility` | String |  | enum: public, private, company_specific; default public |
| `allowedCompanyIds` | Array |  | default [] |
| `isActive` | Boolean |  | default true |
| `sortOrder` | Number |  | default 0 |
| `highlight` | Boolean |  | default false |
| `stripeProductId` | String |  | default null |
| `stripePriceIds` | Embedded |  | default (computed) |
| `stripePriceIds[].monthly` | String |  | default null |
| `stripePriceIds[].yearly` | String |  | default null |
| `priceHistory` | Array<subdoc> |  | default [] |
| `priceHistory[].monthlyCents` | Number |  | default null |
| `priceHistory[].yearlyCents` | Number |  | default null |
| `priceHistory[].changedAt` | Date | yes |  |
| `priceHistory[].changedBy` | ObjectId |  | default null |
| `metadata` | Map |  | default (computed) |
| `metadata.$*` | String |  |  |
| `_id` | ObjectId |  |  |
| `createdAt` | Date |  |  |
| `updatedAt` | Date |  |  |

Indexes declared by the schema (field-level `index: true` / `unique` included; `_id` not listed):
- `{"key":1}` {"unique":true}
- `{"isActive":1,"sortOrder":1}`

#### PlatformMetricSnapshot

Collection `platformmetricsnapshots`.

| Field | Type | Required | Notes |
|---|---|---|---|
| `day` | String | yes | unique |
| `mrrCents` | Number |  | default 0 |
| `payingCompanies` | Number |  | default 0 |
| `activeTrials` | Number |  | default 0 |
| `companies` | Number |  | default 0 |
| `_id` | ObjectId |  |  |
| `createdAt` | Date |  |  |
| `updatedAt` | Date |  |  |

Indexes declared by the schema (field-level `index: true` / `unique` included; `_id` not listed):
- `{"day":1}` {"unique":true}

#### PlatformSettings

Collection `platformsettings`.

| Field | Type | Required | Notes |
|---|---|---|---|
| `key` | String | yes | default default; unique |
| `registration.mode` | String |  | enum: automatic, approval, closed; default automatic |
| `registration.notifySuperAdmins` | Boolean |  | default true |
| `registration.notificationEmails` | Array |  | default [] |
| `trial.durationDays` | Number |  | default 14 |
| `trial.moduleKeys` | Array |  | default [] |
| `trial.maxUsers` | Number |  | default 3 |
| `trial.storageGb` | Number |  | default 1 |
| `trial.quotas` | Embedded |  | default (computed) |
| `trial.quotas[].customers` | Number |  | default 20 |
| `trial.quotas[].suppliers` | Number |  | default 10 |
| `trial.quotas[].quotes` | Number |  | default 5 |
| `trial.quotas[].invoices` | Number |  | default 5 |
| `trial.quotas[].projects` | Number |  | default 3 |
| `trial.quotas[].documents` | Number |  | default 25 |
| `trial.quotas[].ocrAnalyses` | Number |  | default 5 |
| `trial.quotas[].aiTenderImports` | Number |  | default 2 |
| `trial.quotas[].emails` | Number |  | default 20 |
| `trial.quotas[].aiCalls` | Number |  | default 30 |
| `trial.blockOnlinePayments` | Boolean |  | default true |
| `trial.blockSms` | Boolean |  | default true |
| `trial.reminderDaysBefore` | Array |  | default [7,3,1] |
| `trial.retentionDays` | Number |  | default 90 |
| `trial.deleteAfterRetention` | Boolean |  | default false |
| `updatedByAdminId` | ObjectId |  | default null |
| `_id` | ObjectId |  |  |
| `createdAt` | Date |  |  |
| `updatedAt` | Date |  |  |

Indexes declared by the schema (field-level `index: true` / `unique` included; `_id` not listed):
- `{"key":1}` {"unique":true}

#### ProgressEntry

Collection `progressentries`.

| Field | Type | Required | Notes |
|---|---|---|---|
| `companyId` | ObjectId | yes | ref Company |
| `projectId` | ObjectId | yes | ref Project |
| `workItemId` | ObjectId | yes | ref WorkItem |
| `mode` | String | yes | enum: percent, quantity |
| `inputValue` | Number | yes |  |
| `cumulativeQuantity` | Number | yes |  |
| `cumulativePercent` | Number | yes |  |
| `previousCumulativeQuantity` | Number | yes |  |
| `recordedAt` | Date |  | default (computed) |
| `recordedBy` | ObjectId | yes | ref User |
| `note` | String |  | default null |
| `mediaIds` | Array |  | default [] |
| `isCorrection` | Boolean |  | default false |
| `overrun` | Boolean |  | default false |
| `_id` | ObjectId |  |  |
| `createdAt` | Date |  |  |
| `updatedAt` | Date |  |  |

Indexes declared by the schema (field-level `index: true` / `unique` included; `_id` not listed):
- `{"companyId":1}`
- `{"companyId":1,"workItemId":1,"recordedAt":-1,"_id":-1}`
- `{"companyId":1,"projectId":1,"recordedAt":-1,"_id":-1}`

#### Project

Collection `projects`.

| Field | Type | Required | Notes |
|---|---|---|---|
| `companyId` | ObjectId | yes | ref Company |
| `number` | String | yes |  |
| `name` | String | yes |  |
| `description` | String |  | default null |
| `clientId` | ObjectId | yes | ref Client |
| `status` | String |  | enum: draft, planned, in_progress, on_hold, completed, cancelled; default draft |
| `workflowStep` | String |  | default null |
| `workflowHistory` | Array<subdoc> |  | default [] |
| `workflowHistory[].from` | String |  | default null |
| `workflowHistory[].to` | String | yes |  |
| `workflowHistory[].by` | ObjectId |  | ref User |
| `workflowHistory[].at` | Date |  | default (computed) |
| `workflowHistory[].comment` | String |  | default null |
| `siteAddress.street` | String |  | default null |
| `siteAddress.postalCode` | String |  | default null |
| `siteAddress.city` | String |  | default null |
| `siteAddress.country` | String |  | default LU |
| `siteAddress.notes` | String |  | default null |
| `startDate` | Date |  | default null |
| `endDate` | Date |  | default null |
| `supervisorId` | ObjectId |  | ref User; default null |
| `teamUserIds` | Array |  | default [] |
| `budget.amountExclTax` | Number |  | default null |
| `budget.hours` | Number |  | default null |
| `sourceQuoteId` | ObjectId |  | ref Quote; default null |
| `tenderDocumentId` | ObjectId |  | ref TenderDocument; default null |
| `materialsPlan` | Array<subdoc> |  | default [] |
| `materialsPlan[].description` | String |  |  |
| `materialsPlan[].unit` | String |  |  |
| `materialsPlan[].quantity` | Number |  |  |
| `materialsPlan[].note` | String |  |  |
| `equipmentPlan` | Array<subdoc> |  | default [] |
| `equipmentPlan[].description` | String |  |  |
| `equipmentPlan[].note` | String |  |  |
| `tags` | Array |  | default [] |
| `customFields` | Mixed |  | default (computed) |
| `color` | String |  | default null |
| `createdBy` | ObjectId | yes | ref User |
| `updatedBy` | ObjectId |  | ref User; default null |
| `completedAt` | Date |  | default null |
| `cancelledAt` | Date |  | default null |
| `deletedAt` | Date |  | default null |
| `_id` | ObjectId |  |  |
| `createdAt` | Date |  |  |
| `updatedAt` | Date |  |  |

Indexes declared by the schema (field-level `index: true` / `unique` included; `_id` not listed):
- `{"companyId":1}`
- `project_company_number` `{"companyId":1,"number":1}` {"unique":true}
- `{"companyId":1,"status":1,"updatedAt":-1}`
- `{"companyId":1,"clientId":1}`
- `{"companyId":1,"teamUserIds":1}`
- `{"companyId":1,"supervisorId":1}`
- `{"companyId":1,"startDate":1,"endDate":1}`
- `project_company_source_quote` `{"companyId":1,"sourceQuoteId":1}` {"unique":true,"partialFilterExpression":{"sourceQuoteId":{"$type":"objectId"}}}
- `{"companyId":1,"workflowStep":1,"updatedAt":-1}`

#### ProjectAssignment

Collection `projectassignments`.

| Field | Type | Required | Notes |
|---|---|---|---|
| `companyId` | ObjectId | yes | ref Company |
| `projectId` | ObjectId | yes | ref Project |
| `userId` | ObjectId | yes | ref User |
| `role` | String |  | enum: supervisor, worker; default worker |
| `startDate` | Date | yes |  |
| `endDate` | Date | yes |  |
| `startTime` | String |  | default null |
| `departureTime` | String |  | default null |
| `instructions` | String |  |  |
| `createdBy` | ObjectId | yes | ref User |
| `updatedBy` | ObjectId |  | ref User; default null |
| `deletedAt` | Date |  | default null |
| `_id` | ObjectId |  |  |
| `createdAt` | Date |  |  |
| `updatedAt` | Date |  |  |

Indexes declared by the schema (field-level `index: true` / `unique` included; `_id` not listed):
- `{"companyId":1}`
- `{"companyId":1,"userId":1,"startDate":1,"endDate":1}`
- `{"companyId":1,"projectId":1,"startDate":1}`

#### ProjectChecklist

Collection `projectchecklists`.

| Field | Type | Required | Notes |
|---|---|---|---|
| `companyId` | ObjectId | yes | ref Company |
| `projectId` | ObjectId | yes | ref Project |
| `date` | Date | yes |  |
| `templateId` | ObjectId |  | ref ChecklistTemplate; default null |
| `title` | String |  |  |
| `items` | Array<subdoc> |  | default [] |
| `items[].itemId` | String | yes |  |
| `items[].category` | String | yes | enum: materials, tools, machinery, safety, documents, instructions, other |
| `items[].label` | String | yes |  |
| `items[].required` | Boolean |  | default true |
| `items[].source` | String |  | enum: template, material_requirement, manual; default manual |
| `items[].sourceRefId` | ObjectId |  | default null |
| `items[].confirmed` | Boolean |  | default false |
| `items[].confirmedBy` | ObjectId |  | ref User; default null |
| `items[].confirmedAt` | Date |  | default null |
| `items[].note` | String |  |  |
| `items[].photoMediaId` | ObjectId |  | default null |
| `items[].photo` | Embedded |  | default null |
| `items[].photo[].storageKey` | String | yes |  |
| `items[].photo[].fileName` | String | yes |  |
| `items[].photo[].mimeType` | String | yes |  |
| `status` | String |  | enum: open, completed; default open |
| `completedAt` | Date |  | default null |
| `completedBy` | ObjectId |  | ref User; default null |
| `createdBy` | ObjectId |  | ref User; default null |
| `_id` | ObjectId |  |  |
| `createdAt` | Date |  |  |
| `updatedAt` | Date |  |  |

Indexes declared by the schema (field-level `index: true` / `unique` included; `_id` not listed):
- `{"companyId":1}`
- `project_checklist_company_project_day` `{"companyId":1,"projectId":1,"date":1}` {"unique":true}
- `{"companyId":1,"date":1,"status":1}`
- `project_checklist_photo_key` `{"companyId":1,"items.photo.storageKey":1}` {"partialFilterExpression":{"items.photo.storageKey":{"$exists":true}}}

#### ProjectMedia

Collection `projectmedias`.

| Field | Type | Required | Notes |
|---|---|---|---|
| `companyId` | ObjectId | yes | ref Company |
| `projectId` | ObjectId | yes | ref Project |
| `workItemId` | ObjectId |  | ref WorkItem; default null |
| `kind` | String | yes | enum: photo, video, document, comment |
| `phase` | String |  | enum: before, during, after; default during |
| `category` | String |  | enum: progress, defect, incident, unexpected, delivery, document, other; default progress |
| `title` | String |  | default null |
| `comment` | String |  | default null |
| `original.storageKey` | String |  | default null |
| `original.originalName` | String |  | default null |
| `original.mimeType` | String |  | default null |
| `original.sizeBytes` | Number |  | default null |
| `original.checksum` | String |  | default null |
| `original.width` | Number |  | default null |
| `original.height` | Number |  | default null |
| `thumbnail.storageKey` | String |  | default null |
| `thumbnail.width` | Number |  | default null |
| `thumbnail.height` | Number |  | default null |
| `display.storageKey` | String |  | default null |
| `processingStatus` | String |  | enum: pending, ready, failed; default pending |
| `processingError` | String |  | default null |
| `capturedAt` | Date |  | default null |
| `location.lat` | Number |  | default null |
| `location.lng` | Number |  | default null |
| `location.accuracyM` | Number |  | default null |
| `uploadedBy` | ObjectId | yes | ref User |
| `sharedExternally` | Boolean |  | default false |
| `linkedAmendmentId` | ObjectId |  | default null |
| `deletedAt` | Date |  | default null |
| `deletedBy` | ObjectId |  | ref User; default null |
| `_id` | ObjectId |  |  |
| `createdAt` | Date |  |  |
| `updatedAt` | Date |  |  |

Indexes declared by the schema (field-level `index: true` / `unique` included; `_id` not listed):
- `{"companyId":1}`
- `{"companyId":1,"projectId":1,"capturedAt":-1}`
- `{"companyId":1,"projectId":1,"phase":1,"category":1}`
- `{"companyId":1,"workItemId":1}`
- `project_media_captured` `{"companyId":1,"projectId":1,"capturedAt":-1,"_id":-1}`
- `project_media_original_key` `{"companyId":1,"original.storageKey":1}` {"unique":true,"partialFilterExpression":{"original.storageKey":{"$type":"string"}}}

#### ProjectMessage

Collection `projectmessages`.

| Field | Type | Required | Notes |
|---|---|---|---|
| `companyId` | ObjectId | yes | ref Company |
| `projectId` | ObjectId | yes | ref Project |
| `threadId` | ObjectId | yes | ref ProjectThread |
| `author.type` | String | yes | enum: user, external, system |
| `author.userId` | ObjectId |  | ref User; default null |
| `author.externalParticipantId` | ObjectId |  | ref ExternalParticipant; default null |
| `author.displayName` | String |  | default null |
| `kind` | String |  | enum: text, file, voice, video, system; default text |
| `body` | String |  |  |
| `attachments` | Array<subdoc> |  | default [] |
| `attachments[].storageKey` | String | yes |  |
| `attachments[].originalName` | String |  | default null |
| `attachments[].mimeType` | String |  | default null |
| `attachments[].sizeBytes` | Number |  | default null |
| `attachments[].durationSec` | Number |  | default null |
| `attachments[].thumbnailKey` | String |  | default null |
| `mediaIds` | Array |  |  |
| `transcript.text` | String |  | default null |
| `transcript.status` | String |  | enum: none, pending, ready, failed; default none |
| `transcript.language` | String |  | default null |
| `readBy` | Array<subdoc> |  | default [] |
| `readBy[].userId` | ObjectId |  | ref User; default null |
| `readBy[].externalParticipantId` | ObjectId |  | ref ExternalParticipant; default null |
| `readBy[].at` | Date |  | default (computed) |
| `editedAt` | Date |  | default null |
| `deletedAt` | Date |  | default null |
| `_id` | ObjectId |  |  |
| `createdAt` | Date |  |  |
| `updatedAt` | Date |  |  |

Indexes declared by the schema (field-level `index: true` / `unique` included; `_id` not listed):
- `{"companyId":1}`
- `{"companyId":1,"threadId":1,"createdAt":1}`
- `{"companyId":1,"projectId":1,"createdAt":-1}`
- `project_message_timeline` `{"companyId":1,"projectId":1,"createdAt":-1,"_id":-1}`
- `{"companyId":1,"threadId":1,"createdAt":-1,"_id":-1}`
- `project_message_attachment_key` `{"companyId":1,"attachments.storageKey":1}` {"unique":true,"partialFilterExpression":{"attachments.storageKey":{"$type":"string"}}}

#### ProjectThread

Collection `projectthreads`.

| Field | Type | Required | Notes |
|---|---|---|---|
| `companyId` | ObjectId | yes | ref Company |
| `projectId` | ObjectId | yes | ref Project |
| `title` | String | yes |  |
| `visibility` | String | yes | enum: internal, external |
| `memberUserIds` | Array |  |  |
| `externalParticipantIds` | Array |  |  |
| `lastMessageAt` | Date |  | default null |
| `archivedAt` | Date |  | default null |
| `createdBy` | ObjectId | yes | ref User |
| `_id` | ObjectId |  |  |
| `createdAt` | Date |  |  |
| `updatedAt` | Date |  |  |

Indexes declared by the schema (field-level `index: true` / `unique` included; `_id` not listed):
- `{"companyId":1}`
- `{"companyId":1,"projectId":1,"lastMessageAt":-1}`
- `{"companyId":1,"projectId":1,"lastMessageAt":-1,"_id":-1}`

#### PurchaseOrder

Collection `purchaseorders`.

| Field | Type | Required | Notes |
|---|---|---|---|
| `companyId` | ObjectId | yes | ref Company |
| `number` | String | yes |  |
| `supplierId` | ObjectId | yes | ref Supplier |
| `projectId` | ObjectId |  | ref Project; default null |
| `status` | String |  | enum: draft, pending_approval, approved, sent, partially_received, received, cancelled; default draft |
| `lines` | Array<subdoc> |  | default [] |
| `lines[].materialId` | ObjectId | yes | ref Material |
| `lines[].requirementId` | ObjectId |  | ref MaterialRequirement; default null |
| `lines[].description` | String |  |  |
| `lines[].unit` | String |  |  |
| `lines[].quantity` | Number | yes |  |
| `lines[].receivedQty` | Number |  | default 0 |
| `lines[].unitPriceExclTax` | Number |  | default 0 |
| `lines[].vatRate` | Number |  | default 17 |
| `lines[].totalExclTax` | Number |  | default 0 |
| `lines[].vatAmount` | Number |  | default 0 |
| `lines[].totalInclTax` | Number |  | default 0 |
| `lines[]._id` | ObjectId |  |  |
| `totalExclTax` | Number |  | default 0 |
| `totalVat` | Number |  | default 0 |
| `totalInclTax` | Number |  | default 0 |
| `expectedDeliveryDate` | Date |  | default null |
| `deliveryAddress` | String |  | default null |
| `notes` | String |  | default null |
| `requestedBy` | ObjectId |  | ref User; default null |
| `submittedBy` | ObjectId |  | ref User; default null |
| `submittedAt` | Date |  | default null |
| `approvedBy` | ObjectId |  | ref User; default null |
| `approvedAt` | Date |  | default null |
| `rejectedReason` | String |  | default null |
| `sentAt` | Date |  | default null |
| `sentTo` | Array |  | default [] |
| `pdfStorageKey` | String |  | default null |
| `receipts` | Array<subdoc> |  | default [] |
| `receipts[].receivedAt` | Date |  | default (computed) |
| `receipts[].receivedBy` | ObjectId | yes | ref User |
| `receipts[].note` | String |  | default null |
| `receipts[].deliveryNoteMediaId` | ObjectId |  | ref ProjectMedia; default null |
| `receipts[].lines` | Array<subdoc> |  |  |
| `receipts[].lines[].lineId` | ObjectId | yes |  |
| `receipts[].lines[].quantity` | Number | yes |  |
| `receipts[]._id` | ObjectId |  |  |
| `riskFlags` | Array |  | enum: overdue, short_delivery, needed_before_expected |
| `notifiedRiskFlags` | Array |  | enum: overdue, short_delivery, needed_before_expected |
| `cancelledAt` | Date |  | default null |
| `cancelReason` | String |  | default null |
| `createdBy` | ObjectId |  | ref User; default null |
| `updatedBy` | ObjectId |  | ref User; default null |
| `deletedAt` | Date |  | default null |
| `_id` | ObjectId |  |  |
| `createdAt` | Date |  |  |
| `updatedAt` | Date |  |  |

Indexes declared by the schema (field-level `index: true` / `unique` included; `_id` not listed):
- `{"companyId":1}`
- `{"companyId":1,"number":1}` {"unique":true}
- `{"companyId":1,"status":1,"expectedDeliveryDate":1}`
- `{"companyId":1,"supplierId":1,"createdAt":-1}`
- `{"companyId":1,"projectId":1}`
- `{"companyId":1,"createdAt":-1,"_id":-1}`

#### PushSubscription

Collection `pushsubscriptions`.

| Field | Type | Required | Notes |
|---|---|---|---|
| `companyId` | ObjectId | yes | ref Company |
| `userId` | ObjectId | yes | ref User |
| `endpoint` | String | yes |  |
| `keys.p256dh` | String | yes |  |
| `keys.auth` | String | yes |  |
| `userAgent` | String |  |  |
| `lastSuccessAt` | Date |  | default null |
| `failureCount` | Number |  | default 0 |
| `disabledAt` | Date |  | default null |
| `_id` | ObjectId |  |  |
| `createdAt` | Date |  |  |
| `updatedAt` | Date |  |  |

Indexes declared by the schema (field-level `index: true` / `unique` included; `_id` not listed):
- `{"companyId":1}`
- `{"userId":1}`
- `push_subscription_endpoint_user` `{"endpoint":1,"userId":1}` {"unique":true}
- `{"companyId":1,"userId":1}`

#### Quote

Collection `quotes`.

| Field | Type | Required | Notes |
|---|---|---|---|
| `companyId` | ObjectId | yes | ref Company; default null |
| `user` | ObjectId | yes | ref User |
| `quoteNumber` | String | yes |  |
| `quoteNumberYear` | Number |  | default null |
| `quoteNumberSequence` | Number |  | default null |
| `quoteNumberPattern` | String |  | default null |
| `date` | Date | yes | default (computed) |
| `status` | String | yes | enum: draft, sent, accepted, refused, rejected; default draft |
| `signedStatus` | String | yes | enum: not_signed, signed; default not_signed |
| `statusHistory` | Array<subdoc> |  | default [] |
| `statusHistory[].from` | String |  | enum: draft, sent, accepted, refused, rejected |
| `statusHistory[].to` | String | yes | enum: draft, sent, accepted, refused, rejected |
| `statusHistory[].changedAt` | Date |  | default (computed) |
| `clientId` | ObjectId | yes | ref Client |
| `clientSnapshot` | Embedded | yes |  |
| `clientSnapshot[].fullName` | String | yes |  |
| `clientSnapshot[].email` | String |  | default null |
| `clientSnapshot[].phone` | String |  | default null |
| `clientSnapshot[].address` | String |  | default null |
| `clientSnapshot[].addressDetails` | Embedded |  | default null |
| `clientSnapshot[].addressDetails[].streetNumber` | String |  | default null |
| `clientSnapshot[].addressDetails[].streetName` | String |  | default null |
| `clientSnapshot[].addressDetails[].postalCode` | String |  | default null |
| `clientSnapshot[].addressDetails[].city` | String |  | default null |
| `clientSnapshot[].addressDetails[].country` | String |  | default null |
| `clientSnapshot[].companyName` | String |  | default null |
| `clientSnapshot[].vatNumber` | String |  | default null |
| `lineItems` | Array<subdoc> | yes |  |
| `lineItems[].productId` | ObjectId |  | ref CatalogueItem; default null |
| `lineItems[].productImageUrl` | String |  | default null |
| `lineItems[].name` | String | yes |  |
| `lineItems[].quantity` | Number | yes | default 1 |
| `lineItems[].unitPriceExcludingTax` | Number | yes |  |
| `lineItems[].baseUnitPriceExcludingTax` | Number | yes |  |
| `lineItems[].discountPercentage` | Number | yes | default 0 |
| `lineItems[].vatRate` | Number | yes |  |
| `lineItems[].totalExcludingTaxBeforeDiscount` | Number |  | default 0 |
| `lineItems[].discountAmountExcludingTax` | Number |  | default 0 |
| `lineItems[].totalExcludingTax` | Number | yes |  |
| `lineItems[].vatAmount` | Number |  | default 0 |
| `lineItems[].totalIncludingTax` | Number |  | default 0 |
| `lineItems[].kind` | String |  | enum: item, section, note, subtotal; default item |
| `lineItems[].number` | String |  | default null |
| `lineItems[].level` | Number |  | default 0 |
| `lineItems[].unit` | String |  | default null |
| `lineItems[].sourceRowId` | String |  | default null |
| `lineItems[]._id` | ObjectId |  |  |
| `totalExcludingTax` | Number | yes |  |
| `totalExcludingTaxBeforeDiscount` | Number |  | default 0 |
| `totalDiscountExcludingTax` | Number |  | default 0 |
| `totalVat` | Number | yes |  |
| `totalIncludingTax` | Number | yes |  |
| `rejectionComment` | String |  | default null |
| `notes` | String |  | default null |
| `paymentTerms` | String |  | default null |
| `validityDays` | Number |  | default 30 |
| `subject` | String |  | default null |
| `signatureToken` | String |  | default null |
| `signatureTokenExpiry` | Date |  | default null |
| `signedAt` | Date |  | default null |
| `convertedToInvoice` | Boolean |  | default false |
| `invoiceId` | ObjectId |  | default null |
| `rejectionAcknowledgedAt` | Date |  | default null |
| `ownerHasUnread` | Boolean |  | default true |
| `rejectedSignToken` | String |  | default null |
| `adminReplyMessage` | String |  | default null |
| `conversationMessages` | Array<subdoc> |  | default [] |
| `conversationMessages[].role` | String | yes | enum: admin, client |
| `conversationMessages[].text` | String | yes |  |
| `conversationMessages[].sentAt` | Date |  | default (computed) |
| `quotepdfUrl` | String |  | default null |
| `invoicepdfUrl` | String |  | default null |
| `projectId` | ObjectId |  | ref Project; default null |
| `tenderDocumentId` | ObjectId |  | ref TenderDocument; default null |
| `customFields` | Mixed |  | default (computed) |
| `workflowStep` | String |  | default null |
| `workflowHistory` | Array<subdoc> |  | default [] |
| `workflowHistory[].from` | String |  | default null |
| `workflowHistory[].to` | String | yes |  |
| `workflowHistory[].by` | ObjectId |  | ref User |
| `workflowHistory[].at` | Date |  | default (computed) |
| `workflowHistory[].comment` | String |  | default null |
| `_id` | ObjectId |  |  |
| `createdAt` | Date |  |  |
| `updatedAt` | Date |  |  |

Indexes declared by the schema (field-level `index: true` / `unique` included; `_id` not listed):
- `{"companyId":1}`
- `{"user":1}`
- `{"signatureToken":1}`
- `{"ownerHasUnread":1}`
- `{"rejectedSignToken":1}`
- `{"companyId":1,"workflowStep":1,"updatedAt":-1}`
- `{"companyId":1,"projectId":1}`
- `{"user":1,"createdAt":-1}`
- `{"user":1,"status":1}`
- `{"user":1,"date":-1}`
- `unique_company_quote_number_v2` `{"companyId":1,"quoteNumber":1}` {"unique":true}
- `{"companyId":1,"status":1,"createdAt":-1}`
- `{"companyId":1,"status":1,"date":1}`
- `{"companyId":1,"createdAt":-1}`
- `quote_search_index` `{"quoteNumber":"text","clientSnapshot.fullName":"text"}`

#### QuoteSequence

Collection `quotesequences`.

| Field | Type | Required | Notes |
|---|---|---|---|
| `companyId` | ObjectId | yes | ref Company; default null |
| `user` | ObjectId | yes | ref User |
| `year` | Number | yes |  |
| `lastCounter` | Number | yes | default 0 |
| `_id` | ObjectId |  |  |
| `createdAt` | Date |  |  |
| `updatedAt` | Date |  |  |

Indexes declared by the schema (field-level `index: true` / `unique` included; `_id` not listed):
- `{"companyId":1}`
- `{"user":1}`
- `unique_user_quote_sequence_by_year` `{"user":1,"year":1}` {"unique":true}

#### QuoteSignature

Collection `quotesignatures`.

| Field | Type | Required | Notes |
|---|---|---|---|
| `quoteId` | ObjectId | yes | ref Quote |
| `companyId` | ObjectId | yes | ref Company; default null |
| `userId` | ObjectId | yes | ref User |
| `token` | String | yes | unique |
| `tokenExpiry` | Date | yes |  |
| `signatureDataUrl` | String | yes |  |
| `signedAt` | Date |  | default (computed) |
| `clientIp` | String |  | default null |
| `clientUserAgent` | String |  | default null |
| `isUsed` | Boolean |  | default false |
| `_id` | ObjectId |  |  |
| `createdAt` | Date |  |  |
| `updatedAt` | Date |  |  |

Indexes declared by the schema (field-level `index: true` / `unique` included; `_id` not listed):
- `{"quoteId":1}`
- `{"companyId":1}`
- `{"userId":1}`
- `{"token":1}` {"unique":true}
- `{"isUsed":1}`
- `{"quoteId":1,"userId":1,"createdAt":-1}`

#### ReminderLog

Collection `reminderlogs`.

| Field | Type | Required | Notes |
|---|---|---|---|
| `companyId` | ObjectId | yes | ref Company; default null |
| `userId` | ObjectId | yes | ref User |
| `invoiceId` | ObjectId | yes | ref Invoice |
| `level` | Number | yes | enum: 1, 2, 3, 4 |
| `channel` | String |  | enum: email, whatsapp; default email |
| `status` | String | yes | enum: sent, failed, skipped, paused, resumed |
| `skippedReason` | String |  | default null |
| `subject` | String |  |  |
| `bodyPreview` | String |  |  |
| `recipientEmail` | String |  |  |
| `lateFeeAmount` | Number |  | default 0 |
| `error` | String |  | default null |
| `sentAt` | Date | yes |  |
| `pdfAttached` | Boolean |  | default false |
| `_id` | ObjectId |  |  |
| `createdAt` | Date |  |  |
| `updatedAt` | Date |  |  |

Indexes declared by the schema (field-level `index: true` / `unique` included; `_id` not listed):
- `{"companyId":1}`
- `{"userId":1}`
- `{"invoiceId":1}`
- `{"userId":1,"invoiceId":1,"sentAt":-1}`

#### ReminderRule

Collection `reminderrules`.

| Field | Type | Required | Notes |
|---|---|---|---|
| `companyId` | ObjectId | yes | ref Company |
| `projectId` | ObjectId |  | ref Project; default null |
| `event` | String | yes | enum: assignment_start, assignment_departure, checklist_incomplete, task_due |
| `offsetsMinutes` | Array |  | default [120,60] |
| `channels` | Array |  | enum: push, email, sms; default ["push","email"] |
| `recipients` | String |  | enum: assignees, supervisor, managers; default assignees |
| `isActive` | Boolean |  | default true |
| `updatedBy` | ObjectId |  | ref User; default null |
| `_id` | ObjectId |  |  |
| `createdAt` | Date |  |  |
| `updatedAt` | Date |  |  |

Indexes declared by the schema (field-level `index: true` / `unique` included; `_id` not listed):
- `{"companyId":1}`
- `reminder_rule_company_project_event` `{"companyId":1,"projectId":1,"event":1}` {"unique":true}

#### ReminderSettings

Collection `remindersettings`.

| Field | Type | Required | Notes |
|---|---|---|---|
| `companyId` | ObjectId | yes | ref Company; default null |
| `userId` | ObjectId | yes | ref User; unique |
| `offsets` | Embedded |  | default (computed) |
| `offsets[].soft` | Number |  | default 7 |
| `offsets[].medium` | Number |  | default 15 |
| `offsets[].firm` | Number |  | default 30 |
| `offsets[].formalNotice` | Number |  | default 35 |
| `templates` | Embedded |  | default (computed) |
| `templates[].en` | Embedded | yes | default (computed) |
| `templates[].en[].soft` | Embedded | yes |  |
| `templates[].en[].soft[].subject` | String | yes |  |
| `templates[].en[].soft[].body` | String | yes |  |
| `templates[].en[].medium` | Embedded | yes |  |
| `templates[].en[].medium[].subject` | String | yes |  |
| `templates[].en[].medium[].body` | String | yes |  |
| `templates[].en[].firm` | Embedded | yes |  |
| `templates[].en[].firm[].subject` | String | yes |  |
| `templates[].en[].firm[].body` | String | yes |  |
| `templates[].en[].formalNotice` | Embedded | yes |  |
| `templates[].en[].formalNotice[].subject` | String | yes |  |
| `templates[].en[].formalNotice[].body` | String | yes |  |
| `templates[].fr` | Embedded | yes | default (computed) |
| `templates[].fr[].soft` | Embedded | yes |  |
| `templates[].fr[].soft[].subject` | String | yes |  |
| `templates[].fr[].soft[].body` | String | yes |  |
| `templates[].fr[].medium` | Embedded | yes |  |
| `templates[].fr[].medium[].subject` | String | yes |  |
| `templates[].fr[].medium[].body` | String | yes |  |
| `templates[].fr[].firm` | Embedded | yes |  |
| `templates[].fr[].firm[].subject` | String | yes |  |
| `templates[].fr[].firm[].body` | String | yes |  |
| `templates[].fr[].formalNotice` | Embedded | yes |  |
| `templates[].fr[].formalNotice[].subject` | String | yes |  |
| `templates[].fr[].formalNotice[].body` | String | yes |  |
| `messageLocale` | String |  | enum: auto, en, fr; default auto |
| `lateFee` | Embedded |  | default (computed) |
| `lateFee[].enabled` | Boolean |  | default false |
| `lateFee[].type` | String |  | enum: fixed, percentage; default percentage |
| `lateFee[].value` | Number |  | default 0 |
| `lateFee[].applyFrom` | String |  | enum: medium, firm, formalNotice; default formalNotice |
| `lateFee[].stages` | Embedded |  | default (computed) |
| `lateFee[].stages[].soft` | Embedded |  | default (computed) |
| `lateFee[].stages[].soft[].enabled` | Boolean |  | default false |
| `lateFee[].stages[].soft[].type` | String |  | enum: fixed, percentage; default percentage |
| `lateFee[].stages[].soft[].value` | Number |  | default 0 |
| `lateFee[].stages[].medium` | Embedded |  | default (computed) |
| `lateFee[].stages[].medium[].enabled` | Boolean |  | default false |
| `lateFee[].stages[].medium[].type` | String |  | enum: fixed, percentage; default percentage |
| `lateFee[].stages[].medium[].value` | Number |  | default 0 |
| `lateFee[].stages[].firm` | Embedded |  | default (computed) |
| `lateFee[].stages[].firm[].enabled` | Boolean |  | default false |
| `lateFee[].stages[].firm[].type` | String |  | enum: fixed, percentage; default percentage |
| `lateFee[].stages[].firm[].value` | Number |  | default 0 |
| `lateFee[].stages[].formalNotice` | Embedded |  | default (computed) |
| `lateFee[].stages[].formalNotice[].enabled` | Boolean |  | default false |
| `lateFee[].stages[].formalNotice[].type` | String |  | enum: fixed, percentage; default percentage |
| `lateFee[].stages[].formalNotice[].value` | Number |  | default 0 |
| `legalNotice` | Embedded |  | default (computed) |
| `legalNotice[].delayDays` | Number |  | enum: 8, 15; default 8 |
| `legalNotice[].includeInterestClause` | Boolean |  | default true |
| `legalNotice[].customFooter` | String |  | default null |
| `legalRecovery` | Embedded |  | default (computed) |
| `legalRecovery[].claimThresholdCents` | Number |  | default 1500000 |
| `legalRecovery[].jurisdiction` | String |  | enum: justice_of_peace; default justice_of_peace |
| `legalRecovery[].courtLocation` | String |  | enum: luxembourg, esch_sur_alzette, diekirch, null; default null |
| `legalRecovery[].courts` | Embedded |  | default (computed) |
| `legalRecovery[].courts[].luxembourg` | Embedded |  | default (computed) |
| `legalRecovery[].courts[].luxembourg[].courtName` | String |  | default null |
| `legalRecovery[].courts[].luxembourg[].courtAddress` | String |  | default null |
| `legalRecovery[].courts[].luxembourg[].courtCity` | String |  | default null |
| `legalRecovery[].courts[].luxembourg[].creditorProfession` | String |  | default null |
| `legalRecovery[].courts[].luxembourg[].elisantDomicile` | String |  | default null |
| `legalRecovery[].courts[].luxembourg[].representativeName` | String |  | default null |
| `legalRecovery[].courts[].luxembourg[].representativeTitle` | String |  | default null |
| `legalRecovery[].courts[].luxembourg[].additionalNotes` | String |  | default null |
| `legalRecovery[].courts[].esch_sur_alzette` | Embedded |  | default (computed) |
| `legalRecovery[].courts[].esch_sur_alzette[].courtName` | String |  | default null |
| `legalRecovery[].courts[].esch_sur_alzette[].courtAddress` | String |  | default null |
| `legalRecovery[].courts[].esch_sur_alzette[].courtCity` | String |  | default null |
| `legalRecovery[].courts[].esch_sur_alzette[].creditorProfession` | String |  | default null |
| `legalRecovery[].courts[].esch_sur_alzette[].elisantDomicile` | String |  | default null |
| `legalRecovery[].courts[].esch_sur_alzette[].representativeName` | String |  | default null |
| `legalRecovery[].courts[].esch_sur_alzette[].representativeTitle` | String |  | default null |
| `legalRecovery[].courts[].esch_sur_alzette[].additionalNotes` | String |  | default null |
| `legalRecovery[].courts[].diekirch` | Embedded |  | default (computed) |
| `legalRecovery[].courts[].diekirch[].courtName` | String |  | default null |
| `legalRecovery[].courts[].diekirch[].courtAddress` | String |  | default null |
| `legalRecovery[].courts[].diekirch[].courtCity` | String |  | default null |
| `legalRecovery[].courts[].diekirch[].creditorProfession` | String |  | default null |
| `legalRecovery[].courts[].diekirch[].elisantDomicile` | String |  | default null |
| `legalRecovery[].courts[].diekirch[].representativeName` | String |  | default null |
| `legalRecovery[].courts[].diekirch[].representativeTitle` | String |  | default null |
| `legalRecovery[].courts[].diekirch[].additionalNotes` | String |  | default null |
| `legalRecovery[].courtName` | String |  | default null |
| `legalRecovery[].courtAddress` | String |  | default null |
| `legalRecovery[].courtCity` | String |  | default null |
| `legalRecovery[].creditorProfession` | String |  | default null |
| `legalRecovery[].elisantDomicile` | String |  | default null |
| `legalRecovery[].representativeName` | String |  | default null |
| `legalRecovery[].representativeTitle` | String |  | default null |
| `legalRecovery[].additionalNotes` | String |  | default null |
| `channels` | Embedded |  | default (computed) |
| `channels[].email` | Embedded |  | default (computed) |
| `channels[].email[].enabled` | Boolean |  | default true |
| `channels[].whatsapp` | Embedded |  | default (computed) |
| `channels[].whatsapp[].enabled` | Boolean |  | default false |
| `channels[].whatsapp[].provider` | String |  | default null |
| `_id` | ObjectId |  |  |
| `createdAt` | Date |  |  |
| `updatedAt` | Date |  |  |

Indexes declared by the schema (field-level `index: true` / `unique` included; `_id` not listed):
- `{"companyId":1}`
- `{"userId":1}` {"unique":true}

#### RoleMatrix

Collection `rolematrixes`.

| Field | Type | Required | Notes |
|---|---|---|---|
| `companyId` | ObjectId | yes | ref Company |
| `role` | String | yes |  |
| `moduleKey` | String | yes |  |
| `permissions` | Embedded |  | default (computed) |
| `permissions[].canView` | Boolean |  | default false |
| `permissions[].canCreate` | Boolean |  | default false |
| `permissions[].canEdit` | Boolean |  | default false |
| `permissions[].canDelete` | Boolean |  | default false |
| `permissions[].canExport` | Boolean |  | default false |
| `permissions[].canManage` | Boolean |  | default false |
| `updatedBy` | ObjectId | yes | ref User |
| `_id` | ObjectId |  |  |
| `createdAt` | Date |  |  |
| `updatedAt` | Date |  |  |

Indexes declared by the schema (field-level `index: true` / `unique` included; `_id` not listed):
- `{"companyId":1}`
- `{"role":1}`
- `{"moduleKey":1}`
- `{"companyId":1,"role":1,"moduleKey":1}` {"unique":true}

#### ScheduledNotification

Collection `schedulednotifications`.

| Field | Type | Required | Notes |
|---|---|---|---|
| `companyId` | ObjectId | yes | ref Company |
| `userId` | ObjectId | yes | ref User |
| `channel` | String | yes | enum: push, email, sms, in_app |
| `sendAt` | Date | yes |  |
| `status` | String |  | enum: pending, sending, sent, failed, cancelled; default pending |
| `dedupeKey` | String | yes |  |
| `payload.title` | String |  |  |
| `payload.body` | String |  |  |
| `payload.url` | String |  | default /field |
| `payload.tag` | String |  | default null |
| `sourceType` | String |  | default null |
| `sourceId` | ObjectId |  | default null |
| `event` | String |  | enum: assignment_start, assignment_departure, checklist_incomplete, task_due, null; default null |
| `day` | String |  | default null |
| `offsetMinutes` | Number |  | default null |
| `attempts` | Number |  | default 0 |
| `lastError` | String |  | default null |
| `claimedAt` | Date |  | default null |
| `sentAt` | Date |  | default null |
| `_id` | ObjectId |  |  |
| `createdAt` | Date |  |  |
| `updatedAt` | Date |  |  |

Indexes declared by the schema (field-level `index: true` / `unique` included; `_id` not listed):
- `{"companyId":1}`
- `{"status":1,"sendAt":1}`
- `scheduled_notification_company_dedupe` `{"companyId":1,"dedupeKey":1}` {"unique":true}
- `{"companyId":1,"sourceType":1,"sourceId":1,"status":1}`

#### ShareLink

Collection `sharelinks`.

| Field | Type | Required | Notes |
|---|---|---|---|
| `companyId` | ObjectId | yes | ref Company |
| `resourceType` | String | yes | enum: document_version, quote_pdf, invoice_pdf |
| `resourceId` | ObjectId | yes |  |
| `documentVersionId` | ObjectId |  | default null |
| `tokenHash` | String | yes | unique |
| `expiresAt` | Date | yes |  |
| `revokedAt` | Date |  | default null |
| `revokedBy` | ObjectId |  | ref User; default null |
| `maxDownloads` | Number |  | default null |
| `downloadCount` | Number |  | default 0 |
| `lastAccessAt` | Date |  | default null |
| `createdBy` | ObjectId | yes | ref User |
| `recipientNote` | String |  | default null |
| `_id` | ObjectId |  |  |
| `createdAt` | Date |  |  |
| `updatedAt` | Date |  |  |

Indexes declared by the schema (field-level `index: true` / `unique` included; `_id` not listed):
- `{"companyId":1}`
- `{"tokenHash":1}` {"unique":true}
- `{"companyId":1,"resourceType":1,"resourceId":1}`

#### StockMovement

Collection `stockmovements`.

| Field | Type | Required | Notes |
|---|---|---|---|
| `companyId` | ObjectId | yes | ref Company |
| `materialId` | ObjectId | yes | ref Material |
| `type` | String | yes | enum: receipt, reservation, release, consumption, adjustment, return |
| `quantity` | Number | yes |  |
| `projectId` | ObjectId |  | ref Project; default null |
| `requirementId` | ObjectId |  | ref MaterialRequirement; default null |
| `purchaseOrderId` | ObjectId |  | ref PurchaseOrder; default null |
| `purchaseOrderLineId` | ObjectId |  | default null |
| `unitCostExclTax` | Number |  | default null |
| `note` | String |  | default null |
| `performedBy` | ObjectId | yes | ref User |
| `occurredAt` | Date |  | default (computed) |
| `idempotencyKey` | String |  | default null |
| `fromReservedQty` | Number |  | default 0 |
| `mediaId` | ObjectId |  | ref ProjectMedia; default null |
| `_id` | ObjectId |  |  |
| `createdAt` | Date |  |  |
| `updatedAt` | Date |  |  |

Indexes declared by the schema (field-level `index: true` / `unique` included; `_id` not listed):
- `{"companyId":1}`
- `{"companyId":1,"materialId":1,"occurredAt":-1}`
- `{"companyId":1,"projectId":1,"type":1}`
- `stock_movement_material_history` `{"companyId":1,"materialId":1,"occurredAt":-1,"_id":-1}`
- `stock_movement_project_timeline` `{"companyId":1,"projectId":1,"occurredAt":-1,"_id":-1}`
- `stock_movement_idempotency` `{"companyId":1,"idempotencyKey":1}` {"unique":true,"partialFilterExpression":{"idempotencyKey":{"$type":"string"}}}

#### StripeConnect

Collection `stripeconnects`.

| Field | Type | Required | Notes |
|---|---|---|---|
| `companyId` | ObjectId | yes | ref Company; default null |
| `userId` | ObjectId | yes | ref User; unique |
| `stripeAccountId` | String | yes |  |
| `chargesEnabled` | Boolean |  | default false |
| `payoutsEnabled` | Boolean |  | default false |
| `onboardingComplete` | Boolean |  | default false |
| `connectedAt` | Date |  | default (computed) |
| `_id` | ObjectId |  |  |
| `createdAt` | Date |  |  |
| `updatedAt` | Date |  |  |

Indexes declared by the schema (field-level `index: true` / `unique` included; `_id` not listed):
- `{"companyId":1}`
- `{"userId":1}` {"unique":true}
- `unique_stripe_account_id` `{"stripeAccountId":1}` {"unique":true}

#### Supplier

Collection `suppliers`.

| Field | Type | Required | Notes |
|---|---|---|---|
| `companyId` | ObjectId | yes | ref Company; default null |
| `user` | ObjectId | yes | ref User |
| `fullName` | String | yes |  |
| `contactName` | String |  | default null |
| `category` | String |  | enum: materials, logistics, services, technology, other; default other |
| `email` | String |  | default null |
| `phone` | String |  | default null |
| `streetNumber` | String |  | default null |
| `streetName` | String |  | default null |
| `address` | String |  | default null |
| `postalCode` | String |  | default null |
| `city` | String |  | default null |
| `country` | String |  | default null |
| `companyName` | String |  | default null |
| `vatNumber` | String |  | default null |
| `iban` | String |  | default null |
| `notes` | String |  | default null |
| `tags` | Array |  | enum: important, pending, partner; default [] |
| `customFields` | Mixed |  | default (computed) |
| `workflowStep` | String |  | default null |
| `workflowHistory` | Array<subdoc> |  | default [] |
| `workflowHistory[].from` | String |  | default null |
| `workflowHistory[].to` | String | yes |  |
| `workflowHistory[].by` | ObjectId |  | ref User |
| `workflowHistory[].at` | Date |  | default (computed) |
| `workflowHistory[].comment` | String |  | default null |
| `_id` | ObjectId |  |  |
| `createdAt` | Date |  |  |
| `updatedAt` | Date |  |  |

Indexes declared by the schema (field-level `index: true` / `unique` included; `_id` not listed):
- `{"companyId":1}`
- `{"user":1}`
- `{"category":1}`
- `{"companyId":1,"workflowStep":1,"updatedAt":-1}`
- `{"fullName":"text","contactName":"text","email":"text","phone":"text","companyName":"text","city":"text","country":"text"}`
- `{"user":1,"createdAt":-1}`
- `{"user":1,"category":1,"createdAt":-1}`
- `{"user":1,"tags":1,"createdAt":-1}`
- `{"companyId":1,"createdAt":-1}`

#### Task

Collection `tasks`.

| Field | Type | Required | Notes |
|---|---|---|---|
| `companyId` | ObjectId | yes | ref Company |
| `projectId` | ObjectId |  | ref Project; default null |
| `relatedType` | String |  | enum: client, supplier, quote, invoice, project, expense, task, null; default null |
| `relatedId` | ObjectId |  | default null |
| `title` | String | yes |  |
| `description` | String |  | default null |
| `status` | String |  | enum: todo, in_progress, blocked, done, cancelled; default todo |
| `priority` | String |  | enum: low, normal, high, urgent; default normal |
| `assigneeId` | ObjectId |  | ref User; default null |
| `delegation` | Array<subdoc> |  | default [] |
| `delegation[].fromUserId` | ObjectId |  | ref User; default null |
| `delegation[].toUserId` | ObjectId | yes | ref User |
| `delegation[].byUserId` | ObjectId |  | ref User; default null |
| `delegation[].at` | Date |  | default (computed) |
| `delegation[].note` | String |  | default null |
| `dueDate` | Date |  | default null |
| `startDate` | Date |  | default null |
| `completedAt` | Date |  | default null |
| `comments` | Array<subdoc> |  | default [] |
| `comments[].authorId` | ObjectId | yes | ref User |
| `comments[].body` | String | yes |  |
| `comments[].createdAt` | Date |  | default (computed) |
| `comments[].editedAt` | Date |  | default null |
| `comments[].deletedAt` | Date |  | default null |
| `comments[]._id` | ObjectId |  |  |
| `checklist` | Array<subdoc> |  | default [] |
| `checklist[].label` | String | yes |  |
| `checklist[].done` | Boolean |  | default false |
| `checklist[]._id` | ObjectId |  |  |
| `workflowStep` | String |  | default null |
| `workflowHistory` | Array<subdoc> |  | default [] |
| `workflowHistory[].from` | String |  | default null |
| `workflowHistory[].to` | String | yes |  |
| `workflowHistory[].by` | ObjectId |  | ref User |
| `workflowHistory[].at` | Date |  | default (computed) |
| `workflowHistory[].comment` | String |  | default null |
| `customFields` | Mixed |  | default (computed) |
| `source` | String |  | enum: manual, workflow; default manual |
| `dueSoonNotifiedAt` | Date |  | default null |
| `overdueNotifiedOn` | String |  | default null |
| `createdBy` | ObjectId | yes | ref User |
| `updatedBy` | ObjectId |  | ref User; default null |
| `deletedAt` | Date |  | default null |
| `_id` | ObjectId |  |  |
| `createdAt` | Date |  |  |
| `updatedAt` | Date |  |  |

Indexes declared by the schema (field-level `index: true` / `unique` included; `_id` not listed):
- `{"companyId":1}`
- `{"companyId":1,"assigneeId":1,"status":1,"dueDate":1}`
- `{"companyId":1,"projectId":1,"status":1}`
- `{"companyId":1,"dueDate":1,"status":1}`
- `{"companyId":1,"relatedType":1,"relatedId":1}`
- `{"companyId":1,"createdBy":1,"updatedAt":-1}`
- `{"companyId":1,"workflowStep":1,"updatedAt":-1}`

#### TenderDocument

Collection `tenderdocuments`.

| Field | Type | Required | Notes |
|---|---|---|---|
| `companyId` | ObjectId | yes | ref Company |
| `projectId` | ObjectId |  | ref Project; default null |
| `clientId` | ObjectId |  | ref Client; default null |
| `title` | String | yes |  |
| `original.storageKey` | String | yes |  |
| `original.fileName` | String | yes |  |
| `original.mimeType` | String | yes |  |
| `original.sizeBytes` | Number | yes |  |
| `original.sha256` | String | yes |  |
| `original.pageCount` | Number |  | default null |
| `sourceType` | String | yes | enum: xlsx, csv, docx, pdf_text, pdf_scan, image |
| `status` | String |  | enum: uploaded, queued, extracting, review, validated, failed, archived; default uploaded |
| `extraction.method` | Array |  | default [] |
| `extraction.startedAt` | Date |  |  |
| `extraction.finishedAt` | Date |  |  |
| `extraction.durationMs` | Number |  |  |
| `extraction.ocrMeanConfidence` | Number |  | default null |
| `extraction.aiModel` | String |  | default null |
| `extraction.error` | String |  | default null |
| `extraction.attempts` | Number |  | default 0 |
| `extraction.columnMap` | Mixed |  | default null |
| `extraction.progress` | Number |  | default 0 |
| `extraction.removedHeaders` | Array |  | default [] |
| `rows` | Array<subdoc> |  | default [] |
| `rows[].rowId` | String | yes |  |
| `rows[].order` | Number | yes |  |
| `rows[].originalOrder` | Number | yes |  |
| `rows[].kind` | String | yes | enum: section, item, note, subtotal |
| `rows[].number` | String |  | default null |
| `rows[].level` | Number |  | default 0 |
| `rows[].parentRowId` | String |  | default null |
| `rows[].description` | String | yes |  |
| `rows[].unit` | String |  | default null |
| `rows[].unitNormalized` | String |  | default null |
| `rows[].quantity` | Number |  | default null |
| `rows[].unitPriceExcludingTax` | Number |  | default null |
| `rows[].vatRate` | Number |  | default null |
| `rows[].sourceRef.page` | Number |  | default null |
| `rows[].sourceRef.sheet` | String |  | default null |
| `rows[].sourceRef.cell` | String |  | default null |
| `rows[].sourceRef.line` | Number |  | default null |
| `rows[].sourceRef.bbox` | Array |  |  |
| `rows[].confidence` | Number |  | default 1 |
| `rows[].issues` | Array |  | default [] |
| `rows[].editedByUser` | Boolean |  | default false |
| `rows[].hidden` | Boolean |  | default false |
| `rowsOriginal` | Array<subdoc> |  | default [] |
| `rowsOriginal[].rowId` | String | yes |  |
| `rowsOriginal[].order` | Number | yes |  |
| `rowsOriginal[].originalOrder` | Number | yes |  |
| `rowsOriginal[].kind` | String | yes | enum: section, item, note, subtotal |
| `rowsOriginal[].number` | String |  | default null |
| `rowsOriginal[].level` | Number |  | default 0 |
| `rowsOriginal[].parentRowId` | String |  | default null |
| `rowsOriginal[].description` | String | yes |  |
| `rowsOriginal[].unit` | String |  | default null |
| `rowsOriginal[].unitNormalized` | String |  | default null |
| `rowsOriginal[].quantity` | Number |  | default null |
| `rowsOriginal[].unitPriceExcludingTax` | Number |  | default null |
| `rowsOriginal[].vatRate` | Number |  | default null |
| `rowsOriginal[].sourceRef.page` | Number |  | default null |
| `rowsOriginal[].sourceRef.sheet` | String |  | default null |
| `rowsOriginal[].sourceRef.cell` | String |  | default null |
| `rowsOriginal[].sourceRef.line` | Number |  | default null |
| `rowsOriginal[].sourceRef.bbox` | Array |  |  |
| `rowsOriginal[].confidence` | Number |  | default 1 |
| `rowsOriginal[].issues` | Array |  | default [] |
| `rowsOriginal[].editedByUser` | Boolean |  | default false |
| `rowsOriginal[].hidden` | Boolean |  | default false |
| `stats.rowCount` | Number |  |  |
| `stats.itemCount` | Number |  |  |
| `stats.sectionCount` | Number |  |  |
| `stats.issueCount` | Number |  |  |
| `quoteId` | ObjectId |  | ref Quote; default null |
| `validatedAt` | Date |  | default null |
| `validatedBy` | ObjectId |  | ref User; default null |
| `createdBy` | ObjectId | yes | ref User |
| `deletedAt` | Date |  | default null |
| `_id` | ObjectId |  |  |
| `createdAt` | Date |  |  |
| `updatedAt` | Date |  |  |

Indexes declared by the schema (field-level `index: true` / `unique` included; `_id` not listed):
- `{"companyId":1}`
- `{"status":1}`
- `{"companyId":1,"status":1,"createdAt":-1,"_id":-1}`
- `{"companyId":1,"projectId":1}`
- `{"companyId":1,"original.sha256":1}`
- `{"companyId":1,"createdAt":-1,"_id":-1}`
- `{"companyId":1,"clientId":1,"createdAt":-1,"_id":-1}`

#### Ticket

Collection `tickets`.

| Field | Type | Required | Notes |
|---|---|---|---|
| `companyId` | ObjectId | yes | ref Company |
| `title` | String | yes |  |
| `type` | String | yes | enum: accounting, validation, document, dispute; default document |
| `status` | String | yes | enum: open, waiting, replied, resolved, archived; default open |
| `createdBy` | ObjectId | yes | ref User |
| `assignedTo` | Array |  | default [] |
| `linkedType` | String |  | enum: expense, invoice, supplier, client; default null |
| `linkedId` | ObjectId |  | default null |
| `unreadBy` | Array |  | default [] |
| `resolvedAt` | Date |  | default null |
| `archivedAt` | Date |  | default null |
| `_id` | ObjectId |  |  |
| `createdAt` | Date |  |  |
| `updatedAt` | Date |  |  |

Indexes declared by the schema (field-level `index: true` / `unique` included; `_id` not listed):
- `{"companyId":1}`
- `{"type":1}`
- `{"status":1}`
- `{"createdBy":1}`
- `{"assignedTo":1}`
- `{"linkedType":1}`
- `{"linkedId":1}`
- `{"unreadBy":1}`
- `{"resolvedAt":1}`
- `{"archivedAt":1}`
- `{"companyId":1,"status":1,"updatedAt":-1}`
- `{"companyId":1,"assignedTo":1,"status":1,"updatedAt":-1}`
- `{"companyId":1,"linkedType":1,"linkedId":1,"updatedAt":-1}`
- `{"companyId":1,"updatedAt":-1}`

#### TicketAttachment

Collection `ticketattachments`.

| Field | Type | Required | Notes |
|---|---|---|---|
| `companyId` | ObjectId | yes | ref Company |
| `ticketId` | ObjectId | yes | ref Ticket |
| `messageId` | ObjectId |  | ref TicketMessage; default null |
| `uploadedBy` | ObjectId | yes | ref User |
| `originalName` | String | yes |  |
| `displayName` | String | yes |  |
| `mimeType` | String | yes |  |
| `extension` | String | yes |  |
| `sizeBytes` | Number | yes |  |
| `storageKey` | String | yes |  |
| `url` | String | yes |  |
| `checksum` | String |  | default null |
| `_id` | ObjectId |  |  |
| `createdAt` | Date |  |  |

Indexes declared by the schema (field-level `index: true` / `unique` included; `_id` not listed):
- `{"companyId":1}`
- `{"ticketId":1}`
- `{"messageId":1}`
- `{"uploadedBy":1}`
- `{"companyId":1,"ticketId":1,"createdAt":-1}`
- `{"companyId":1,"messageId":1,"createdAt":-1}`

#### TicketMessage

Collection `ticketmessages`.

| Field | Type | Required | Notes |
|---|---|---|---|
| `companyId` | ObjectId | yes | ref Company |
| `ticketId` | ObjectId | yes | ref Ticket |
| `authorId` | ObjectId | yes | ref User |
| `body` | String |  |  |
| `attachmentIds` | Array |  | default [] |
| `_id` | ObjectId |  |  |
| `createdAt` | Date |  |  |

Indexes declared by the schema (field-level `index: true` / `unique` included; `_id` not listed):
- `{"companyId":1}`
- `{"ticketId":1}`
- `{"authorId":1}`
- `{"companyId":1,"ticketId":1,"createdAt":1}`
- `{"ticketId":1,"createdAt":1}`

#### TimeEntry

Collection `timeentries`.

| Field | Type | Required | Notes |
|---|---|---|---|
| `companyId` | ObjectId | yes | ref Company |
| `projectId` | ObjectId | yes | ref Project |
| `taskId` | ObjectId |  | ref Task; default null |
| `userId` | ObjectId | yes | ref User |
| `date` | Date | yes |  |
| `hours` | Number | yes |  |
| `note` | String |  | default null |
| `billable` | Boolean |  | default true |
| `costRateSnapshot` | Number |  | default null |
| `createdBy` | ObjectId | yes | ref User |
| `updatedBy` | ObjectId |  | ref User; default null |
| `deletedAt` | Date |  | default null |
| `_id` | ObjectId |  |  |
| `createdAt` | Date |  |  |
| `updatedAt` | Date |  |  |

Indexes declared by the schema (field-level `index: true` / `unique` included; `_id` not listed):
- `{"companyId":1}`
- `{"companyId":1,"projectId":1,"date":-1}`
- `{"companyId":1,"userId":1,"date":-1}`

#### TrialUsage

Collection `trialusages`.

| Field | Type | Required | Notes |
|---|---|---|---|
| `companyId` | ObjectId | yes | ref Company |
| `metric` | String | yes |  |
| `key` | String | yes |  |
| `_id` | ObjectId |  |  |
| `createdAt` | Date |  |  |

Indexes declared by the schema (field-level `index: true` / `unique` included; `_id` not listed):
- `{"companyId":1,"metric":1,"key":1}` {"unique":true}

#### UsageCounter

Collection `usagecounters`.

| Field | Type | Required | Notes |
|---|---|---|---|
| `companyId` | ObjectId | yes | ref Company |
| `period` | String | yes |  |
| `metric` | String | yes | enum: ocrAnalyses, aiCalls, aiTenderImports, emails, documents |
| `count` | Number |  | default 0 |
| `_id` | ObjectId |  |  |
| `createdAt` | Date |  |  |
| `updatedAt` | Date |  |  |

Indexes declared by the schema (field-level `index: true` / `unique` included; `_id` not listed):
- `{"companyId":1,"period":1,"metric":1}` {"unique":true}
- `{"period":1,"metric":1}`

#### User

Collection `users`.

| Field | Type | Required | Notes |
|---|---|---|---|
| `name` | String | yes |  |
| `email` | String | yes |  |
| `locale` | String |  | enum: en, fr; default fr |
| `password` | String |  |  |
| `isOnboardingComplete` | Boolean |  | default false |
| `onboardingGuideSeenPages` | Array |  | default [] |
| `isEmailVerified` | Boolean |  | default false |
| `account_status` | String |  | enum: active, suspended; default active |
| `companyId` | ObjectId |  | ref Company; default null |
| `role` | String |  | enum: super_admin, administrator, manager, standard_user, secretary, technician, read_only, external_accountant; default standard_user |
| `invitationStatus` | String |  | enum: none, pending, accepted, revoked, expired; default none |
| `invitedBy` | ObjectId |  | ref User; default null |
| `invitationTokenHash` | String |  | default null |
| `invitationExpiresAt` | Date |  | default null |
| `accessRevokedAt` | Date |  | default null |
| `forceLogoutAfter` | Date |  | default null |
| `lastLoginAt` | Date |  | default null |
| `failedLoginCount` | Number |  | default 0 |
| `lockedUntil` | Date |  | default null |
| `calendarFeedTokenHash` | String |  | default null |
| `calendarFeedCreatedAt` | Date |  | default null |
| `hourlyCostRate` | Number |  | default null |
| `phone` | String |  | default null |
| `jobTitle` | String |  | default null |
| `notificationPrefs.push` | Boolean |  | default true |
| `notificationPrefs.email` | Boolean |  | default true |
| `notificationPrefs.sms` | Boolean |  | default false |
| `releasedEmail` | String |  | default null |
| `releasedAt` | Date |  | default null |
| `_id` | ObjectId |  |  |
| `createdAt` | Date |  |  |
| `updatedAt` | Date |  |  |

Indexes declared by the schema (field-level `index: true` / `unique` included; `_id` not listed):
- `{"companyId":1}`
- `{"role":1}`
- `{"invitationStatus":1}`
- `{"accessRevokedAt":1}`
- `{"releasedEmail":1}`
- `{"companyId":1,"role":1}`
- `user_email_company` `{"email":1,"companyId":1}` {"unique":true}
- `user_calendar_feed_token` `{"calendarFeedTokenHash":1}` {"unique":true,"partialFilterExpression":{"calendarFeedTokenHash":{"$type":"string"}}}

#### WorkflowDefinition

Collection `workflowdefinitions`.

| Field | Type | Required | Notes |
|---|---|---|---|
| `companyId` | ObjectId | yes | ref Company |
| `entity` | String | yes | enum: client, supplier, quote, invoice, project, task |
| `name.en` | String | yes |  |
| `name.fr` | String | yes |  |
| `isActive` | Boolean |  | default true |
| `steps` | Array<subdoc> |  | default [] |
| `steps[].key` | String | yes |  |
| `steps[].label.en` | String | yes |  |
| `steps[].label.fr` | String | yes |  |
| `steps[].color` | String |  | enum: gray, blue, amber, green, red, purple; default gray |
| `steps[].order` | Number | yes |  |
| `steps[].isInitial` | Boolean |  | default false |
| `steps[].isFinal` | Boolean |  | default false |
| `transitions` | Array<subdoc> |  | default [] |
| `transitions[].from` | String | yes |  |
| `transitions[].to` | String | yes |  |
| `transitions[].allowedRoles` | Array |  | enum: administrator, manager, standard_user, secretary, technician, read_only, external_accountant; default [] |
| `transitions[].requireComment` | Boolean |  | default false |
| `automations` | Array<subdoc> |  | default [] |
| `automations[].trigger.onEnterStep` | String | yes |  |
| `automations[].action.type` | String | yes | enum: notify_users, notify_roles, create_task |
| `automations[].action.userIds` | Array |  | default [] |
| `automations[].action.roles` | Array |  | default [] |
| `automations[].action.taskTitle.en` | String |  | default null |
| `automations[].action.taskTitle.fr` | String |  | default null |
| `automations[].action.taskAssigneeId` | ObjectId |  | default null |
| `automations[].action.taskDueInDays` | Number |  | default null |
| `automations[].isActive` | Boolean |  | default true |
| `createdBy` | ObjectId |  | ref User; default null |
| `updatedBy` | ObjectId |  | ref User; default null |
| `_id` | ObjectId |  |  |
| `createdAt` | Date |  |  |
| `updatedAt` | Date |  |  |

Indexes declared by the schema (field-level `index: true` / `unique` included; `_id` not listed):
- `{"companyId":1}`
- `workflow_company_entity_active` `{"companyId":1,"entity":1,"isActive":1}`
- `workflow_one_active_per_entity` `{"companyId":1,"entity":1}` {"unique":true,"partialFilterExpression":{"isActive":true}}

#### WorkItem

Collection `workitems`.

| Field | Type | Required | Notes |
|---|---|---|---|
| `companyId` | ObjectId | yes | ref Company |
| `projectId` | ObjectId | yes | ref Project |
| `sourceQuoteId` | ObjectId |  | ref Quote; default null |
| `sourceQuoteLineId` | ObjectId |  | default null |
| `sourceAmendmentId` | ObjectId |  | ref Amendment; default null |
| `kind` | String |  | enum: item, section, note; default item |
| `number` | String |  | default null |
| `level` | Number |  | default 0 |
| `parentId` | ObjectId |  | ref WorkItem; default null |
| `order` | Number | yes |  |
| `description` | String | yes |  |
| `unit` | String |  | default null |
| `contractQuantity` | Number |  | default 0 |
| `unitPriceExcludingTax` | Number |  | default 0 |
| `vatRate` | Number |  | default 0 |
| `contractAmountExcludingTax` | Number |  | default 0 |
| `instructions` | String |  |  |
| `completedQuantity` | Number |  | default 0 |
| `completedPercent` | Number |  | default 0 |
| `originalContractQuantity` | Number |  | default null |
| `source` | String |  | enum: quote, amendment; default quote |
| `invoicedQuantity` | Number |  | default 0 |
| `lastProgressAt` | Date |  | default null |
| `status` | String |  | enum: not_started, in_progress, done, removed; default not_started |
| `updatedBy` | ObjectId |  | ref User; default null |
| `deletedAt` | Date |  | default null |
| `_id` | ObjectId |  |  |
| `createdAt` | Date |  |  |
| `updatedAt` | Date |  |  |

Indexes declared by the schema (field-level `index: true` / `unique` included; `_id` not listed):
- `{"companyId":1}`
- `{"companyId":1,"projectId":1,"order":1}`
- `{"companyId":1,"projectId":1,"status":1,"order":1}`
- `work_item_company_quote_line` `{"companyId":1,"sourceQuoteId":1,"sourceQuoteLineId":1}` {"unique":true,"partialFilterExpression":{"sourceQuoteLineId":{"$type":"objectId"}}}

<!-- END GENERATED MODEL LIST -->
