# M02: Custom Fields, Numbering, Workflows & Company Defaults

| | |
|---|---|
| Client day | Days 1–2 (part 2 of 2; M01 is part 1) |
| Addendum | §13 "customise fields… configurable workflows"; proposal Days 1–2 (custom fields, numbering, custom workflows, company settings) |
| Depends on | M01 (`companyId` everywhere, `Counter`, `authorizeCompanyRoute` with `feature`) |
| Effort | ~6–8 h |
| Branch | `milestone/m02-fields-numbering-workflows` |

## 1. Goal (what the client gets)

- Each company admin creates **their own fields** on clients, suppliers, products (catalogue), quotes, invoices, projects and tasks. Types: text, number, date, list, yes/no, amount + unit (m², hours, …). The fields appear in **forms**, in **lists (with filters)**, on **PDFs** when chosen, and in **exports**.
- Each company chooses its **own numbering format** for quotes and invoices. Invoice numbers stay **unique and continuous** (legal). Changing the format never renumbers issued documents.
- **Custom workflows:** each company defines its own steps (e.g. *To approve → Approved → Sent*), who can move a record forward, and simple automatic actions (notify someone; create a task, which becomes active once M03 `Task` exists).
- **Company defaults:** default payment terms, default VAT rate, standard texts and legal mentions on documents, email templates.

## 2. Current reality (verified in code)

- **No custom-field system exists.** Models are fixed schemas: `Client` (many identity/bank fields, `user` owner), `Supplier` (`category`, `tags`, `notes`…), `Catalogue` model in `db/models/Catelogue.ts` (`mongoose.model("Catalogue", CatalogueItemSchema)`, fields `name, priceExcludingTax, priceIncludingTax, vatRate, currency, type, description, attachment*`), `Quote`, `Invoice`.
- **Numbering:** quotes are `DEV-YYYY-NNN` (`QUOTE_NUMBER_REGEX` in `Quote.ts`, fields `quoteNumber, quoteNumberYear, quoteNumberSequence`, `QuoteSequence` model). Invoices are `FAC-YYYY-NNN` (`lib/invoice-number.ts`, `INVOICE_PREFIX = 'FAC'`, legacy `INV` accepted, fields `invoiceNumber, invoiceNumberYear, invoiceNumberSequence`). After M01 the sequence comes from `Counter` keys `invoice:<year>` / `quote:<year>`.
- **Statuses are hard-coded enums:** `Quote.status ∈ draft|sent|accepted|refused|rejected` (+ `signedStatus`, `statusHistory`), `Invoice.status ∈ unpaid|partial_paid|paid|overdue`. These drive payments, signing, reminders and dashboards, so **custom workflow steps must NOT replace them**. They are a separate, additional field `workflowStep`.
- **Company-level settings today:** `CompanyProfile` (identity, address, VAT/RCS numbers, IBAN, logo; owner `user`), `ReminderSettings` (offsets, reminder templates soft/medium/firm/formalNotice, late fee, legal notice, channels; owner `userId`). `Quote.paymentTerms` (string ≤ 500) and `Quote.validityDays` (default 30) are per document. Settings UI lives in `app/settings/page.tsx` (sections `payments | reminders | templates | recurrence | company`), with sub-pages `app/settings/{expenses,reminders,roles,stripe,users}`. Settings APIs today: `app/api/settings/{role-matrix,users}`, `app/api/cprofile`, `app/api/reminders/settings`.
- **PDFs:** `lib/pdf/QuotePdfTemplate.tsx` (`CompanyData`, `QuoteLineItem`, `QuoteData`, `QuotePdfTemplateProps`) and `lib/pdf/InvoicePdfTemplate.tsx` (`InvoiceCompanyData`, `InvoiceLineItem`, `InvoicePaymentItem`, `InvoiceData`).
- **Exports:** accounting exports use `xlsx` in `db/repository/accountant-exports.ts` (CSV/XLSX, localized FR headers like "Référence", "Tiers") via `app/api/exports/*` and `app/api/accountant/exports`. There is no generic "export this list" for clients/suppliers/catalogue yet.
- **Notifications:** `db/models/Notification.ts` with `NOTIFICATION_TYPES = ['reminder_sent','formal_notice_sent','recurrence_due','recurrence_generated']`.

## 3. Read before coding

`00-GROUND-RULES.md` §2–§8; `M01-*.md` §4–§5; `db/models/{Client,Supplier,Catelogue,Quote,Invoice,QuoteSequence,CompanyProfile,ReminderSettings,Notification,Counter,RoleMatrix}.ts`; `lib/invoice-number.ts`; `lib/price.ts`; `lib/quote-calculations.ts`; `lib/pdf/QuotePdfTemplate.tsx`; `lib/pdf/InvoicePdfTemplate.tsx`; `db/repository/{client,supplier,catalogue,quote,cprofile,role-matrix,accountant-exports}.ts`; `app/api/{clients,suppliers,catalogue,quotes,invoices,cprofile,reminders}/**`; `app/api/quotes/next-number/route.ts`; `app/api/invoices/next-number/route.ts`; `app/settings/page.tsx`; `app/settings/roles/page.tsx` (UI pattern for matrices); `components/quotes/{QuoteForm,LineItemsBuilder,QuoteTable}.tsx`; `components/invoices/{InvoiceForm,InvoiceTable}.tsx`; `components/app-sidebar.tsx`; `components/data-table.tsx`; `lib/permissions.ts`; `lib/role-matrix.ts`; `lib/company-features.ts`; `lib/i18n/messages.ts`; `emails/template.ts`; `lib/email.ts`.

## 4. Data model

### 4.1 `CustomFieldDefinition` (`db/models/CustomFieldDefinition.ts`)

```ts
{
  companyId:   { type: ObjectId, ref: "Company", required: true, index: true },
  entity:      { type: String, required: true, enum: ["client","supplier","catalogue","quote","invoice","project","task"] },
  key:         { type: String, required: true, match: /^[a-z][a-z0-9_]{1,39}$/ }, // immutable after create
  label:       { en: { type: String, required: true, maxlength: 80 }, fr: { type: String, required: true, maxlength: 80 } },
  type:        { type: String, required: true, enum: ["text","number","date","list","boolean","amount_unit"] },
  options:     [{ value: { type: String, required: true }, label: { en: String, fr: String }, archived: { type: Boolean, default: false } }], // list only
  multiple:    { type: Boolean, default: false },            // list only
  unit:        { type: String, default: null, maxlength: 16 },// amount_unit default unit (m², h, kg…)
  allowedUnits:[{ type: String, maxlength: 16 }],              // amount_unit: optional choice list
  decimals:    { type: Number, default: 2, min: 0, max: 3 },  // number / amount_unit
  required:    { type: Boolean, default: false },
  helpText:    { en: String, fr: String },
  showInForm:  { type: Boolean, default: true },
  showInList:  { type: Boolean, default: false },
  filterable:  { type: Boolean, default: false },
  showOnPdf:   { type: Boolean, default: false },              // quote/invoice/project only
  includeInExport: { type: Boolean, default: true },
  order:       { type: Number, default: 0 },
  archivedAt:  { type: Date, default: null },                  // never hard delete: values stay on records
  createdBy:   { type: ObjectId, ref: "User", required: true },
  updatedBy:   { type: ObjectId, ref: "User", default: null },
}
timestamps: true
indexes: { companyId: 1, entity: 1, key: 1 } unique; { companyId: 1, entity: 1, archivedAt: 1, order: 1 }
```

Limit: max **50 active definitions per entity per company** (validated in repository).

### 4.2 Custom values on records

Add to `Client`, `Supplier`, `Catalogue`, `Quote`, `Invoice` (and in M03 to `Project`, `Task`):

```ts
customFields: { type: mongoose.Schema.Types.Mixed, default: {} }
// shape: { [key]: string | number | boolean | string[] | { value: number, unit: string } | ISO date string | null }
```

Index for filtering is created **on demand** per (company, entity, key) only when a definition is `filterable`: not as Mongo indexes per key (too many). Filtering uses `{ companyId, ["customFields."+key]: … }` and stays within budget because the `companyId` index narrows the set. The perf test proves this (see T6).

### 4.3 `CompanySettings` (`db/models/CompanySettings.ts`): one per company

```ts
{
  companyId: { type: ObjectId, ref: "Company", required: true, unique: true },
  numbering: {
    quote:   { pattern: { type: String, default: "DEV-{YYYY}-{SEQ:3}" }, resetPolicy: { type: String, enum: ["yearly","never"], default: "yearly" } },
    invoice: { pattern: { type: String, default: "FAC-{YYYY}-{SEQ:3}" }, resetPolicy: { type: String, enum: ["yearly","never"], default: "yearly" } },
    history: [{ docType: { type: String, enum: ["quote","invoice"] }, pattern: String, resetPolicy: String, changedAt: Date, changedBy: ObjectId }],
  },
  defaults: {
    paymentTermsDays:   { type: Number, default: 30, min: 0, max: 365 },
    paymentTermsText:   { en: { type: String, default: null, maxlength: 500 }, fr: { type: String, default: null, maxlength: 500 } },
    quoteValidityDays:  { type: Number, default: 30, min: 1, max: 365 },
    defaultVatRate:     { type: Number, default: 17, min: 0, max: 100 }, // Luxembourg standard rate; editable
    allowedVatRates:    { type: [Number], default: [0, 3, 8, 14, 17] },
    currency:           { type: String, default: "EUR" },
  },
  documentTexts: {
    quoteIntro:     { en: String, fr: String },
    quoteFooter:    { en: String, fr: String },
    invoiceFooter:  { en: String, fr: String },
    legalMentions:  { en: String, fr: String },   // printed on every quote/invoice PDF
    termsAndConditions: { en: String, fr: String },
  },
  emailTemplates: {
    quoteSend:   { subject: { en: String, fr: String }, body: { en: String, fr: String } },
    invoiceSend: { subject: { en: String, fr: String }, body: { en: String, fr: String } },
    // reminder templates stay in ReminderSettings (do not duplicate)
  },
  updatedBy: { type: ObjectId, ref: "User", default: null },
}
timestamps: true
```

Template variables allowed in email templates: `{{clientName}} {{documentNumber}} {{amount}} {{dueDate}} {{companyName}} {{link}}`. Reuse `lib/reminders/substitute-variables.ts` style; unknown variables are rejected by the validator.

### 4.4 `WorkflowDefinition` (`db/models/WorkflowDefinition.ts`)

```ts
{
  companyId: { type: ObjectId, ref: "Company", required: true, index: true },
  entity:    { type: String, required: true, enum: ["client","supplier","quote","invoice","project","task"] },
  name:      { en: { type: String, required: true }, fr: { type: String, required: true } },
  isActive:  { type: Boolean, default: true },
  steps: [{
    key:   { type: String, required: true, match: /^[a-z][a-z0-9_]{1,39}$/ },
    label: { en: { type: String, required: true }, fr: { type: String, required: true } },
    color: { type: String, enum: ["gray","blue","amber","green","red","purple"], default: "gray" },
    order: { type: Number, required: true },
    isInitial: { type: Boolean, default: false },
    isFinal:   { type: Boolean, default: false },
  }],
  transitions: [{
    from: { type: String, required: true },   // step key
    to:   { type: String, required: true },   // step key
    allowedRoles: [{ type: String, enum: COMPANY_ASSIGNABLE_ROLES }], // empty = anyone with module "edit"
    requireComment: { type: Boolean, default: false },
  }],
  automations: [{
    trigger: { onEnterStep: { type: String, required: true } },
    action: {
      type: { type: String, enum: ["notify_users","notify_roles","create_task"], required: true },
      userIds: [ObjectId], roles: [String],
      taskTitle: { en: String, fr: String }, taskAssigneeId: { type: ObjectId, default: null }, taskDueInDays: { type: Number, default: null },
    },
    isActive: { type: Boolean, default: true },
  }],
  createdBy: ObjectId, updatedBy: ObjectId,
}
timestamps: true
indexes: { companyId: 1, entity: 1, isActive: 1 } — at most ONE active workflow per entity per company (enforced in repository, inside a transaction)
```

Add to `Client`, `Supplier`, `Quote`, `Invoice` (and M03 `Project`, `Task`):

```ts
workflowStep: { type: String, default: null },
workflowHistory: [{ from: String, to: String, by: { type: ObjectId, ref: "User" }, at: Date, comment: String }],
```

Index: `{ companyId: 1, workflowStep: 1, updatedAt: -1 }` on each of those models.

### 4.5 Permission & feature registration

- Add moduleKeys `customFields`, `workflows` (defaults per 00-GROUND-RULES §4.1) to `ROLE_MATRIX_MODULES`, `PermissionModuleKey`, `getDefaultModulePermissions`.
- Add feature keys `customFields`, `workflows` (default `true`) to `Company.featureFlags` schema, `COMPANY_FEATURE_KEYS`, `DEFAULT_COMPANY_FEATURE_FLAGS`, `normalizeCompanyFeatureFlags`.
- Company defaults and numbering use moduleKey `settings` (existing) with action `manage`.
- Add `NOTIFICATION_TYPES`: `'workflow_step_changed'`, `'workflow_automation'`.

## 5. Backend steps

### B1: Registration of modules, features, notification types

```
Implement M02/B1.
1. In lib/permissions.ts add "customFields" and "workflows" to PermissionModuleKey and set defaults in getDefaultModulePermissions exactly as in docs/milestones/00-GROUND-RULES.md §4.1 (administrator manage-all; manager view; read_only view; others none). super_admin inherits administrator behaviour.
2. In db/repository/role-matrix.ts add both keys to ROLE_MATRIX_MODULES. Existing RoleMatrix rows without these keys must fall back to defaults (verify normalizeRoleMatrixRow handles missing keys).
3. In lib/company-features.ts and db/models/Company.ts add feature keys customFields and workflows (default true) to the schema default, COMPANY_FEATURE_KEYS, DEFAULT_COMPANY_FEATURE_FLAGS and normalizeCompanyFeatureFlags. Existing companies without the key resolve to true.
4. In db/models/Notification.ts append 'workflow_step_changed' and 'workflow_automation' to NOTIFICATION_TYPES (append only).
5. Add i18n keys for the role-matrix labels of the new modules (EN+FR) where app/settings/roles/page.tsx reads module labels.
Tests: tests/unit/permissions/m02-defaults.test.ts (table: every role × {customFields, workflows} × 6 actions = expected booleans); tests/unit/company-features.test.ts (missing keys → true).
Run: npm run test:unit && npx tsc --noEmit.
```

### B2: Custom field definitions: model, validators, repository, API

```
Implement M02/B2.
1. Create db/models/CustomFieldDefinition.ts exactly per M02 §4.1.
2. Create validators/custom-field.schema.ts: createCustomFieldSchema, updateCustomFieldSchema (key and type and entity are NOT updatable; options can be added/relabelled/archived but never removed if used), reorderCustomFieldsSchema ({ entity, orderedIds[] }), listCustomFieldsQuerySchema ({ entity, includeArchived? }). Labels require both en and fr (non-empty, trimmed, ≤80). list type requires ≥1 option, unique option values. amount_unit requires unit.
3. Create lib/custom-fields/values.ts (pure, no DB):
   - buildValueSchema(definitions): returns a Zod object schema for record.customFields: per type text→string≤2000, number→number (decimals respected via roundQty/roundMoney from lib/money.ts), date→ISO date string (YYYY-MM-DD), list→one of active option values (or array if multiple), boolean→boolean, amount_unit→{ value:number, unit:string in allowedUnits∪[unit] }. required→non-null. Unknown keys → stripped (never stored). Archived definitions: existing values are kept untouched on update when not sent.
   - formatCustomValue(def, value, locale): display string (dates via dayjs locale, numbers via Intl, list labels in locale, booleans Yes/No | Oui/Non, amount_unit "12,5 m²" in fr).
   - buildCustomFieldFilter(def, raw): converts a query string value to a Mongo condition on "customFields.<key>": text → case-insensitive escaped regex (escape with a helper, max 100 chars); number/amount_unit → {gte,lte} on value (amount_unit uses "customFields.<key>.value"); date → range; list → $in; boolean → equality. Rejects anything else (Zod).
4. Create db/repository/custom-field.ts: listDefinitions({companyId, entity, includeArchived}), createDefinition({companyId, userId, payload}) (enforces 50 active/entity limit, unique key → 409), updateDefinition({companyId, id, userId, payload}), archiveDefinition, restoreDefinition, reorder({companyId, entity, orderedIds}) (ids must all belong to company+entity → else 400). Every write creates an AuditLog entry using buildFieldDiff from lib/audit.ts.
5. Routes (all via authorizeCompanyRoute with feature "customFields"):
   - GET  /api/custom-fields?entity=… → moduleKey "customFields" action "view". ALSO allowed for any user who has "view" on the target entity's module (clients/suppliers/catalogue/quotes/invoices/projects/tasks) because forms need the definitions: implement as: try customFields:view, else entity-module:view; read-only definitions payload.
   - POST /api/custom-fields → customFields:manage (201).
   - PATCH /api/custom-fields/[id] → customFields:manage.
   - POST /api/custom-fields/[id]/archive and /restore → customFields:manage.
   - PUT  /api/custom-fields/reorder → customFields:manage.
6. Classify the new routes as "company" in tests/security/route-classification.ts and add param "id" → seeded custom field id in tests/security/id-params.ts (extend scripts/seed-test.ts: Alpha and Beta each get 3 definitions on client: text "site_code", list "segment", amount_unit "surface"(m²)).
Tests:
- tests/unit/custom-fields/values.test.ts: table-driven for every type: valid, invalid, required, decimals rounding, list archived option rejected on new value but kept on existing value, unknown keys stripped, French formatting ("12,5 m²", "Oui").
- tests/unit/custom-fields/filters.test.ts: regex escaping ("a.*b" literal), operator injection ({"$gt":""}) rejected, ranges.
- tests/integration/custom-fields/repository.test.ts: CRUD, 409 duplicate key, limit 50, reorder rejects foreign ids, audit entries written, company isolation.
- tests/api/custom-fields.spec.ts: 401/403 (standard_user cannot POST)/403 feature off/400 shapes/404 other company/201 happy path; GET allowed for secretary on entity=client (has clients:view).
Run: npm run test:unit && npm run test:int && npm run test:api && npm run test:security.
```

### B3: Custom values on records (write, read, filter, export)

```
Implement M02/B3.
1. Add customFields (Mixed, default {}) and workflowStep/workflowHistory (M02 §4.4) to Client, Supplier, Catalogue (db/models/Catelogue.ts), Quote, Invoice. Add index { companyId: 1, workflowStep: 1, updatedAt: -1 }. Do not touch existing fields.
2. Create lib/custom-fields/server.ts: validateRecordCustomFields({ companyId, entity, input, existing }) loads ACTIVE definitions (cache per request), builds the Zod schema with buildValueSchema, merges with existing values (keeps values of archived definitions), returns the clean object or a validation error shaped like buildValidationError with paths "customFields.<key>".
3. In the create/update routes of clients, suppliers, catalogue, quotes, invoices: accept optional body.customFields, validate with validateRecordCustomFields, persist. Responses already return the record. Make sure customFields is included (lean docs include it automatically; check list projections .select(...) and ADD customFields where lists select explicit fields).
   Issued invoices are immutable: on an invoice that is already issued, custom field values may only be changed if the definition is showOnPdf=false (they are internal metadata). Otherwise 409 "invoice.immutable".
4. List filtering: in the list routes of those 5 entities accept query params cf.<key>=value (and cf.<key>.min / cf.<key>.max for number/amount_unit/date). Parse with buildCustomFieldFilter using only definitions with filterable=true (others → 400). Combine with the existing filters with $and. companyId filter stays first.
5. Exports: create lib/custom-fields/export.ts: appendCustomFieldColumns(rows, records, definitions, locale) adding one column per definition with includeInExport=true, header = label in locale, value = formatCustomValue. Add a generic list export endpoint per entity: GET /api/{clients,suppliers,catalogue,quotes,invoices}/export?format=csv|xlsx&...same filters... using xlsx (reuse the CSV/XLSX writing helpers/pattern in db/repository/accountant-exports.ts; extract shared writer to lib/exports/table-export.ts without changing accounting export output). Permission: moduleKey of the entity, action "export". Max 10 000 rows (else 413 with message to narrow filters).
6. Classify the 5 export routes; no new id params.
Tests:
- tests/integration/custom-fields/record-values.test.ts: create client with valid values; invalid → 400 with path customFields.surface; archived definition value preserved on update; unknown key stripped; issued invoice + showOnPdf field → 409.
- tests/integration/custom-fields/filtering.test.ts: filter clients by list/number range/date range/text; non-filterable key → 400; other company's records never returned.
- tests/api/exports-custom-fields.spec.ts: CSV and XLSX contain custom columns with FR headers when locale fr; read_only role without export permission → 403; 10 001 rows → 413 (use a small configurable limit via env in test).
- Regression: existing quote/invoice/client E2E still green.
Run: npm run test:int && npm run test:api && npm run test:e2e -- tests/e2e/regression.
```

### B4: Custom fields on PDFs

```
Implement M02/B4.
1. Extend QuoteData in lib/pdf/QuotePdfTemplate.tsx and InvoiceData in lib/pdf/InvoicePdfTemplate.tsx with an optional customFieldRows?: { label: string; value: string }[] (already formatted). Render them as a compact two-column block under the client/document info block, only when non-empty. Keep existing layout pixel-stable when empty.
2. Where quote/invoice PDFs are built (find all call sites of these templates: routes, email sending, reminders lib/reminders/formal-notice.ts), compute customFieldRows from definitions with showOnPdf=true for that entity, in the document's locale, in definition order.
3. Also add documentTexts (M02 §4.3) once B6 exists. Leave a typed optional prop legalMentions?: string and footerText?: string now, rendered only when provided.
Tests:
- tests/unit/pdf/custom-field-rows.test.ts: builder returns ordered, formatted rows; hidden when showOnPdf=false.
- tests/integration/pdf/quote-pdf.test.ts: render a quote PDF with 2 custom fields via @react-pdf/renderer renderToBuffer; assert buffer > 1KB and, using pdf-to-img text-free check, at least that rendering does not throw; render without custom fields produces the same byte length ±2% as before (layout stability smoke).
Run: npm run test:unit && npm run test:int.
```

### B5: Per-company numbering formats

```
Implement M02/B5. Build on M01 Counter (db/repository/counter.ts nextSequence/peekSequence).
1. Create db/models/CompanySettings.ts per M02 §4.3 (numbering part now; defaults/documentTexts/emailTemplates fields also declared now with defaults).
2. Create lib/numbering/pattern.ts (pure):
   - Allowed tokens: {PREFIX} (not needed if literal), {YYYY}, {YY}, {MM}, {SEQ:n} with n 1–8. Literal chars allowed: A–Z a–z 0–9 - _ / . and space. Exactly ONE {SEQ:n} required. If resetPolicy is "yearly" the pattern MUST contain {YYYY} or {YY} (else invalid: numbers would collide across years). Max length 40.
   - validatePattern(pattern, resetPolicy) → { ok } | { ok:false, code }.
   - renderNumber(pattern, { date, seq }) → string (seq padded to n, longer seq allowed, never truncated).
   - counterKey(docType, pattern, resetPolicy, date) → "invoice:2026" for yearly, "invoice:all" for never. IMPORTANT: counter keys depend only on docType + reset period, NOT on the pattern text, so changing the visual format CONTINUES the same sequence (continuity).
   - previewExamples(pattern, resetPolicy) → 3 sample numbers.
3. Refactor invoice and quote number allocation (the functions M01 rewrote) to: load CompanySettings (create with defaults if missing; default patterns reproduce exactly DEV-YYYY-NNN and FAC-YYYY-NNN), seq = nextSequence({companyId, key: counterKey(...)}), number = renderNumber(...). Store invoiceNumberYear/Sequence and quoteNumberYear/Sequence exactly as today (year of the document date, sequence = seq).
   Unique index (companyId, invoiceNumber) from M01 protects against duplicates; on E11000 retry allocation once, then 409.
4. Existing parsers (parseInvoiceNumber, QUOTE_NUMBER_REGEX) must keep working for legacy numbers; new formatted numbers are stored as-is and are NOT re-parsed for allocation anymore (the Counter is the source of truth).
5. Changing a pattern: PUT /api/settings/numbering (moduleKey "settings", action "manage") body { quote?: {pattern, resetPolicy}, invoice?: {pattern, resetPolicy} }:
   - validate; append to numbering.history; NEVER update issued documents.
   - Changing invoice resetPolicy from "yearly" to "never" (or back) mid-year is allowed only if no invoice has been issued in the current year with the current policy; otherwise 409 "numbering.resetPolicyLocked" (prevents gaps/duplicates).
   - GET /api/settings/numbering returns current patterns, policy, next preview numbers (peekSequence + 1, rendered), history.
6. Keep GET /api/invoices/next-number and /api/quotes/next-number response shapes, now rendered with the company pattern.
Tests:
- tests/unit/numbering/pattern.test.ts: valid/invalid patterns (no SEQ, two SEQ, yearly without year, illegal chars, too long), rendering padding (SEQ:3 with 7 → 007, with 1234 → 1234), YY/MM, counterKey independence from pattern text.
- tests/integration/numbering/allocation.test.ts: default company produces FAC-2026-001… identical to legacy; switch pattern to "F{YY}/{SEQ:5}" after 3 invoices → next is F26/00004 (continuity); 50 concurrent allocations unique and continuous; resetPolicy change locked after issuance → 409; issued invoices unchanged after pattern change; other company independent.
- tests/api/numbering.spec.ts: manager → 403 (no settings:manage), admin → 200, invalid pattern → 400 with code.
Run: npm run test:unit && npm run test:int && npm run test:api.
```

### B6: Company defaults, document texts, email templates

```
Implement M02/B6.
1. db/repository/company-settings.ts: getCompanySettings(companyId) (upsert with defaults; cached per request), updateCompanyDefaults, updateDocumentTexts, updateEmailTemplates. Audit every change (buildFieldDiff).
2. validators/company-settings.schema.ts: defaults (paymentTermsDays 0–365, defaultVatRate ∈ allowedVatRates, allowedVatRates unique 0–100 max 10 entries), documentTexts (each ≤ 4000 chars, plain text with line breaks; strip HTML), emailTemplates (subject ≤ 200, body ≤ 5000, only allowed {{variables}} from M02 §4.3, else 400 listing unknown variables).
3. Routes (moduleKey "settings"; GET action "view", PUT action "manage"):
   - GET/PUT /api/settings/company-defaults → { defaults, documentTexts, emailTemplates }.
4. Apply defaults (server-side, only when the client didn't send the field):
   - New quote: paymentTerms ← paymentTermsText[locale], validityDays ← quoteValidityDays; line vatRate default ← defaultVatRate (UI also pre-fills).
   - New invoice: dueDate ← date + paymentTermsDays when not provided.
   - Quote/Invoice PDFs: pass legalMentions + footer texts (B4 props) in the document locale.
   - Quote and invoice send emails (lib/email.ts sendQuoteEmail / sendInvoice): when the company has a custom template for that locale, use it (substitute variables with the same helper style as lib/reminders/substitute-variables.ts); otherwise current behaviour unchanged. ALWAYS keep the signing/payment link: if the template lacks {{link}}, append the link paragraph (same idea as ensureReminderBodyHasPaymentLink).
5. Do NOT move or duplicate ReminderSettings templates.
Tests:
- tests/unit/company-settings/templates.test.ts: unknown variable rejected; link appended when missing; substitution escapes HTML in values.
- tests/integration/company-settings/defaults.test.ts: new quote gets defaults; explicit values win; new invoice dueDate = date + 45 when paymentTermsDays=45; email outbox (EMAIL_TRANSPORT=memory) uses the custom subject in FR for a FR client.
- tests/api/company-defaults.spec.ts: permission matrix (admin manage, manager view-only → 403 on PUT, standard_user → 403 on GET), 400 shapes, mass-assignment of companyId ignored.
Run: npm run test:unit && npm run test:int && npm run test:api.
```

### B7: Workflow engine

```
Implement M02/B7.
1. Create db/models/WorkflowDefinition.ts per M02 §4.4.
2. Create lib/workflows/engine.ts (pure): validateDefinition(def) (≥2 steps, unique step keys, exactly one isInitial, ≥1 isFinal, transitions reference existing steps, no transition from a final step, no duplicate from→to, automations reference existing steps); canTransition({ def, from, to, role, hasEditPermission }) → { ok } | { ok:false, code: "workflow.invalidTransition" | "workflow.roleNotAllowed" | "workflow.commentRequired" }; initialStep(def).
3. db/repository/workflow.ts: list/get/create/update/activate/deactivate (one active per entity per company, enforced in a transaction; activating deactivates the previous one). Editing an active workflow: steps can be added/relabelled/reordered; a step can be removed ONLY if no record of that company+entity is currently in it (count query) → else 409 "workflow.stepInUse".
   transitionRecord({ companyId, entity, recordId, to, userId, role, comment }): loads the record with { _id, companyId } (404 otherwise), checks canTransition, $set workflowStep + $push workflowHistory atomically with a condition on the current step (optimistic: filter includes workflowStep: from; 0 modified → 409 "workflow.concurrentChange"), writes AuditLog, emits activity event, then runs automations (B8).
   When a record of an entity with an active workflow is CREATED (clients, suppliers, quotes, invoices, and later projects/tasks), set workflowStep = initialStep (hook in each create repository function; one shared helper applyInitialWorkflowStep).
4. Routes (feature "workflows"):
   - GET /api/workflows?entity= (workflows:view OR entity-module:view), POST /api/workflows (workflows:manage), GET/PATCH /api/workflows/[id] (view/manage), POST /api/workflows/[id]/activate and /deactivate (manage).
   - POST /api/workflows/transition { entity, recordId, to, comment? } → authorize with the ENTITY's moduleKey action "edit" (feature "workflows"), then engine role check.
5. Register routes + params (id → seeded workflow id; extend seed: Alpha has an active quote workflow "To approve → Approved → Sent" with transition To approve→Approved allowed only for administrator/manager).
Tests:
- tests/unit/workflows/engine.test.ts: every validation rule; canTransition matrix (role allowed/denied, comment required, invalid edge).
- tests/integration/workflows/repository.test.ts: single active per entity; step removal blocked when in use; transition writes history+audit; concurrent transitions → exactly one succeeds, other 409; initial step set on create; other company's recordId → 404.
- tests/api/workflows.spec.ts: contract tests incl. secretary cannot approve (403 roleNotAllowed shape), comment required → 400.
Run: npm run test:unit && npm run test:int && npm run test:api && npm run test:security.
```

### B8: Workflow automations (notify, create task)

```
Implement M02/B8.
1. lib/workflows/automations.ts: runAutomations({ companyId, entity, record, def, toStep, actorId }) executes active automations whose trigger.onEnterStep === toStep:
   - notify_users: create Notification (type 'workflow_automation') for each userId that belongs to the SAME company (others silently skipped and logged).
   - notify_roles: resolve users of the company with those roles (not revoked/suspended), create notifications.
   - create_task: if the Task model exists (M03), create a Task linked to the record (relatedType=entity, relatedId) with title in company default locale, assignee (must be same company), due date = now + taskDueInDays. If the Task model does not exist yet, record a skipped automation in AuditLog with reason "task_module_unavailable" and do not throw.
   - Every automation run writes an AuditLog entry (action "workflow.automation", success/failure).
2. Failures in automations NEVER roll back the transition (log + continue). Max 10 automations per step (validator).
3. Notifications show in the existing bell (components/notifications-bell.tsx): add display text for the new types in EN+FR using the record type and the step label.
Tests:
- tests/integration/workflows/automations.test.ts: notify_users creates notifications only for same-company users; notify_roles resolves correctly; create_task skipped cleanly before M03 (assert audit reason); failing automation does not undo transition.
Run: npm run test:int.
```

## 6. Frontend steps

### F1: Settings navigation for the new sections

```
Implement M02/F1.
1. In app/settings/page.tsx (SettingsCenterSection) and the settings layout app/settings/layout.tsx, add entries (only visible when the user has the permission AND feature):
   - "Custom fields" → /settings/custom-fields (customFields:view)
   - "Numbering" → /settings/numbering (settings:manage)
   - "Workflows" → /settings/workflows (workflows:view)
   - "Company defaults" → /settings/company-defaults (settings:view)
   Use the same card style as existing sections (Card, CardHeader, CardTitle, CardDescription, lucide icons: ListPlusIcon, HashIcon, WorkflowIcon/GitBranchIcon, FileTextIcon).
2. i18n keys (EN+FR) under settings.sections.customFields|numbering|workflows|companyDefaults { title, description }. FR examples: "Champs personnalisés", "Numérotation", "Flux de validation", "Paramètres par défaut".
3. data-testid: settings-nav-custom-fields, settings-nav-numbering, settings-nav-workflows, settings-nav-company-defaults.
4. Mobile 360px: cards stack in one column; no horizontal scroll.
```

### F2: `/settings/custom-fields` manager

```
Implement M02/F2. Page app/settings/custom-fields/page.tsx + hook hooks/useCustomFields.ts (SWR key /api/custom-fields?entity=<e>&includeArchived=<b>).
UI:
- Tabs (components/ui/tabs) per entity: Clients, Suppliers, Products, Quotes, Invoices, Projects, Tasks (Projects/Tasks tabs show an info empty state "Available once the Business Center is enabled" until M03 routes exist: detect via 404 on their list endpoints or a feature flag).
- List of definitions with drag handle (@dnd-kit/sortable, same pattern as existing dnd usage) → PUT /api/custom-fields/reorder; label (in current locale), type badge, flags chips (Form/List/Filter/PDF/Export), required badge, actions Edit / Archive / Restore.
- "Add field" opens a Sheet (components/ui/sheet) on desktop and a Drawer (vaul via components/ui/drawer) on mobile (<768px via hooks/use-mobile.ts). Form with react-hook-form + createCustomFieldSchema: label EN, label FR, key (auto-slug from EN label, editable only on create, read-only after), type select, conditional sections (options editor for list with add/reorder/archive; unit + allowed units for amount_unit; decimals for number), toggles (Switch) for required/showInForm/showInList/filterable/showOnPdf (hidden for client/supplier/catalogue/task)/includeInExport, help texts.
- Live preview panel rendering the field as it will appear (uses F3's <CustomFieldInput/>).
- Archive confirmation (AlertDialog) explaining values are kept.
- States: Skeleton while loading, EmptyState per tab with CTA, ErrorMessage with retry, toasts via sonner.
- Read-only mode when user lacks customFields:manage (inputs disabled, no add/edit buttons).
data-testid: cf-tab-<entity>, cf-add, cf-form-label-en, cf-form-label-fr, cf-form-key, cf-form-type, cf-form-submit, cf-row-<key>, cf-archive-<key>, cf-drag-<key>.
i18n namespace customFields.* EN+FR (all labels, type names: Texte, Nombre, Date, Liste, Oui/Non, Quantité + unité).
Mobile: list rows become cards; sheet becomes full-height drawer; drag handles ≥ 44px touch target.
```

### F3: Reusable custom field components + integration into existing forms and lists

```
Implement M02/F3.
1. components/custom-fields/CustomFieldInput.tsx: renders one definition with the right control (Input, Input type=number with step from decimals and inputMode="decimal", date Input, Select / multi checkboxes for list, Switch for boolean, number + unit Select for amount_unit). Integrates with react-hook-form via Controller; shows label (locale), required asterisk, helpText, error message.
2. components/custom-fields/CustomFieldsSection.tsx: given entity + value + onChange/RHF control → loads definitions (useCustomFields), renders showInForm fields in order in a responsive 2-col grid (1-col < 640px). Hidden entirely when there are none.
3. components/custom-fields/CustomFieldsFilterBar.tsx: chips/popover filters for filterable definitions producing cf.<key> query params (debounced 300ms); "Clear filters".
4. components/custom-fields/customFieldColumns.tsx: builds @tanstack/react-table column defs for showInList definitions using formatCustomValue.
5. Integrate WITHOUT changing existing field behaviour:
   - Client form/page (app/clients/*, find the create/edit component), supplier form (app/suppliers/*), catalogue form (app/catalogue/*), components/quotes/QuoteForm.tsx, components/invoices/InvoiceForm.tsx: add <CustomFieldsSection/> at the end of the main details block; include customFields in the submitted payload; map 400 errors with path customFields.<key> to the field.
   - Lists: components/quotes/QuoteTable.tsx, components/invoices/InvoiceTable.tsx, clients/suppliers/catalogue list tables: add custom columns (after existing columns, before actions) and the filter bar above the table; filters sync to URL search params.
   - Mobile card views of these lists: show up to 2 showInList custom values under the title.
   - Add an "Export" button (DropdownMenu: CSV / Excel) on clients, suppliers, catalogue, quotes, invoices lists when the user has export permission → calls the B3 export endpoints with current filters.
6. data-testid: cf-input-<key>, cf-filter-<key>, cf-filter-clear, list-export-csv, list-export-xlsx.
Run the regression E2E after integration; existing tests must still pass unchanged.
```

### F4: `/settings/numbering`

```
Implement M02/F4. Page app/settings/numbering/page.tsx + hooks/useNumberingSettings.ts.
- Two cards: Quotes, Invoices. Each: pattern input with token helper buttons ({YYYY} {YY} {MM} {SEQ:3}) that insert at cursor; reset policy RadioGroup (Every year / Never); live preview of the next 3 numbers (client-side renderNumber from lib/numbering/pattern.ts, same code as server); validation errors inline using the server codes mapped to i18n.
- A warning callout on Invoices: "Invoice numbers must stay continuous. Changing the format continues the current sequence; issued invoices keep their number." (EN+FR).
- History table (pattern, policy, changed at, by).
- Save → PUT; 409 resetPolicyLocked shows a clear explanation.
data-testid: numbering-quote-pattern, numbering-invoice-pattern, numbering-invoice-reset-yearly, numbering-invoice-reset-never, numbering-preview-invoice, numbering-save.
Mobile: cards stacked, token buttons wrap, preview below input.
```

### F5: `/settings/company-defaults`

```
Implement M02/F5. Page app/settings/company-defaults/page.tsx + hooks/useCompanyDefaults.ts. Tabs: "Payments & VAT", "Document texts", "Email templates".
- Payments & VAT: payment terms days (number), payment terms text EN/FR (Textarea), quote validity days, default VAT (Select from allowed rates), allowed VAT rates editor (chips add/remove).
- Document texts: EN/FR textareas side by side on desktop, language tabs on mobile, character counters, "Preview on PDF" link that opens the latest quote PDF preview with the unsaved texts (POST to a preview endpoint is NOT required: just save first then open the existing quote PDF route in a new tab).
- Email templates: for Quote sending and Invoice sending, subject+body EN/FR, a variables palette (click to insert {{clientName}} etc.), inline error listing unknown variables, note that the signing/payment link is always included.
- Prefill in forms: QuoteForm and InvoiceForm read GET /api/settings/company-defaults (hooks) to pre-fill VAT and payment terms on NEW documents only.
data-testid: defaults-payment-days, defaults-vat, defaults-save, texts-legal-en, texts-legal-fr, email-quote-subject-fr, email-insert-var-<name>.
```

### F6: `/settings/workflows` builder + record step control

```
Implement M02/F6.
1. Page app/settings/workflows/page.tsx + hooks/useWorkflows.ts: tabs per entity; shows the active workflow (or empty state "No workflow: records use standard statuses only").
   Builder (Sheet desktop / full drawer mobile): steps list (add, rename EN/FR, color select, reorder via @dnd-kit, mark initial/final), transitions editor as a matrix (rows=from, cols=to, cell toggle) + per-transition role multi-select and "comment required" switch, automations list (trigger step → action type; notify users (user multi-select from /api/settings/users), notify roles, create task (title EN/FR, assignee, due in days; disabled with tooltip until Business Center exists)).
   Visual preview: horizontal stepper (vertical on mobile) with colored steps.
   Save validates with the same engine (lib/workflows/engine.ts validateDefinition) client-side before PUT/POST; server errors displayed.
   Activate/Deactivate buttons with confirmation.
2. components/workflows/WorkflowStepControl.tsx: shown on the detail pages of clients, suppliers, quotes, invoices when an active workflow exists: current step badge (color + label), dropdown of ALLOWED next steps only (compute with canTransition for the user's role), comment dialog when required, history popover (who/when/comment). Optimistic UI is NOT allowed (server decides); show spinner, toast on success, refresh SWR.
   Do not alter the existing quote StatusChanger (components/quotes/StatusChanger.tsx): place the workflow control next to it, visually distinct (label "Internal step" / "Étape interne").
3. Lists: add a "Step" column + filter (workflowStep) on lists whose entity has an active workflow.
data-testid: wf-tab-<entity>, wf-add-step, wf-step-<key>, wf-transition-<from>-<to>, wf-save, wf-activate, wf-control, wf-next-<key>, wf-comment, wf-history.
```

## 7. Test steps

| ID | Layer | What |
|---|---|---|
| T1 | Unit | `values`, `filters`, `pattern`, `engine`, `templates`, permission defaults, PDF rows builder. 100 % branch coverage on `lib/numbering/**` and `lib/custom-fields/values.ts`. |
| T2 | Integration | definitions repo, record values, filtering, numbering allocation/continuity/concurrency, defaults application, workflow repo/transitions/concurrency, automations, PDF render. |
| T3 | API contract | `custom-fields`, `custom-fields/[id]`, `reorder`, `archive/restore`, entity `export` routes, `settings/numbering`, `settings/company-defaults`, `workflows`, `workflows/[id]`, `activate/deactivate`, `workflows/transition`: 401/403/403-feature/400/404-cross-company/2xx with response Zod schemas. |
| T4 | Security | classify all new routes; `id-params.ts` gains custom field id + workflow id; tenant-isolation matrix auto-covers them; mass assignment (`companyId`, `key` change, `entity` change on PATCH ignored/rejected); `cf.<key>` filter injection; transition on another company's record → 404; automation `notify_users` with foreign user ids → not notified. |
| T5 | E2E (desktop, Pixel 7, iPhone 14) | (a) admin creates list + amount_unit fields on clients → creates a client filling them → sees columns in list → filters by list value → exports XLSX (download event, file non-empty). (b) admin enables showOnPdf field on quotes → creates quote → downloads PDF (200, application/pdf). (c) admin changes invoice format to `F{YY}/{SEQ:5}` → creates invoice → number continues the sequence. (d) admin builds quote workflow with approval restricted to manager → secretary sees no "Approved" option; manager approves with comment; history shows it; automation notification appears in bell for the notified user. (e) admin sets default VAT 8 % and payment terms → new quote pre-filled. Each test: no console errors, no 5xx, no horizontal scroll on mobile. |
| T6 | Perf | add budgets: `GET /api/custom-fields?entity=client` (simple GET 150 ms p95), `GET /api/clients?cf.segment=pro&page=1&limit=20` on 10k clients with 5 custom fields (list 300 ms p95), `POST /api/workflows/transition` (create/update 300 ms), `GET /api/settings/numbering` (150 ms). Extend `seed-perf.ts` with custom values on clients. `expectIndexUsed` on custom-field-filtered client list (must use `{companyId,…}` index, not COLLSCAN). |
| T7 | a11y | axe on `/settings/custom-fields`, `/settings/numbering`, `/settings/workflows`, `/settings/company-defaults`, a client form with custom fields: 0 serious/critical. Keyboard: add-field drawer fully operable; drag-and-drop has keyboard alternative (dnd-kit KeyboardSensor). |

## 8. Manual QA checklist

- [ ] As admin (FR UI): create on Clients a list field "Segment" (Particulier/Professionnel, filterable, in list), a "Surface" quantity + unit field (m²), a yes/no field. Create a client and fill them in. Check the list column and the filter, then export Excel: the columns have French headers.
- [ ] As secretary: the client form shows the fields; there's no access to `/settings/custom-fields` (or it's read-only).
- [ ] Archive "Surface": the existing client still shows its value on the detail page; the field disappears from the create form.
- [ ] Quotes: add a field shown on the PDF, then download a quote PDF: the field is printed. A quote without values has an unchanged layout.
- [ ] Numbering: change the invoice format to `F{YY}/{SEQ:5}`. The next invoice continues the sequence. Old invoices keep their numbers. Try switching reset to "never" after issuing: you get a clear refusal.
- [ ] Workflow on quotes: To approve → Approved → Sent; only managers can approve; the comment is required. As secretary you can't approve; as manager you can approve, and the notified user receives a bell notification.
- [ ] Company defaults: VAT 8 %, payment terms 45 days, legal mentions in FR. A new quote is pre-filled. The PDF shows the legal mentions. A new invoice's due date is +45 days.
- [ ] Email template FR for sending quotes: send to yourself; the custom subject is used and the signing link is present.
- [ ] Everything still works on a phone (360 px): settings pages, client form with custom fields, quote list filters.

## 9. Pitfalls

- **Never** replace `Quote.status` / `Invoice.status` with workflow steps. Payments, signing, reminders and dashboards depend on them. `workflowStep` is additional.
- Counter keys must not include the pattern text, or changing the format would restart numbering (illegal gap/duplicate risk).
- `Catalogue` is the real model name; the file is `Catelogue.ts`. UI says "Products / Produits".
- Mixed `customFields` changes are not tracked by Mongoose unless you assign the whole object or call `markModified("customFields")`.
- List projections: many list repositories use `.select(...)`, so add `customFields`/`workflowStep` explicitly or columns will be empty.
- Never build Mongo filters from raw query keys; only from **filterable definitions of this company**.
- Issued invoices are immutable: don't let custom fields printed on the PDF change after issuance.
- `create_task` automation must degrade gracefully until M03 ships `Task`.

## 10. Gate

01-TESTING-STRATEGY.md §8, all green. Tag `m02-done`.
