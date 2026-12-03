# M07: Progress, Amendments, Flexible Invoicing, Completion & Acceptance

| | |
|---|---|
| Client day | Days 5–6 (part 2 of 3; M08 dashboard reads everything built here) |
| Addendum | §07 Additional work and amendments · §08 Flexible invoicing and advance payments · §11 Completion and customer acceptance · **Client clarification 2** (progress per work item) |
| Depends on | M06 (ProjectMedia), M04 (WorkItem from accepted quote), M03 (Project, Document), M02 (numbering engine), M01 (Counter, companyId on Invoice/Payment) |
| Effort | ~10–12 h (the most money-sensitive milestone. Don't rush B2.) |
| Branch | `milestone/m07-progress-billing-completion` |
| Feature gate | `authorizeCompanyRoute({ moduleKey: "progress" \| "amendments" \| "completion" \| "invoices", action, feature: "construction" })`. Invoice routes that already exist keep their current gate; **new** project-billing routes use `feature: "construction"`. |

## 1. Goal (what the client gets)

Client clarification 2, verbatim: *"Progress must be recorded for each individual work item, by percentage or completed quantity. ROBY must automatically calculate completed work, previously invoiced amounts and the remaining amount to invoice."*

1. **Progress per work item.** A supervisor or manager records progress on each work item, as a % or as a completed quantity (e.g. 45 m² of 120 m²), from the phone. History is kept. ROBY calculates the completed work value per item and per project.
2. **Amendments (avenants).** Extra or removed work is handled through amendments. The **original accepted quotation is never modified**. A supervisor reports unexpected work with photos and a description; a manager prices it and sends it to the customer for **electronic acceptance or refusal**, reusing ROBY's quote-signing experience. Accepted amendments update the project's work items, the **contractual total** and future invoicing. The workflow is generic (job sites today, garages/maintenance later).
3. **Flexible invoicing:**
   - Advance invoices (percentage or fixed amount).
   - Several **progress invoices** generated from recorded progress.
   - A **final balance invoice**, or a single full invoice.
   - Planned in a **schedule** (dates and amounts chosen by the user; drafts proposed automatically on the date).
   - Advances are **deducted** on later invoices.
   - Every project shows: **contractual total, accepted amendments, invoiced, paid, outstanding, remaining to invoice, completed work not yet invoiced**.
   - Send to **one or several recipients**, print or download.
   - Issued invoices stay **immutable**; mistakes are fixed with a simple **credit note**.
4. **Completion & acceptance.** A completion report covers the completed work, before/during/after photos, accepted additional work, completion date, customer comments and reservations. It is signed **on the supervisor's phone** (on-site canvas) or **remotely** by secure link. The signed PDF is archived in the project and customer records and can never be edited.

## 2. Current reality (verified in code)

- `db/models/Invoice.ts`:
  - `INVOICE_STATUS = ["unpaid","partial_paid","paid","overdue"]`. **There is no draft status.** An invoice is issued (and numbered) when created.
  - Line items (`InvoiceLineItemSchema`): `lineType ('catalog'|'custom'|'free_text'|'item'), productId, name, quantity, unitPriceExcludingTax, baseUnitPriceExcludingTax, discountPercentage, vatRate, totalExcludingTax, vatAmount, totalIncludingTax`.
  - Header: `invoiceNumber, invoiceNumberYear, invoiceNumberSequence, quoteId, quoteNumber, date, dueDate, sentAt, subject, status, clientId, clientSnapshot, lineItems, totalExcludingTax, totalVat, totalIncludingTax, depositPercentage, depositAmount, notes, userId, stripePaymentLinkId, stripeDepositLinkId, paymentToken(+Expiry), reminderState, recurrence {…}, accountantProcessed, legalRecovery*`. M01 adds `companyId` and per-company numbering via `Counter`.
- `db/models/Payment.ts`: `PAYMENT_TYPE = ["deposit","full","remaining_balance"]`, `PAYMENT_STATUS = ["pending","succeeded","failed"]`, `PAYMENT_SOURCE = ["stripe","manual"]`, fields `userId, invoiceId, stripePaymentId, amount, currency, type, status, method, source, paidAt, receipt*`.
- **The existing "deposit" is a partial *payment* of one invoice** (`depositPercentage/depositAmount` + `app/api/stripe/deposit/route.ts` payment link). It is **not** a separate advance invoice. Keep it untouched for standard invoices. Construction advances are **separate advance invoices** (`invoiceKind: "advance"`), which is what accounting needs.
- **Recurrence** (`lib/recurrence/core.ts`, `app/api/invoices/[id]/recurrence/**`, `lib/cron/recurrence-pass.ts`) duplicates an invoice on a frequency. It's a different feature. The invoice **schedule** reuses its cron hook pattern (`/api/cron/reminders` → passes), not its duplication logic.
- Routes: `app/api/invoices/route.ts`, `[id]/{route,pdf,send,payments,paymentsDone,recurrence,reminders/*}`, `kpis`, `next-number`. PDF: `lib/pdf/InvoicePdfTemplate.tsx`. Email: `sendInvoice()` in `lib/email.ts` (single recipient today).
- **Credit notes don't exist** (no model or field). They're built here.
- Signing: `db/models/QuoteSignature.ts` (`quoteId, userId, token, tokenExpiry, signatureDataUrl, signedAt, clientIp, clientUserAgent, isUsed`), `app/api/sign/[token]/route.ts` (GET status; POST sign, with 410 expired/draft, 409 already signed/rejected, 400 invalid signature), `app/api/sign/[token]/reply`, page `app/sign/[token]`, canvas `components/sign/SignatureCanvas.tsx`. **Reuse the canvas component and the response/error conventions.** `QuoteSignature` stays quote-only; amendments and completion get their own signature sub-documents.
- From earlier milestones (assumed per 00-GROUND-RULES): `Project`, `WorkItem` (`companyId, projectId, sourceQuoteLineId, number, description, unit, contractQuantity, unitPriceExclTax, vatRate, kind, order …`), `TenderDocument`, `ProjectAssignment`, `ProjectMedia`, `Document` (with versions), `Counter`, numbering engine (M02), push/notifications (M05).

### 2.1 Built in M03 that this milestone uses (verified at tag `m03-done`; see `handoffs/HANDOFF-M03.md`)

- **Revenue in profitability:** `REVENUE_INVOICE_FILTER` in `db/repository/profitability.ts` **excludes** `invoiceKind: "credit_note"` and statuses cancelled/credit. M07 must **subtract** credit notes instead (M03-D40), in the report and in `getProjectProfitability`.
- **PDFs:** the shared renderers `lib/pdf/render-quote.ts` / `render-invoice.ts` (`{buffer, fileName} | null`) are the pattern for completion PDFs.
- **Sharing a new PDF:**
  - append a resource type to `SHARE_RESOURCE_TYPES` and `SHARE_RESOURCE_PERMISSION` (`lib/share/token.ts`);
  - render it in `app/api/share/[token]/download/route.ts`;
  - add the `ShareLinkButton` on its page.
  - Public-token rules: `lib/share/public.ts` (30 req / 10 min per IP + token, 404 when the feature is off or the company suspended, M03-D37/D38).
- **Public token pages:** `app/share/[token]/page.tsx` (server component, `robots noindex`, `referrer no-referrer`, locale from Accept-Language, M03-D62) is the template for `/completion/[token]` and `/amendment/[token]`.

### 2.2 Built in M04 that this milestone uses (verified at tag `m04-done`; see `handoffs/HANDOFF-M04.md`)

- **Work items** (`db/models/WorkItem.ts`): one per quote line except subtotals, in quote order (`order`), kinds `item|section|note`, `parentId` from the section levels.
  - **Money is integer cents** (M04-D27): `unitPriceExcludingTax` is the quote line's **net** unit price (after discount) and `contractAmountExcludingTax` the line total. `Math.round(contractQuantity × unitPriceExcludingTax) = contractAmountExcludingTax` holds, so this is M07's `lineValue`. Sections and notes carry 0.
  - `completedQuantity` and `completedPercent` already exist (default 0) and nothing writes them yet; progress entries must maintain them.
  - The project `budget.amountExclTax` stays in **euros**.
- **Serialization and stripping:** every work-item response goes through `serializeWorkItem(s)` (`lib/projects/serialize-work-item.ts`, a whitelist). The money keys (`WORK_ITEM_FINANCIAL_KEYS`) are absent without projectFinancials:view. New progress fields with money (completed value, invoiced, remaining) must be added to that whitelist AND to the financial keys. `PATCH /api/work-items/[id]` silently drops price/VAT without the right to see and manage them (M03-D66).
- **Quote ↔ project:** `POST /api/quotes/[id]/create-project` is idempotent (`Project.sourceQuoteId` unique). A quote already filed in a project without `sourceQuoteId` fills that project instead of creating a second one (D28). Amendment work items should set `sourceAmendmentId` (field exists) and keep `sourceQuoteLineId` null (the unique partial index only covers ObjectId line ids).
- **UI:** `components/projects/work-items-tab.tsx` (`WorkItemsTab`, table ≥ 768 px, cards below, money columns only when the API sent them) is where the progress columns go. `hooks/useWorkItems.ts`. The tab is shown only with `featureFlags.construction === true`.
- **Structured lines on invoices:** invoice lines already carry `kind/number/level/unit` and PDFs render them via `lib/pdf/StructuredLineRows.tsx` (`isStructuredLineList`). Progress invoices can reuse the quote's structure.

### 2.3 Built in M05 that this milestone uses (verified at tag `m05-done`; see `handoffs/HANDOFF-M05.md` + parts 1–3)

- **Notifications and reminders:** `notifyUsers({…, push: true})` for amendment / completion events.
  - Scheduled sends go through `ScheduledNotification` + a cron with an atomic claim (`lib/reminders/dispatcher.ts` pattern, claim sorted on `{sendAt: 1}`).
  - Invoice reminders (`/api/cron/reminders`) now initialise a null `reminderState` (M05-D41): progress invoices created by M07 get automatic reminders.
- **Progress reporting on site:** `/field` today cards and the checklist sheet are the technician entry points. `GET /api/me/work/today` (no money keys) is the data source; add progress entry points there, never money.
- **Who worked where:** `ProjectAssignment` (dated, role supervisor | worker) and approved `AbsenceRequest` (`availabilityOn`, `lib/planning/build-planning.ts`).
- **Tests:** `TEST_PORT`, `asOf` on the test server (M05-D39), shared seed rules (`checklists.today` is completed by the M05 technician journey).

### 2.4 Built in M06 that this milestone uses (verified at tag `m06-done`; see `handoffs/HANDOFF-M06.md` + part 1)

- **Photos for amendments / completion:** `ProjectMedia` (`db/models/ProjectMedia.ts`) has `linkedAmendmentId` (null, M07 fills it). Upload flow = `POST /api/projects/[id]/media/presign` → PUT → `POST /api/projects/[id]/media` (HMAC draft token, key attached once, quota 402); processing (display/thumb, EXIF/GPS strip, HEIC) runs in `workers/project-media-worker.ts` or inline (`MEDIA_PROCESSING_MODE`). UI: `components/projects/media/MediaUploader.tsx` (`MediaUploaderPanel`), lightbox, `?tab=photos&media=<id>` deep link. Downloads only via `GET …/media/[mediaId]/file?variant=original|display|thumb` (302 ≤ 300 s).
- **History:** `lib/projects/timeline.ts` merges media, messages (thread visibility M06-D10), stock receipts/consumption and project AuditLog entries with a stable `(at, _id)` cursor; add amendment / progress / invoice items there (each source index-served, ends with `_id: -1`).
- **Profitability:** `materialsExclTax` = consumed materials at the unit-cost snapshot (M06-D11); `purchasesExclTax` stays 0.
- **Money rounding (M06-D15):** `lib/money.ts` `roundTo`/`roundMoney` now snap the scaled value to 15 significant digits before rounding, so half-cent ties of products (2.5 × 19.99 = 49.974999… in IEEE doubles) round UP like a person expects; the Mongo expression `roundedCentsExpression()` mirrors it (labour M03-D70, materials M06-D11). Every new money computation uses it; stored (issued) amounts never change.
- **Notifications:** `notifyUsers` types `materials_available, delivery_risk, po_pending_approval, po_received, project_message, media_added`; bell links in `components/notifications-bell.tsx` `buildActivityPath` (add M07 entity types there too, or the bell entry does nothing).
- **External participants:** customers can already follow external threads by magic link (`/external/[token]`); the M07 amendment approval link (`/api/public/amendment/[token]`) is a separate public-token flow, but reuse `lib/chat/token.ts` (32-byte base64url, SHA-256 hex stored, fail-closed expiry).

## 3. Read before coding

`00-GROUND-RULES.md` (§3, §4.1 `progress/amendments/completion/projectFinancials`, §6 money rules), `01-TESTING-STRATEGY.md`; `db/models/{Invoice,Payment,Quote,QuoteSignature,WorkItem,Project,ProjectMedia,Document,Counter,CompanySettings}.ts`; `lib/quote-calculations.ts`; `lib/price.ts`; `lib/money.ts`; `lib/invoice-number.ts`; `lib/recurrence/core.ts`; `lib/cron/{reminder-pass,recurrence-pass}.ts`; `lib/invoices/overdue.ts`; `lib/reminders/*` (to exclude credit notes); `app/api/invoices/**`; `app/api/stripe/{deposit,checkout,webhook}/route.ts`; `lib/payments.ts`; `app/api/sign/**`; `app/sign/[token]/*`; `components/sign/SignatureCanvas.tsx`; `lib/pdf/{InvoicePdfTemplate,QuotePdfTemplate}.tsx`; `lib/email.ts` (`sendInvoice`, `sendSignLink`); `db/repository/{financial-dashboard,dashboard,accountant-portal,accountant-exports}.ts` (they read invoices: credit notes must be handled there); `components/invoices/*`; `app/projects/[id]/**`.

## 4. Data model

### 4.1 Extensions (additive only)

```ts
// WorkItem (M04) — add:
originalContractQuantity: { type: Number, required: true },        // immutable copy from the accepted quote (or 0 for amendment-born items)
contractQuantity: { type: Number, required: true },                // current, after accepted amendments
source: { type: String, enum: ["quote","amendment"], default: "quote" },
amendmentId: { type: ObjectId, ref: "Amendment", default: null }, // for source=amendment
status: { type: String, enum: ["active","removed"], default: "active" },
completedQuantity: { type: Number, default: 0 },                   // cache = last ProgressEntry.cumulativeQuantity
completedPercent: { type: Number, default: 0 },                    // cache, 0–100 (can exceed 100 only with overrun)
invoicedQuantity: { type: Number, default: 0 },                    // cache from issued progress/final/standard project invoices minus credit notes
lastProgressAt: { type: Date, default: null },
// index { companyId:1, projectId:1, status:1, order:1 }

// Invoice — add:
invoiceKind: { type: String, enum: ["standard","advance","progress","final","credit_note"], default: "standard", index: true },
projectId: { type: ObjectId, ref: "Project", default: null },
progressLines: [{                       // for progress/final invoices: snapshot, immutable after issue
  workItemId: ObjectId, number: String, description: String, unit: String,
  contractQuantity: Number, unitPriceExclTax: Number, vatRate: Number,
  previousQuantity: Number, cumulativeQuantity: Number, thisQuantity: Number,
  cumulativePercent: Number, thisAmountExclTax: Number
}],
advanceRecovery: {                      // deduction of earlier advance invoices on this invoice
  amountExclTax: { type: Number, default: 0 }, vatByRate: [{ vatRate: Number, amountExclTax: Number, vatAmount: Number }]
},
advanceSettings: { mode: { type: String, enum: ["percent","fixed"] }, value: Number, baseContractTotal: Number }, // for invoiceKind=advance
creditNoteOfInvoiceId: { type: ObjectId, ref: "Invoice", default: null },  // for credit_note
creditNoteReason: { type: String, default: null, maxlength: 1000 },
creditedAmountExclTax: { type: Number, default: 0 },                         // on the ORIGINAL invoice: sum of credit notes (cache)
recipients: [{ type: String, lowercase: true, trim: true }],                 // multi-recipient sending (send history keeps per-send list)
sendHistory: [{ sentAt: Date, sentBy: ObjectId, to: [String], cc: [String] }],
scheduleEntryId: { type: ObjectId, default: null },
// indexes { companyId:1, projectId:1, invoiceKind:1, date:1 }, { companyId:1, creditNoteOfInvoiceId:1 }
```

Rules on the Invoice extension:
- Existing documents have no `invoiceKind`. **Missing = "standard"** everywhere (`{ $in: [null, "standard"] }` or `$ifNull`). There is no backfill write needed, but M07/B1 adds an idempotent migration setting `invoiceKind:"standard"` for clarity (dry-run/apply/rollback, per 00-GROUND-RULES §9).
- Credit notes are stored with **positive** amounts and `invoiceKind:"credit_note"`. Every aggregate treats them as **negative**. Numbering: their own sequence, Counter key `creditNote:<year>`, default prefix `AV` (`AV-2026-001`), configurable through the M02 numbering engine (entity `creditNote`).
- A credit note's `status` is set to `"paid"` (it has nothing to collect) **and** every reminder/overdue/payment-link code path must exclude `invoiceKind:"credit_note"` (B7). Its `paymentToken` is never generated.
- Issued invoices are immutable: after creation the API rejects edits of `lineItems, progressLines, totals, advanceRecovery, clientSnapshot, invoiceNumber, date, invoiceKind, projectId` with 409 for `invoiceKind != "standard"`. Existing editing of standard invoices is left as is, because changing it is out of scope.

### 4.2 New models

```ts
// db/models/ProgressEntry.ts  (append-only)
{
  companyId, projectId: { type: ObjectId, ref: "Project", required: true },
  workItemId: { type: ObjectId, ref: "WorkItem", required: true },
  mode: { type: String, enum: ["percent","quantity"], required: true },
  inputValue: { type: Number, required: true },            // what the user typed (percent 0–100 or quantity)
  cumulativeQuantity: { type: Number, required: true },    // normalised, roundQty
  cumulativePercent: { type: Number, required: true },     // normalised, 2 decimals
  previousCumulativeQuantity: { type: Number, required: true },
  recordedAt: { type: Date, default: () => new Date() },   // business date (can be backdated ≤ 30 days by manager)
  recordedBy: { type: ObjectId, ref: "User", required: true },
  note: { type: String, default: null, maxlength: 1000 },
  mediaIds: [{ type: ObjectId, ref: "ProjectMedia" }],
  isCorrection: { type: Boolean, default: false },         // cumulative lower than previous
  overrun: { type: Boolean, default: false }
}
indexes: { companyId:1, workItemId:1, recordedAt:-1 }, { companyId:1, projectId:1, recordedAt:-1 }

// db/models/Amendment.ts  (generic: parentType allows reuse for garages/maintenance)
{
  companyId, parentType: { type: String, enum: ["project"], default: "project" },  // extend later ("job","maintenance_contract")
  projectId: { type: ObjectId, ref: "Project", required: true },
  number: { type: String, default: null },               // allocated when sent: Counter "amendment:<year>", default prefix "AVN"
  title: { type: String, required: true, maxlength: 200 },
  description: { type: String, default: null, maxlength: 5000 },
  origin: { type: String, enum: ["field_report","customer_request","manager"], default: "manager" },
  reportedBy: { type: ObjectId, ref: "User", default: null }, reportMediaIds: [{ type: ObjectId, ref: "ProjectMedia" }],
  status: { type: String, enum: ["reported","draft","sent","accepted","refused","cancelled","expired"], default: "draft" },
  lines: [{
    _id: ObjectId, action: { type: String, enum: ["add","remove","modify_quantity"], required: true },
    workItemId: { type: ObjectId, ref: "WorkItem", default: null },     // required for remove/modify_quantity
    number: String, description: { type: String, required: true }, unit: String,
    quantityDelta: { type: Number, required: true },   // add: >0 ; remove: <0 (= -removed qty) ; modify: ±
    unitPriceExclTax: { type: Number, required: true, min: 0 }, vatRate: { type: Number, required: true },
    totalExclTax: Number, vatAmount: Number, totalInclTax: Number        // signed (negative for removals)
  }],
  totals: { netExclTax: Number, vat: Number, netInclTax: Number },      // signed sum
  contractTotalsBefore: { exclTax: Number, inclTax: Number },           // snapshot at send
  contractTotalsAfter: { exclTax: Number, inclTax: Number },
  validUntil: { type: Date, default: null },
  sentAt: Date, sentTo: [String],
  signing: {
    tokenHash: { type: String, default: null }, tokenExpiresAt: Date, usedAt: Date,
    decision: { type: String, enum: ["accepted","refused", null], default: null },
    signerName: String, signatureStorageKey: String, signedAt: Date, ip: String, userAgent: String, refusalReason: String
  },
  pdfStorageKey: { type: String, default: null },        // unsigned at send; signed version stored at decision
  signedPdfStorageKey: { type: String, default: null },
  appliedAt: { type: Date, default: null },              // when work items were updated (on accept)
  createdBy, deletedAt
}
indexes: { companyId:1, projectId:1, status:1, createdAt:-1 }, { "signing.tokenHash":1 } unique partial (string), { companyId:1, number:1 } unique partial (string)

// db/models/InvoiceSchedule.ts  (one per project)
{
  companyId, projectId: { type: ObjectId, ref: "Project", required: true, unique-per-company },
  advanceRecoveryMode: { type: String, enum: ["prorata","final"], default: "prorata" },
  entries: [{
    _id: ObjectId,
    type: { type: String, enum: ["advance","progress","final","fixed"], required: true },
    mode: { type: String, enum: ["percent","fixed","from_progress"], required: true },  // progress ⇒ from_progress
    value: { type: Number, default: null },            // percent of contractual total or fixed HT amount
    label: { type: String, default: null, maxlength: 200 },
    plannedDate: { type: Date, required: true },
    status: { type: String, enum: ["planned","proposed","issued","skipped"], default: "planned" },
    proposedAt: Date, invoiceId: { type: ObjectId, ref: "Invoice", default: null },
    autoPropose: { type: Boolean, default: true }      // cron creates a proposal + notification on plannedDate; NEVER auto-issues
  }],
  updatedBy
}
unique index { companyId:1, projectId:1 }

// db/models/CompletionReport.ts
{
  companyId, projectId: { type: ObjectId, ref: "Project", required: true }, clientId: { type: ObjectId, ref: "Client", required: true },
  version: { type: Number, default: 1 }, supersedesId: { type: ObjectId, default: null },
  status: { type: String, enum: ["draft","sent","signed","refused","superseded"], default: "draft" },
  completionDate: { type: Date, required: true },
  summary: { type: String, default: null, maxlength: 5000 },
  workSnapshot: [{ workItemId: ObjectId, number: String, description: String, unit: String, contractQuantity: Number, completedQuantity: Number, completedPercent: Number }],
  amendmentSnapshot: [{ amendmentId: ObjectId, number: String, title: String, netExclTax: Number /* stripped from PDF if company setting hideAmountsOnCompletion */ }],
  mediaIds: [{ type: ObjectId, ref: "ProjectMedia" }],   // chosen before/during/after photos (max 60)
  reservations: [{ _id: ObjectId, description: String, mediaIds: [ObjectId], dueDate: Date, resolvedAt: { type: Date, default: null }, resolvedBy: ObjectId }],
  customerComments: { type: String, default: null, maxlength: 5000 },
  signature: {
    method: { type: String, enum: ["onsite","remote", null], default: null },
    signerName: String, signerEmail: String, signatureStorageKey: String, signedAt: Date, ip: String, userAgent: String,
    geo: { lat: Number, lng: Number },                  // onsite only, if company keepGps
    tokenHash: String, tokenExpiresAt: Date, usedAt: Date, refusalReason: String
  },
  pdfStorageKey: { type: String, default: null }, pdfSha256: { type: String, default: null },
  archivedDocumentIds: { project: ObjectId, client: ObjectId },   // M03 Document records
  createdBy
}
indexes: { companyId:1, projectId:1, version:-1 }, { "signature.tokenHash":1 } unique partial
```

## 5. Calculation specification (single source of truth: `lib/construction/project-finance.ts`)

All amounts are excl. VAT (HT) unless suffixed TTC. Every line amount is `roundMoney` **once**, then summed (00-GROUND-RULES §6). Quantities use `roundQty`.

| Symbol | Definition |
|---|---|
| `lineValue(wi, qty)` | `roundMoney(qty × wi.unitPriceExclTax)` |
| **C0**: original contract | Σ over work items with `source:"quote"` of `lineValue(wi, wi.originalContractQuantity)` |
| **A**: accepted amendments | Σ `amendment.totals.netExclTax` over `status:"accepted"` (signed, so removals are negative) |
| **CT**: contractual total | `C0 + A` (equals Σ active work items `lineValue(wi, wi.contractQuantity)`; a unit test asserts both ways agree) |
| `completedQty(wi)` | percent mode: `roundQty(contractQuantity × pct / 100)`; quantity mode: the input |
| **W**: completed work value | Σ `lineValue(wi, wi.completedQuantity)` over active items (removed items keep value of completed qty ≤ what was done before removal) |
| **ADV**: advances invoiced | Σ issued `invoiceKind:"advance"` HT − their credit notes |
| **WB**: work billed | Σ `thisAmountExclTax` of issued progress/final/standard project invoices − credit notes on them |
| **REC**: advance recovered | Σ `advanceRecovery.amountExclTax` on issued invoices |
| **I**: invoiced (net) | Σ issued invoices HT for the project (all kinds) − Σ credit notes HT = `ADV + WB − REC` |
| **PAID** (TTC) | Σ succeeded payments on the project's invoices; credit notes refund-free in this milestone, so they reduce outstanding instead |
| **INV_TTC** | Σ issued invoices TTC − credit notes TTC |
| **OUT**: outstanding (TTC) | `max(0, INV_TTC − PAID)` |
| **R**: remaining to invoice | `CT − I` |
| **WNI**: completed work not yet invoiced | `max(0, W − WB)` |
| `pct complete` | `W / CT × 100` (0 when CT = 0), 2 decimals |

**Progress invoice n** (`buildProgressInvoice`):
1. For each active work item: `previousQuantity = wi.invoicedQuantity`, `cumulativeQuantity = wi.completedQuantity`, `thisQuantity = cumulative − previous` (if < 0 → item excluded and the call returns a warning: a correction needs a credit note, not a negative progress line).
2. `thisAmount_i = lineValue(wi, cumulative) − lineValue(wi, previous)`, so rounding never drifts across invoices.
3. `workBilled_n = Σ thisAmount_i` (must be > 0, else 409 "nothing to invoice").
4. Advance recovery, `prorata` mode: `remainingAdvance = ADV − REC`; `recovery = min(remainingAdvance, roundMoney(workBilled_n × ADV / CT))`. `final` mode: 0 on progress invoices.
5. On the **final** invoice: all remaining work (`CT − WB` worth, item by item up to contract qty) + `recovery = remainingAdvance` (everything left).
6. VAT: per VAT rate, `vat_r = roundMoney((Σ thisAmount at rate r − recovery_r) × r / 100)`, where `recovery_r` splits the recovery proportionally to work billed per rate (the last rate takes the rounding remainder so Σ recovery_r = recovery).
7. Invoice HT = `workBilled_n − recovery`; TTC = HT + Σ vat_r.

**Advance invoice:** `percent` → `roundMoney(CT × value / 100)`; `fixed` → `value`. Guard: `ADV + new ≤ CT`, else 409. VAT uses the project's dominant VAT rate (rate with largest contract value; ties → highest rate) unless the user picks one.

**Full invoice (no progress):** one `final` invoice with all work at contract quantities minus all remaining advances.

### 5.1 Worked example (unit test fixture `tests/fixtures/finance/example-10000.json`)

Project: one work item WI-1, waterproofing 100 m² × 100.00 € = **10,000.00 € HT**, VAT 17% (LU). Recovery mode `prorata`.

| Step | Event | Calculation | Invoice HT | VAT 17% | Invoice TTC |
|---|---|---|---|---|---|
| 1 | Advance invoice 30% | 10,000 × 30% | **3,000.00** | 510.00 | **3,510.00** |
| 2 | Progress 40% recorded (40 m²) → progress invoice #1 | work billed 4,000.00; recovery = min(3,000, 4,000 × 3,000 / 10,000) = 1,200.00 | **2,800.00** | 476.00 | **3,276.00** |
| 3 | Amendment AVN-2026-001 accepted: add WI-2 extra drainage 12 × 100.00 € | A = +1,200.00 → **CT = 11,200.00** | – | – | – |
| 4 | Progress: WI-1 at 75% (75 m²), WI-2 at 9 units → progress invoice #2 | work billed = (7,500 − 4,000) + 900 = 4,400.00; recovery = min(1,800, round(4,400 × 3,000 / 11,200)) = min(1,800, 1,178.57) = 1,178.57 | **3,221.43** | 547.64 | **3,769.07** |
| 5 | Final balance invoice (WI-1 100 m², WI-2 12) | remaining work = 2,500 + 300 = 2,800.00; recovery = remaining advance 3,000 − 1,200 − 1,178.57 = 621.43 | **2,178.57** | 370.36 | **2,548.93** |
| Σ | | | **11,200.00** = CT ✓ | 1,904.00 | **13,104.00** = 11,200 × 1.17 ✓ |

Payments recorded: advance 3,510.00, progress #1 3,276.00, progress #2 partial 2,000.00.
After step 4, before step 5:
- CT = 11,200.00; A = 1,200.00; W = 8,400.00
- I = 3,000 + 2,800 + 3,221.43 = **9,021.43** HT; WB = 4,000 + 4,400 = 8,400.00; REC = 2,378.57; ADV = 3,000.00
- INV_TTC = 10,555.07; PAID = 8,786.00; **OUT = 1,769.07**
- **R = 11,200 − 9,021.43 = 2,178.57** (equals the final invoice HT ✓)
- **WNI = 8,400 − 8,400 = 0.00**. If WI-1 then reaches 85% before invoicing: W = 9,400 → WNI = 1,000.00.
Credit note case (fixture b): a credit note of 200.00 HT against progress #1 → I = 8,821.43, R = 2,378.57, WB = 8,200.00, WNI = 200.00, `invoicedQuantity` of WI-1 reduced by 2 m².
Removal case (fixture c): an amendment removing 10 m² of WI-1 **before** any invoice: A = −1,000.00, CT = 9,000.00 (or 10,200.00 combined with the add). Removing more than `contractQuantity − invoicedQuantity` → 409 `amendments.removalExceedsUninvoiced`.

## 6. Backend steps

### B1: Models, extensions, permissions, migration

```
Implement M07/B1.
1. Create ProgressEntry, Amendment, InvoiceSchedule, CompletionReport exactly as in M07 §4.2; add the WorkItem and Invoice fields from §4.1 (additive, no renames, keep all existing enums; add "credit_note" etc. only to the NEW invoiceKind field — do NOT touch INVOICE_STATUS or PAYMENT_TYPE).
2. moduleKeys progress, amendments, completion per 00-GROUND-RULES §4.1 (technician on amendments = create "reported" only: implement as action "create" allowed but the route forces status "reported" and strips prices for users without amendments.manage).
3. Numbering: register entities "amendment" (Counter "amendment:<year>", default pattern AVN-{YYYY}-{SEQ:3}) and "creditNote" (Counter "creditNote:<year>", default AV-{YYYY}-{SEQ:3}) in the M02 numbering engine. Progress/advance/final invoices use the normal invoice sequence (FAC-…), as the law requires one continuous invoice series.
4. CompanySettings additions: billing { advanceRecoveryMode: "prorata"|"final" (default prorata), allowProgressOverrun: false, hideAmountsOnCompletion: false, amendmentValidityDays: 30, completionLinkValidityDays: 14 }.
5. Migration scripts/migrations/20261205-invoice-kind-standard.ts: set invoiceKind "standard" where missing; dry-run/apply/rollback/report per 00-GROUND-RULES §9; integration test full cycle.
6. NOTIFICATION_TYPES += "progress_recorded","amendment_reported","amendment_accepted","amendment_refused","invoice_proposal_ready","completion_signed","completion_refused".
Tests: unit role defaults; integration migration cycle; model validation (negative quantities rejected where not allowed).
Run: npm run test:unit && npm run test:int.
```

### B2: Finance engine (pure, 100% branch coverage)

```
Implement M07/B2. Create lib/construction/project-finance.ts with PURE functions only (no DB):
- normaliseProgress({ mode, inputValue, contractQuantity, previousCumulative, allowOverrun }) → { cumulativeQuantity, cumulativePercent, isCorrection, overrun } | throws FinanceError("PERCENT_OUT_OF_RANGE"|"QUANTITY_NEGATIVE"|"OVERRUN_NOT_ALLOWED"|"BELOW_INVOICED")  (needs invoicedQuantity param for BELOW_INVOICED).
- computeProjectFinancials({ workItems, amendments, invoices, creditNotes, payments }) → { C0, A, CT, W, ADV, WB, REC, I, INV_TTC, PAID, OUT, R, WNI, percentComplete, perWorkItem[] } exactly per M07 §5.
- buildAdvanceInvoice({ CT, ADV, mode, value, vatRate }) ; buildProgressInvoice({ workItems, CT, ADV, REC, recoveryMode, isFinal }) → { progressLines, workBilled, recovery, vatByRate, totals, warnings } ; buildCreditNote({ original, amountExclTax | lines }) (≤ original total − already credited, else throw CREDIT_EXCEEDS_INVOICE) ; applyAmendment({ workItems, amendment }) → new work item quantities + new items (throws REMOVAL_EXCEEDS_UNINVOICED, WORKITEM_REMOVED, etc.) ; amendmentTotals(lines) ; splitRecoveryByVatRate().
- Use roundMoney/roundQty from lib/money.ts and lineValue(previous/cumulative) difference method (§5 step 2).
Tests tests/unit/construction/project-finance.test.ts:
- The full worked example §5.1 step by step (assert every number in the table and the "after step 4" block, to the cent).
- Fixtures b (credit note) and c (removal) from §5.1.
- Multi-VAT project (17% + 8% + 3%) recovery split sums exactly to recovery.
- Rounding stress: 3 items with unit price 0.333 and quantities 1/3 steps; Σ of all invoices HT over 10 progress invoices == CT exactly.
- Edge: CT = 0; advance > CT → error; nothing to invoice → error; correction below invoiced → error; overrun allowed/not allowed; final with recovery mode "final".
- Property-style test (no extra lib: loop 500 random projects with seeded PRNG): Σ invoices HT == CT after final; REC == ADV after final; no negative line amounts; R == CT − I.
Coverage: 100% branches for lib/construction/project-finance.ts (add a vitest coverage threshold override for this file).
Run: npm run test:unit -- --coverage.
```

### B3: Progress API

```
Implement M07/B3. moduleKey "progress", feature "construction", repository db/repository/progress.ts, validators/progress.schema.ts.
- POST /api/projects/[id]/work-items/[workItemId]/progress { mode, value, recordedAt?, note?, mediaIds? } → assertProjectAccess (technicians only on assigned projects); normaliseProgress; inside a transaction: insert ProgressEntry, update WorkItem caches (completedQuantity, completedPercent, lastProgressAt); AuditLog; notification "progress_recorded" to project managers (batched max 1 per project per 30 min). recordedAt backdating > 30 days or by non-manager → 400.
- POST /api/projects/[id]/progress/batch { entries: [{ workItemId, mode, value }], recordedAt?, note? } → all-or-nothing transaction (mobile "end of day" form). Max 300 entries.
- GET /api/projects/[id]/work-items/[workItemId]/progress (history, paginated) ; GET /api/projects/[id]/progress/summary → per work item {number, description, unit, contractQuantity, completedQuantity, completedPercent, invoicedQuantity, (money fields only with projectFinancials.view): contractValue, completedValue, invoicedValue, notInvoicedValue}, plus project totals W, CT, percentComplete.
- Removed work items reject new progress (409).
Tests: integration (transactions, caches == last entry, batch atomicity: one invalid entry → nothing saved), api specs per 01 §4.3 incl. technician unassigned → 404, money stripped for technician, mediaIds of another project → 400.
Run: npm run test:int && npm run test:api && npm run test:security.
```

### B4: Amendments: report, price, send, sign/refuse, apply

```
Implement M07/B4. moduleKey "amendments", feature "construction". State machine lib/construction/amendment-state.ts (pure, 100% branch): reported→draft (manager prices it) ; draft→sent ; sent→accepted|refused (public token only) ; sent→expired (cron when validUntil passed) ; draft|reported|sent→cancelled (manager; cancelling "sent" invalidates the token) ; expired→draft (re-open, new number NOT allocated; keeps number) ; accepted/refused/cancelled are terminal.
Routes:
- POST /api/projects/[id]/amendments/report { title, description, mediaIds[], suggestedLines?[{description, unit, quantity}] } → any role with amendments.create; status "reported"; prices ignored; notify managers "amendment_reported".
- GET/POST /api/projects/[id]/amendments ; GET/PATCH/DELETE(soft, only reported/draft) /api/projects/[id]/amendments/[amendmentId] (lines validated: remove/modify need workItemId of this project, active; quantities via applyAmendment dry-run to catch REMOVAL_EXCEEDS_UNINVOICED early; totals recomputed server-side).
- POST /api/projects/[id]/amendments/[amendmentId]/send { recipients[] (default client email), message?, validUntil? } → allocates number if null, snapshots contractTotalsBefore/After via computeProjectFinancials+applyAmendment dry-run, renders lib/pdf/AmendmentPdfTemplate.tsx (reuse QuotePdfTemplate header; shows original contract total, this amendment, new contract total; photos thumbnails max 6), stores PDF, creates token (32 bytes base64url, sha256 stored, expiry validUntil or now+amendmentValidityDays), emails link `${APP_URL}/amendment/<token>` with new sendAmendmentEmail() in lib/email.ts (pattern of sendSignLink). Status sent.
- Public (classified "public-token"; company from the amendment record ONLY): GET /api/public/amendment/[token] → company branding, project name, amendment PDF URL (presigned 300 s), lines, totals, status ; POST /api/public/amendment/[token]/accept { signerName, signatureDataUrl } (validate PNG data URL, max 300 KB, non-blank via the same check as app/api/sign) ; POST /api/public/amendment/[token]/refuse { reason } — Response codes mirror app/api/sign/[token]: 404 unknown, 410 expired/cancelled, 409 already decided, 400 invalid signature. Rate limit 10/min per token.
- On accept (single transaction): store signature image under companies/<cid>/projects/<pid>/amendments/<id>/signature.png, set signing.*, status accepted, applyAmendment → update WorkItems (contractQuantity, new items source "amendment" with originalContractQuantity 0 and numbering continuing the project's work-item numbering e.g. "A1.1"), set appliedAt; render signed PDF (adds signature block) to signedPdfStorageKey and archive it as a Document version on the project and client (M03 Document); notify "amendment_accepted"; AuditLog. The original Quote document is NEVER modified (assert in test).
- On refuse: status refused, reason stored, notify managers; work items untouched.
- Cron: extend /api/cron/reminders family with lib/cron/amendment-expiry-pass.ts (sent and validUntil < now → expired) — idempotent.
Tests: unit state machine; integration accept applies work items + CT changes per fixture §5.1 step 3, quote unchanged (deep-equal before/after), concurrent double-accept → one wins (409 for the other), removal exceeding uninvoiced rejected at send; api specs for internal routes; security: token of company A can't touch company B, token unusable after decision/cancel/expiry, rate limit 429, mass-assignment of status/number/signing ignored on PATCH.
Run: npm run test:unit && npm run test:int && npm run test:api && npm run test:security.
```

### B5: Project billing: advance, progress, final, credit note, schedule, summary, multi-recipient send

```
Implement M07/B5. Billing routes use moduleKey "invoices" (existing) for create/issue and "projectFinancials" view for summaries; feature "construction".
1. db/repository/project-billing.ts: loadProjectFinanceInputs(companyId, projectId) (work items, accepted amendments, issued project invoices incl. kinds, credit notes, succeeded payments) with projections + indexes; getProjectFinancials() = computeProjectFinancials(inputs).
2. GET /api/projects/[id]/billing/summary → {C0, A, CT, W, I, ADV, REC, WB, INV_TTC, PAID, OUT, R, WNI, percentComplete, invoices: [{id, number, kind, date, ht, ttc, status, paid}], creditNotes, schedule}. Requires projectFinancials.view (403 otherwise).
3. POST /api/projects/[id]/billing/preview { kind: "advance"|"progress"|"final"|"full", mode?, value?, vatRate? } → returns the computed invoice WITHOUT saving (no number consumed).
4. POST /api/projects/[id]/billing/issue { kind, mode?, value?, vatRate?, date?, dueDate?, subject?, notes?, recipients?: string[], send?: boolean, scheduleEntryId? } → recomputes server-side (never trusts preview numbers), in ONE transaction: allocate invoice number via the existing per-company invoice Counter (M01), create Invoice with invoiceKind, projectId, lineItems (generated: advance = 1 line "Acompte 30 % – <project>" / progress = one line per progressLines entry with thisQuantity + one negative-presented "Déduction acompte" line rendered from advanceRecovery but stored in advanceRecovery, NOT as a negative lineItem, to respect lineItems quantity/price min constraints), progressLines snapshot, advanceRecovery, totals; update WorkItem.invoicedQuantity += thisQuantity; mark scheduleEntry issued. Optional send.
   Invoice still goes through the existing PDF route and payment link/token generation (paymentToken) so online payment works as today.
5. Credit notes: POST /api/invoices/[id]/credit-note { amountExclTax? | lines?: [{workItemId, quantity}] , reason (required) } (moduleKey invoices, action "manage") → buildCreditNote; allocates "creditNote" number; creates Invoice{invoiceKind:"credit_note", creditNoteOfInvoiceId, status:"paid", no paymentToken}; increments original.creditedAmountExclTax; for project progress lines decreases WorkItem.invoicedQuantity accordingly; never modifies the original invoice otherwise. Works for standard invoices too (simplified credit note for any invoice: full or partial amount).
6. Immutability guard: PATCH/PUT on /api/invoices/[id] for invoiceKind ≠ "standard" → 409 "invoices.immutable" (do not change behaviour for standard invoices in this milestone).
7. Schedule: GET/PUT /api/projects/[id]/billing/schedule (validates Σ percent advances ≤ 100 and dates ≥ today for new entries; issued entries immutable) ; POST /api/projects/[id]/billing/schedule/[entryId]/skip. Cron lib/cron/invoice-schedule-pass.ts (new route /api/cron/invoice-schedule, classified cron, daily 06:00 in vercel.json + local scheduler): for entries planned with plannedDate ≤ today and autoPropose → status "proposed" + in-app/email notification "invoice_proposal_ready" to managers with a deep link to the preview. It NEVER issues invoices automatically (legal + client approval). Idempotent with Redis lock.
8. Multi-recipient sending: extend POST /api/invoices/[id]/send to accept optional { to?: string[] (1–10 emails), cc?: string[], message? } — when omitted, behaviour identical to today (single client email). sendInvoice() in lib/email.ts gains an optional recipients array (backward compatible). Append to sendHistory. Same for quotes is out of scope.
9. PDF: extend lib/pdf/InvoicePdfTemplate.tsx: when invoiceKind is advance/progress/final/credit_note render the title (EN/FR: "Advance invoice / Facture d'acompte", "Progress invoice n° X / Situation de travaux n° X", "Final invoice / Facture de solde", "Credit note / Avoir"), the progress table (No, description, unit, contract qty, previous, cumulative, this period, cumulative %, amount), the advance deduction block, the contract summary box (C0, accepted amendments, CT, invoiced to date incl. this one, remaining to invoice), and for credit notes the reference to the original invoice number. Standard invoices render exactly as before (visual regression test).
Tests: integration issue flow reproduces worked example §5.1 end to end through the repository (numbers FAC-2026-001…004 continuous across kinds, credit note AV-2026-001), concurrent double "issue progress" → second gets 409 nothing-to-invoice (no duplicate billing; use a per-project Redis lock or transaction + WorkItem version check), schedule pass idempotent and never creates an Invoice; api specs for all routes (incl. projectFinancials missing → 403 on summary/preview/issue); PDF snapshot: text extraction (pdf-to-img not needed — use pdf-lib to assert page count and pdfjs text via existing deps if available, else assert generated React tree props) contains the expected totals; standard invoice PDF byte-size/visual unchanged; email with 3 recipients lands in outbox with all 3.
Run: npm run test:unit && npm run test:int && npm run test:api && npm run test:security.
```

### B6: Completion report & customer acceptance

```
Implement M07/B6. moduleKey "completion", feature "construction".
- POST /api/projects/[id]/completion-reports → draft with workSnapshot from current WorkItems, amendmentSnapshot of accepted amendments, suggested mediaIds (latest 6 before + 6 during + 12 after) ; GET list ; GET/PATCH(draft only: completionDate, summary, mediaIds ≤ 60 of this project, reservations, customerComments) /[reportId].
- POST /[reportId]/sign-onsite { signerName, signerEmail?, signatureDataUrl, customerComments?, reservations? , geo? } → requires the caller assigned supervisor/manager; finalises: render lib/pdf/CompletionReportPdfTemplate.tsx (company header, project, client, completion date, work table (qty + %; amounts only if NOT hideAmountsOnCompletion), accepted amendments, photo grid using display variants (max 24 in PDF, the rest listed), reservations, comments, signature image, signed timestamp + IP/UA footer, page numbers), store PDF + sha256, status signed, archive as Document in project AND client records (immutable flag), send copy email to signerEmail/client email, notify "completion_signed". 
- POST /[reportId]/send-remote { recipients[] } → token (32B, hashed, expiry completionLinkValidityDays), email link `${APP_URL}/completion/<token>` (sendCompletionEmail in lib/email.ts), status sent (draft content frozen).
- Public (public-token): GET /api/public/completion/[token] (report data + preview PDF URL 300 s) ; POST /api/public/completion/[token]/sign { signerName, signatureDataUrl, customerComments?, reservations?[{description}] } ; POST /refuse { reason } → same finalisation as onsite with method "remote" (reservations added by the customer are appended and shown in the PDF). Codes like app/api/sign.
- POST /[reportId]/new-version → when sent/refused (or signed and a correction is needed): creates version+1 draft with supersedesId; previous becomes "superseded" only if it was not signed; a SIGNED report is never altered (new version references it).
- PATCH /[reportId]/reservations/[reservationId]/resolve → records resolvedAt/By (does not change the signed PDF; resolution history is shown on the project).
- Signed report PATCH → 409 "completion.immutable". PDF sha256 verified on every download; mismatch → 500 logged as SecurityEvent.
Tests: unit state transitions; integration onsite sign creates 2 Document archives + PDF hash; remote sign flow; immutability; new version chain; api + security (token isolation, reuse after signing → 409, expired 410, technician not assigned → 404, rate limit).
Run: npm run test:unit && npm run test:int && npm run test:api && npm run test:security.
```

### B7: Keep existing invoice features correct with the new kinds (regression hardening)

```
Implement M07/B7. Grep every Invoice query in db/repository/{financial-dashboard,dashboard,accountant-portal,accountant-exports}.ts, app/api/dashboard/**, app/api/invoices/kpis, lib/cron/{reminder-pass,recurrence-pass}.ts, lib/invoices/overdue.ts, lib/reminders/*, app/api/accountant/**, app/api/exports/**, smart alerts/followups:
- Reminders, overdue marking, legal recovery, payment links, Stripe deposit: EXCLUDE invoiceKind "credit_note".
- Revenue/KPIs/VAT summaries/general ledger/accounting exports: credit notes count NEGATIVE (HT, VAT, TTC); advance invoices are revenue like any invoice (accounting standard) — document this in docs/milestones/notes/m07-accounting-notes.md for Khaled/the accountant.
- Accountant portal sales invoices list shows kind badges and credit notes linked to their invoice.
- Recurrence: disallow enabling recurrence on non-standard kinds (400).
Tests: integration for each repository above with a dataset containing standard + advance + progress + credit note: totals match hand-computed expectations; reminder pass never selects credit notes; M00 regression E2E still green.
Run: npm run test:int && npm run test:e2e && npm run test:security.
```

## 7. Frontend steps

Namespaces `progress.*`, `amendments.*`, `billing.*`, `creditNotes.*`, `completion.*` in EN+FR (FR terms: *Avancement, Avenant, Situation de travaux, Facture d'acompte, Facture de solde, Avoir, Procès-verbal de réception, Réserves*). Money only rendered when present in the API response. 360px, skeleton/empty/error states, `data-testid`s.

### F1: Progress tab (mobile first)

```
Implement M07/F1.
- hooks/useProjectProgress.ts.
- Project tab "Progress": list of work items grouped by section (from WorkItem numbering), each row: number, description, unit, contract qty, progress bar (completedPercent, text label "45 %" + "54 / 120 m²"), last update. Tap → bottom drawer (vaul) with segmented control % | Quantity, numeric input (inputMode decimal, accepts comma), quick buttons 25/50/75/100 %, optional note + attach photo (MediaUploader from M06), shows invoiced qty as a lower bound ("Already invoiced: 40 m² — cannot go below"). Overrun warning if allowed by setting; otherwise blocked with explanation.
- "End of day" batch mode: editable column of inputs for all items, single Save (calls /progress/batch), sticky save bar on mobile.
- History drawer per item (entries with who/when/value/photo).
- Managers see value columns (contract value, completed value, not invoiced) when API returns them.
testids: progress-item-<id>, progress-drawer-input, progress-mode-percent, progress-mode-quantity, progress-save, progress-batch-save.
```

### F2: Amendments UI

```
Implement M07/F2.
- Field report (from /field and project page): "Report extra work" form → title, description, photos (MediaUploader), optional suggested lines (description/unit/qty, no prices). testid: amendment-report-submit.
- Project tab "Amendments": list with status badges (reported, draft, sent, accepted, refused, expired, cancelled), number, net amount (if financials), date. Detail page app/projects/[id]/amendments/[amendmentId]/page.tsx: reported info + photos; line editor (add new item / remove qty from existing work item (combobox of active work items showing contract & invoiced qty) / modify qty), unit price & VAT, live totals from server preview (debounced PATCH), contract impact box (before → after), validity date, Send dialog (recipients multi-email, message), action bar from allowed transitions, signed PDF download when accepted, refusal reason when refused.
- Public page app/amendment/[token]/page.tsx (no shell, company branding, EN/FR): summary, lines, totals, PDF link, Accept (name + SignatureCanvas from components/sign/SignatureCanvas.tsx, checkbox "I accept this amendment") or Refuse (reason). States: expired / already decided / not found pages consistent with app/sign/[token].
testids: amendment-line-add, amendment-send-confirm, public-amendment-accept, public-amendment-refuse, public-amendment-signature.
```

### F3: Billing tab, invoice creation and schedule

```
Implement M07/F3. Visible only with projectFinancials.view.
- Project tab "Billing": KPI cards (components/ui/KpiCards.tsx) — Contract total (with "incl. amendments +X"), Completed work (value + %), Invoiced, Paid, Outstanding, Remaining to invoice, Completed not yet invoiced; a stacked progress bar (invoiced / completed-not-invoiced / remaining); invoices table (number, kind badge, date, HT, TTC, paid status, PDF, credit note action); credit notes nested under their invoice.
- "New invoice" wizard (Dialog on desktop, full-screen drawer on mobile): step 1 kind (Advance % / Advance fixed / Progress invoice from recorded progress / Final balance / Full invoice) → step 2 parameters → step 3 PREVIEW from /billing/preview (progress table, advance deduction, contract summary) → step 4 dates, subject, recipients (multi-email chips, default client email), "Issue only" vs "Issue and send". Clear warning before issuing: "An issued invoice can't be changed; corrections require a credit note."
- Credit note dialog from an invoice: full or partial amount (or per progress line quantity), reason required, preview, issue.
- Schedule editor: table of entries (type, mode, value, planned date, status), add/remove/reorder planned entries, total % indicator, recovery mode select; "proposed" entries show a CTA "Review & issue" opening the wizard prefilled.
- Invoice send dialog in components/invoices/* gains optional multiple recipients + cc (keeps current one-click behaviour as default).
testids: billing-kpi-<key>, billing-new-invoice, billing-kind-<kind>, billing-preview-total, billing-issue-confirm, creditnote-open, creditnote-issue, schedule-add-entry, invoice-send-recipients.
```

### F4: Completion report UI + on-site signature

```
Implement M07/F4.
- Project tab "Completion": versions list; draft editor: completion date, summary, work snapshot table (read-only, refresh button), accepted amendments, photo picker grouped Before/During/After (max 60, selected count), reservations editor (description, photos, due date), customer comments.
- "Sign on site" full-screen mode for the supervisor's phone: shows the report summary (scrollable), customer name/email inputs, reservations quick-add, SignatureCanvas sized to the viewport (landscape hint), confirm → shows success with PDF link. Prevent accidental navigation (beforeunload) while signing.
- "Send for remote signature" dialog (recipients). 
- Public page app/completion/[token]/page.tsx: report preview, add comments/reservations, sign or refuse.
- Signed report view: read-only, download PDF, reservations with resolve action (manager).
testids: completion-create, completion-sign-onsite, completion-signature, completion-sign-confirm, completion-send-remote, public-completion-sign.
```

## 8. Test steps

| ID | Layer | What |
|---|---|---|
| T1 | Unit | `project-finance.ts` worked example §5.1 to the cent + fixtures b/c + multi-VAT + rounding stress + 500-case property test, **100% branch**; amendment and completion state machines 100% branch; normaliseProgress edge cases |
| T2 | Integration | progress transactions/batch atomicity; amendment accept applies work items, original quote unchanged; concurrent accept; billing issue reproduces FAC-…001→004 + AV-…001; double-issue race → one invoice; schedule pass idempotent and never issues; credit note adjusts invoicedQuantity; completion archive into 2 Documents with sha256; migration invoiceKind cycle; B7 repositories with mixed kinds |
| T3 | API | every route in B3–B6 (401/403 role/403 feature off on Beta/400/404 other company/409 transitions & immutability/happy path Zod schema); summary/preview/issue 403 without projectFinancials; money absent for technician on progress summary |
| T4 | Security | classify `/api/public/amendment/*`, `/api/public/completion/*` as `public-token`, `/api/cron/invoice-schedule` as `cron`, all others `company`; add params `workItemId, amendmentId, reportId, reservationId, entryId, token` to `tests/security/id-params.ts`; tenant matrix; token reuse after decision, expiry 410, cancel invalidation, rate limits; mass assignment of `status, number, totals, invoicedQuantity, invoiceKind, companyId` ignored; signature data URL size/type limits |
| T5 | E2E (desktop-chrome, mobile-chrome Pixel 7, mobile-safari iPhone 14) | Full money journey on the seeded project (10,000 € item): manager issues 30% advance → technician on mobile records 40% → manager issues progress #1 (asserts 2,800.00 HT / 3,276.00 TTC on screen and in PDF text) → technician reports extra work with photo → manager prices 12 × 100 € and sends → customer opens public link (fresh context), signs → contract total shows 11,200.00 → progress 75% + 9 units → progress #2 (3,221.43 / 3,769.07) → record payments → summary shows Outstanding 1,769.07 and Remaining 2,178.57 → final invoice 2,178.57 / 2,548.93 → credit note 200 € on progress #1 updates Remaining → completion report signed on site on the phone (canvas drawn with mouse/touch steps) → signed PDF appears in project Documents and client record. Also: refusal path for an amendment; technician never sees money on Progress tab |
| T6 | A11y | axe on Progress, Amendments (list/detail), Billing tab + wizard, Completion editor, public amendment & completion pages: 0 serious/critical; keyboard can complete the invoice wizard; signature pad has an accessible "typed name" alternative label and a clear button |
| T7 | Perf | extend perf seed: 300 projects × 60 work items (18k), 40 progress entries per active item, 1,500 project invoices; budgets: progress summary ≤ 300 ms p95, billing summary ≤ 400 ms, billing preview ≤ 500 ms, progress batch (300 entries) ≤ 800 ms, invoice PDF (200 progress lines) ≤ 2 s; `expectIndexUsed` on ProgressEntry/Invoice project queries |
| T8 | Regression | M00 baseline green; standard invoice PDF visual snapshot unchanged; existing deposit payment link flow unchanged; reminders never send for credit notes; accountant exports totals with credit notes negative |

Seed additions (append only): Alpha project "Résidence Test" from an accepted quote with WI-1 (100 m² × 100 €, 17%) plus 3 multi-VAT items on a second project; CompanySettings.billing defaults; one ProgressEntry history; one reported amendment; one schedule with 3 entries; Beta: one project + amendment token (for cross-tenant tests).

## 9. Manual QA checklist

- [ ] Reproduce worked example §5.1 by hand on staging. Every number on screen and in the PDFs matches the table to the cent.
- [ ] Invoice numbers stay one continuous FAC series across advance/progress/final; the credit note gets AV-YYYY-001.
- [ ] Try to edit an issued progress invoice → blocked with a clear message; credit note path works.
- [ ] Amendment PDF shows original contract, this amendment and new contract total; customer signs on a real phone; the original quote PDF is byte-identical before and after.
- [ ] Refuse an amendment → work items unchanged, manager notified.
- [ ] Record progress on a phone in the sun (large inputs, comma decimals "12,5" accepted).
- [ ] Technician account: no amounts anywhere (Progress tab, amendment report form).
- [ ] Schedule an advance for today → next morning (or run `/api/cron/invoice-schedule` with the secret) a proposal notification arrives; **no invoice is created until a manager issues it**.
- [ ] Send an invoice to 3 recipients → all 3 receive it.
- [ ] Completion signed on site → PDF in project Documents and in the client record; try to modify → impossible; new version works.
- [ ] Accountant portal and exports: credit note appears negative; dashboard revenue correct.

## 10. Pitfalls

- **Never** compute invoice amounts on the client or trust preview numbers. `issue` recomputes everything.
- Use the **difference of rounded cumulative values** (`lineValue(cumulative) − lineValue(previous)`) for progress lines. Rounding each period's quantity separately drifts by cents.
- Don't add `"draft"` to `INVOICE_STATUS`: proposals live in `InvoiceSchedule` until issued. Existing code assumes every invoice is issued.
- Don't store the advance deduction as a negative `lineItem`: the existing schema has `min` constraints and other code sums `lineItems`. Keep it in `advanceRecovery` and render it in the PDF.
- Credit notes are positive documents with negative meaning. Every aggregate must handle `invoiceKind:"credit_note"` (B7). Grep for `Invoice.aggregate` and `Invoice.find` to be sure.
- Removing quantities that were already invoiced needs a credit note, not an amendment (409).
- The existing Stripe "deposit" feature remains for standard invoices; don't route construction advances through it.
- Amendments are generic (`parentType`). Don't hardcode construction wording in the model; wording comes from i18n/terminology.
- Signed PDFs (amendment, completion) are written once; store their sha256 and never regenerate them in place.
- Public pages run without a session. Resolve the company from the token record and never expose internal notes, costs or user emails.

## 11. Gate

01-TESTING-STRATEGY.md §8, all green, plus coverage report showing **100% branches** for `lib/construction/project-finance.ts`, `amendment-state.ts` and the completion state helper. Tag `m07-done`.
