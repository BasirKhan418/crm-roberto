# M04: Tender (BOQ) → Quotation → Project

| | |
|---|---|
| Client day | Days 3–4 |
| Addendum | §01 Intelligent tender-to-quotation conversion, §02 Accepted quotation to project, client clarification 1 (BOQ) |
| Depends on | M03 (Project, Document models) |
| Effort | ~8–10 h |
| Branch | `milestone/m04-tender-to-quote` |
| Feature gate | `construction` (+ `aiTenderImport` for the AI step) |
| Module keys | `tenders`, `projects`, `projectFinancials` |

## 1. Goal (what the client gets)

- Upload a tender / bill of quantities (BOQ, French "DPGF / DQE / bordereau") as **PDF, Word, Excel/CSV, scan or photo**.
- ROBY extracts **references (numbering), categories/sections, descriptions, units and quantities**, keeping the **exact original structure and order**. The company only reviews the lines and fills in prices.
- The **original file is preserved untouched** and stays accessible, next to the submitted quotation, inside the project.
- Validating the review creates a normal ROBY quote (prices, VAT, totals, send to one or more recipients, print/PDF, online acceptance and e-signature). This reuses the existing quote flow.
- **One click** turns an accepted quote into a project: customer, site address, dates, supervisor, team, work items with quantities, materials, equipment, plans, tasks, deadlines and status, with no duplicate entry.
- Field staff see work items **without prices** unless they have `projectFinancials`.
- Target: the prospect's 4-hour manual quote preparation becomes minutes where document quality allows.

Client words (clarification 1, verbatim, the acceptance reference):
> "The original document must always be preserved. When converting it into a quotation, ROBY must respect the original structure, categories, numbering, descriptions, units, quantities and exact order of the items. The company should simply review the extracted information and complete the prices. Both the original tender and the submitted quotation must remain accessible within the project."

Test material: public construction tender documents (French public tenders publish DPGF/DQE in XLSX and PDF), the client's screenshots, and the reference page https://www.thermexcel.com/french/program/log_dev2.htm (a French quoting tool; use it to understand the typical layout: numbered chapters `1`, `1.1`, `1.1.1`, designation, unit `U / ml / m² / m³ / ens / forfait / kg / h`, quantity, unit price, total).

## 2. Current reality (verified in code)

- `db/models/Quote.ts`: `lineItems` sub-schema (`_id: true`) has `productId, productImageUrl, name (required), quantity (required, **min 1**, default 1), unitPriceExcludingTax (required, min 0), baseUnitPriceExcludingTax (required), discountPercentage (0–100), vatRate (0–100), totalExcludingTaxBeforeDiscount, discountAmountExcludingTax, totalExcludingTax (required), vatAmount, totalIncludingTax`. There is **no unit, no numbering, no section/heading concept, no ordering field** (array order is the order).
- Quote root: `user`, `quoteNumber` (`DEV-YYYY-NNN`), `quoteNumberYear`, `quoteNumberSequence`, `date`, `status` (`draft | sent | accepted | refused | rejected`), `signedStatus` (`not_signed | signed`), `statusHistory[{from,to,changedAt}]`, `clientId`, `clientSnapshot`, `lineItems`, totals (`totalExcludingTax`, `totalExcludingTaxBeforeDiscount`, `totalDiscountExcludingTax`, `totalVat`, `totalIncludingTax`). After M01: `companyId`.
- Totals are computed by `lib/quote-calculations.ts` (`computeQuoteLine`, `computeQuoteTotals`, `computeQuoteTotalsFromComputedLines`), which must stay the single source.
- Quote API: `app/api/quotes/route.ts` (list/create), `app/api/quotes/[id]/{route,send,status,pdf,duplicate,acknowledge,reject-reply}`. Public signing: `app/api/sign/[token]/route.ts` (+ `reply`). Quote → invoice conversion lives in `app/api/invoices/route.ts` (POST with a quote reference). Read it; it must keep working with the new line fields.
- PDF: `lib/pdf/QuotePdfTemplate.tsx` renders a flat line table.
- Async OCR precedent: `lib/expenses/ocr-queue.ts` (BullMQ queue, `VALKEY_URL`, `createBullMqConnection()`, attempts 3, exponential backoff) + `workers/expense-draft-ocr-worker.ts` (tesseract + OpenAI `fetch` with `response_format` JSON schema, model from env). Reuse these patterns.
- AI wrapper `lib/ai/openai.ts` → `callOpenAIJson()` (created in M00/B2, `AI_MOCK=1` → fixtures from `tests/fixtures/ai/<schemaName>.json`).
- Storage driver `lib/storage/driver.ts` + per-company keys + `lib/storage/authorize-file.ts` (M01/B6).
- `Project`, `Document`, `Task` models exist after M03. `xlsx` and `pdf-to-img` and `tesseract.js` are installed; `eng.traineddata` / `fra.traineddata` are at repo root.
- `proxy.ts` has `protectedRoutePrefixes`; new pages (`/tenders`) must be added there and to `lib/route-access.ts` (`canAccessCrmPath`).

### 2.1 Built in M03 that this milestone uses (verified at tag `m03-done`; see `handoffs/HANDOFF-M03.md`)

- **Already on the models (do not add again):**
  - `Project.sourceQuoteId` with the partial unique index `project_company_source_quote` (one project per quote);
  - `Project.tenderDocumentId`, `materialsPlan`, `equipmentPlan`, `supervisorId`, `teamUserIds`, `budget {amountExclTax, hours}`, `siteAddress`;
  - `projectId` (ObjectId, index `{companyId, projectId}`) on `Quote`, `Invoice` and `ClientAttachment`. `Expense.projectId` stays a **String** (M03-D3).
- **Creating the project:** `db/repository/project.ts` `createProject({companyId, scope, userId, input, customFields, ipAddress})`.
  - It allocates `PRJ-…` with `nextSequence` (key `project:<YYYY>`) and `renderNumber` from `CompanySettings.numbering.project`. That pattern is stored but not exposed in the numbering API (M03-D4).
  - It retries on duplicate keys.
  - **It takes no Mongo session:** the "quote → project" transaction must add an optional `session` parameter (additive), or create the project last and rely on the unique index for idempotency.
- **Documents:**
  - `DOCUMENT_CATEGORIES` (`lib/documents/constants.ts`) has no `tender_original`: append it (add-only), plus `documents.categories.tender_original` EN/FR in `lib/i18n/m03-messages.ts`.
  - `createDocument` only accepts storage keys of the `documents` area and reads the stored object for size + sha256 (M03-D32). A tender original stored under `tenders` must be copied (`getObjectStream` → `putObject`) or the area check widened explicitly.
- **Project page:**
  - Tabs are the ordered `PROJECT_TABS` list plus the `available` map in `app/projects/[id]/page.tsx` (`?tab=` via `replaceQueryParam`, M03-D57). Add the "Work items" tab there.
  - Reuse `components/business/{ResponsivePanel,StatusBoard,MoneyOrHidden}` and `ClientPicker inline` (M03-D52).
- **Money:** every Business Center payload goes through `stripFinancials` (`lib/financials/strip.ts`). Add the WorkItem entity paths there; the UI renders euros only through `MoneyOrHidden`.
- **E2E traps:**
  - never add tasks to Alpha's seeded in-progress project (`tests/api/tasks.spec.ts` asserts its list);
  - scope page-heading assertions to `main main` (the shell header repeats the title as an h1, M03-D68);
  - build unique names with `randomUUID()`.

## 3. Read before coding

`00-GROUND-RULES.md` (§2–§8, §11), `01-TESTING-STRATEGY.md`, `M03-business-center.md` (Project/Document contracts), `db/models/Quote.ts` (whole), `lib/quote-calculations.ts`, `lib/price.ts`, `lib/money.ts`, `app/api/quotes/**`, `app/api/sign/**`, `app/api/invoices/route.ts` (quote conversion part), `lib/pdf/QuotePdfTemplate.tsx`, `components/quotes/**`, `hooks/useQuotes.ts`, `lib/expenses/ocr-queue.ts`, `workers/expense-draft-ocr-worker.ts`, `lib/ai/openai.ts`, `lib/storage/driver.ts`, `lib/storage/authorize-file.ts`, `lib/company-route-access.ts`, `db/models/Project.ts`, `db/models/Document.ts`, `db/repository/counter.ts`, `proxy.ts`, `lib/route-access.ts`, `components/app-sidebar.tsx`, `tests/security/id-params.ts`, `tests/security/route-classification.ts`.

## 4. Data model

### 4.1 `db/models/TenderDocument.ts` (new)

```ts
const TenderRowSchema = new Schema({
  rowId:        { type: String, required: true },          // stable uuid, survives reorder
  order:        { type: Number, required: true },          // 0..n, the ORIGINAL order (review may reorder; originalOrder keeps source)
  originalOrder:{ type: Number, required: true },
  kind:         { type: String, enum: ["section", "item", "note", "subtotal"], required: true },
  number:       { type: String, default: null, trim: true, maxlength: 40 },   // "2.3.1", "A.1", "LOT 02"… kept verbatim
  level:        { type: Number, min: 0, max: 6, default: 0 },                 // depth derived from numbering/indent
  parentRowId:  { type: String, default: null },
  description:  { type: String, required: true, maxlength: 4000 },            // verbatim source text (only whitespace normalised)
  unit:         { type: String, default: null, trim: true, maxlength: 20 },    // verbatim "m²", "ml", "U", "ens", "forfait"…
  unitNormalized:{ type: String, default: null },                              // canonical code for maths/UI: m2, ml, u, m3, ens, fft, kg, h, l, t
  quantity:     { type: Number, default: null, min: 0 },                       // null for section/note/subtotal; 3 decimals
  unitPriceExcludingTax: { type: Number, default: null, min: 0 },              // optional, may be filled in review
  vatRate:      { type: Number, default: null, min: 0, max: 100 },
  sourceRef: {
    page:  { type: Number, default: null }, sheet: { type: String, default: null },
    cell:  { type: String, default: null }, line: { type: Number, default: null },
    bbox:  { type: [Number], default: undefined },                             // [x,y,w,h] in page units for highlight
  },
  confidence:   { type: Number, min: 0, max: 1, default: 1 },
  issues:       { type: [String], default: [] },          // codes: "numbering_gap", "unit_unknown", "qty_unparsed", "text_mismatch", "low_ocr_confidence"
  editedByUser: { type: Boolean, default: false },
}, { _id: false });

const TenderDocumentSchema = new Schema({
  companyId:   { type: ObjectId, ref: "Company", required: true, index: true },
  projectId:   { type: ObjectId, ref: "Project", default: null },
  clientId:    { type: ObjectId, ref: "Client", default: null },
  title:       { type: String, required: true, trim: true, maxlength: 200 },
  original: {                                   // NEVER modified after upload
    storageKey: { type: String, required: true },
    fileName:   { type: String, required: true },
    mimeType:   { type: String, required: true },
    sizeBytes:  { type: Number, required: true },
    sha256:     { type: String, required: true },
    pageCount:  { type: Number, default: null },
  },
  sourceType:  { type: String, enum: ["xlsx", "csv", "docx", "pdf_text", "pdf_scan", "image"], required: true },
  status:      { type: String, enum: ["uploaded", "queued", "extracting", "review", "validated", "failed", "archived"], default: "uploaded", index: true },
  extraction: {
    method:     { type: [String], default: [] },   // e.g. ["native_pdf","ai_structure"] or ["ocr","ai_structure"]
    startedAt: Date, finishedAt: Date, durationMs: Number,
    ocrMeanConfidence: { type: Number, default: null },
    aiModel:    { type: String, default: null },
    error:      { type: String, default: null },
    attempts:   { type: Number, default: 0 },
    columnMap:  { type: Schema.Types.Mixed, default: null },   // xlsx: { number: "A", description: "B", unit: "C", quantity: "D" }
  },
  rows:        { type: [TenderRowSchema], default: [] },
  stats:       { rowCount: Number, itemCount: Number, sectionCount: Number, issueCount: Number },
  quoteId:     { type: ObjectId, ref: "Quote", default: null },
  validatedAt: { type: Date, default: null },
  validatedBy: { type: ObjectId, ref: "User", default: null },
  createdBy:   { type: ObjectId, ref: "User", required: true },
  deletedAt:   { type: Date, default: null },
}, { timestamps: true });

TenderDocumentSchema.index({ companyId: 1, status: 1, createdAt: -1 });
TenderDocumentSchema.index({ companyId: 1, projectId: 1 });
TenderDocumentSchema.index({ companyId: 1, "original.sha256": 1 });   // duplicate upload warning
```

Size note: a 2,000-row BOQ is about 1.5 MB, which is well under the 16 MB document limit. Reject > 5,000 rows with a clear message.

### 4.2 Quote line additions (**additive only**, in `db/models/Quote.ts`)

```ts
// inside LineItemSchema, all optional so existing quotes are untouched
kind:        { type: String, enum: ["item", "section", "note", "subtotal"], default: "item" },
number:      { type: String, default: null, trim: true, maxlength: 40 },
level:       { type: Number, default: 0, min: 0, max: 6 },
unit:        { type: String, default: null, trim: true, maxlength: 20 },
sourceRowId: { type: String, default: null },
// quantity: change validator from `min: 1` to: min 0, and a custom validator:
//   kind === "item" → quantity > 0 (3 decimals allowed); kind !== "item" → quantity 0 and prices 0
```

Quote root additions: `tenderDocumentId: { type: ObjectId, ref: "TenderDocument", default: null }`, `projectId: { type: ObjectId, ref: "Project", default: null }`.

Rules: `computeQuoteLine` treats non-`item` rows as **0 amount** (sections/notes never add money). `subtotal` rows display the computed sum of the items under their parent section; they are **display-only** and never stored as money. Existing quotes (no `kind`) behave exactly as before because `kind` defaults to `item` and their quantities are ≥ 1.

### 4.3 `db/models/WorkItem.ts` (new)

```ts
{
  companyId:            { type: ObjectId, ref: "Company", required: true, index: true },
  projectId:            { type: ObjectId, ref: "Project", required: true },
  sourceQuoteId:        { type: ObjectId, ref: "Quote", default: null },
  sourceQuoteLineId:    { type: ObjectId, default: null },          // Quote.lineItems._id
  sourceAmendmentId:    { type: ObjectId, ref: "Amendment", default: null },   // M07
  kind:                 { type: String, enum: ["item", "section", "note"], default: "item" },
  number:               { type: String, default: null },
  level:                { type: Number, default: 0 },
  parentId:             { type: ObjectId, ref: "WorkItem", default: null },
  order:                { type: Number, required: true },
  description:          { type: String, required: true, maxlength: 4000 },
  unit:                 { type: String, default: null },
  contractQuantity:     { type: Number, default: 0, min: 0 },     // from quote (+ accepted amendments in M07)
  unitPriceExcludingTax:{ type: Number, default: 0, min: 0 },     // FINANCIAL, stripped without projectFinancials
  vatRate:              { type: Number, default: 0 },             // FINANCIAL
  contractAmountExcludingTax: { type: Number, default: 0 },       // FINANCIAL = roundMoney(qty * net unit price after discount)
  instructions:         { type: String, default: "", maxlength: 4000 },  // work instructions for field staff
  completedQuantity:    { type: Number, default: 0 },             // maintained by M07 progress
  completedPercent:     { type: Number, default: 0 },             // maintained by M07 progress
  status:               { type: String, enum: ["not_started", "in_progress", "done", "removed"], default: "not_started" },
  deletedAt:            { type: Date, default: null },
}
indexes: { companyId: 1, projectId: 1, order: 1 }; { companyId: 1, sourceQuoteId: 1, sourceQuoteLineId: 1 } unique partial (sourceQuoteLineId: { $type: "objectId" })
```

### 4.4 Project fields used (from M03, add if missing)

`sourceQuoteId` (unique partial index `{ companyId: 1, sourceQuoteId: 1 }` where `sourceQuoteId` is an objectId, which **guarantees one project per quote**), `tenderDocumentId`, `clientId`, `siteAddress`, `startDate`, `endDate`, `supervisorId`, `teamUserIds`, `status`, `budget`.
Project sub-lists used by "quote → project" (fields on Project or separate docs per M03): `materialsPlan[] {description, unit, quantity, note}`, `equipmentPlan[] {description, note}`, plans = `Document` with `category: "plan"`.

## 5. Backend steps

### B1: Quote model: structured lines, decimal quantities (additive, zero regression)

```
Implement M04/B1.
1. In db/models/Quote.ts add the line fields and root fields from M04 §4.2 exactly. Replace quantity `min: [1, …]` with `min: [0, …]` plus a custom validator: kind "item" → quantity > 0; other kinds → quantity 0, unit price 0, discount 0. Keep messages in the same style.
2. In lib/quote-calculations.ts: computeQuoteLine returns zero amounts for kind !== "item"; quantities are rounded with roundQty (3 decimals) BEFORE multiplication; money with roundMoney once per line. Add computeSectionSubtotals(lines) → Map<rowNumberOrId, totalExcludingTax> that sums items under each section by level/order (pure function).
3. validators/quote.schema.ts: accept the new optional fields; quantity accepts decimals with max 3 decimals (refine), > 0 for items.
4. Update every place that builds/copies quote lines so the new fields are carried over: quote duplicate route, quote→invoice conversion in app/api/invoices/route.ts (invoice lines: copy unit/number/kind; if Invoice line schema lacks them, add the same optional fields to Invoice line items. Sections become zero-amount lines so invoice totals are unchanged), recurrence code if it copies lines.
5. lib/pdf/QuotePdfTemplate.tsx (and InvoicePdfTemplate): render rows in array order; section rows bold with number and no amounts; item rows show number, description, unit, quantity (up to 3 decimals, locale format), unit price, total; after the last item of a section, render "Sous-total <number>" / "Subtotal <number>" using computeSectionSubtotals. Quotes without kind render exactly as before (snapshot test).
Tests:
- tests/unit/quotes/structured-lines.test.ts: sections give 0; decimal quantities 12.5 × 18.40 = 230.00; 0.333 × 3 rounding; subtotals for nested 1 / 1.1 / 1.1.1; mixed legacy lines (no kind) = identical totals to before (compare against a frozen fixture of 5 existing quotes computed with the OLD function, saved in tests/fixtures/quotes/legacy-totals.json BEFORE changing code).
- tests/integration/quotes/structured-quote.test.ts: create quote with sections + decimals → save OK; item with quantity 0 → validation error; convert to invoice → invoice totals equal quote totals and lines keep order/number/unit.
- PDF snapshot: tests/integration/pdf/quote-pdf.test.ts renders a legacy quote and a structured quote to text (pdf-to-img not needed. Use @react-pdf/renderer renderToBuffer + pdfjs-dist text extraction) and asserts order, section labels and subtotals.
Run: npm run test:unit && npm run test:int && npm run test:e2e -- tests/e2e/regression/quotes.spec.ts tests/e2e/regression/invoices.spec.ts
```

### B2: TenderDocument model, repository, upload + queue

```
Implement M04/B2.
1. Create db/models/TenderDocument.ts exactly per M04 §4.1. Repository db/repository/tender.ts with: createTender({companyId, createdBy, title, clientId?, projectId?, original, sourceType}), getTender({companyId, id}), listTenders({companyId, query}), updateTenderRows({companyId, id, rows, userId}) (bumps editedByUser, recomputes stats+issues), setTenderStatus, markValidated, softDeleteTender. All filter by companyId (00-GROUND-RULES §3); clientId/projectId validated to belong to the company.
2. lib/tenders/queue.ts mirroring lib/expenses/ocr-queue.ts: queue name "tender-extraction", job data { companyId, tenderId, attempt }, attempts 2, exponential backoff 10s, removeOnComplete 100, removeOnFail 500, jobId = tenderId (dedupe).
3. Routes (all authorizeCompanyRoute({ moduleKey: "tenders", action, feature: "construction" })):
   - POST /api/tenders/upload-presign {fileName, mimeType, sizeBytes} → presigned PUT for key companies/<companyId>/tenders/<yyyy>/<mm>/<uuid>-<name>. Allowed: application/pdf, xlsx, xls, csv, docx, image/jpeg, image/png, image/heic, image/webp. Max 30 MB. action "create".
   - POST /api/tenders {title, storageKey, fileName, mimeType, sizeBytes, clientId?, projectId?} → server HEADs/streams the object to compute sha256 and pageCount, detects sourceType (pdf: text layer present if pdfjs getTextContent yields ≥ 30 chars per page on average → pdf_text, else pdf_scan), creates the TenderDocument (status queued), enqueues the job, returns 202 { success, tender: {id, status} }. If the same sha256 exists in the company, still create but return warning "duplicate_upload" with the other id.
   - GET /api/tenders (list, filters status/clientId/projectId/search, paginated), GET /api/tenders/[id] (full doc incl. rows), GET /api/tenders/[id]/status (lightweight {status, progress, error} for polling), GET /api/tenders/[id]/original (authorized presigned GET via lib/storage/authorize-file.ts; inline disposition for PDF/images), POST /api/tenders/[id]/retry (only when failed), DELETE /api/tenders/[id] (soft delete; forbidden once validated → 409).
4. Audit log entries for create, row edits (summary diff: counts), validate, delete.
Tests: tests/integration/tenders/repository.test.ts (CRUD, company scoping, duplicate sha256 warning, row limit 5000), tests/api/tenders/tenders-api.spec.ts (401/403 role/403 feature off for Beta/400/404 other company/202 happy path + polling).
Run: npm run test:int && npm run test:api -- tests/api/tenders
```

### B3: Extraction engines (deterministic first, AI second)

```
Implement M04/B3. Add dependencies: mammoth, pdfjs-dist (use the legacy build for Node: "pdfjs-dist/legacy/build/pdf.mjs"). Create lib/tenders/extract/ with pure, unit-testable modules. Each returns RawLine[] = { text: string, cells?: string[], sourceRef: { page?, sheet?, cell?, line?, bbox? }, ocrConfidence?: number } in SOURCE ORDER. Never reorder, never drop non-empty lines.
1. xlsx.ts: read with xlsx (cellDates false, raw values + formatted text w). For each sheet (in workbook order), detect the header row by scoring French/English synonyms: number ("N°", "Réf", "Repère", "Art.", "Code", "Item"), description ("Désignation", "Libellé", "Description", "Ouvrage"), unit ("U", "Unité", "Unit"), quantity ("Qté", "Quantité", "Qty", "Quantity"), unit price ("PU", "Prix unitaire"), total ("Montant", "Total"). Return the columnMap + one RawLine per non-empty row with cells mapped and sourceRef {sheet, cell:"A12"}. Merged cells: take the top-left value. Quantities: parse French numbers ("1 234,50", "12,5", "1.234,5") with lib/tenders/parse-number.ts.
2. csv.ts: same via xlsx's CSV parser; detect ; vs , separators.
3. docx.ts: mammoth.convertToHtml → parse <table> rows into cells (keep paragraphs between tables as note/section candidates in order). sourceRef {line: index}.
4. pdf-text.ts: pdfjs getTextContent per page; group text items into lines by y (tolerance 2pt) then into columns by x clustering across the page; keep page order and top-to-bottom order; sourceRef {page, bbox}. Repeated page headers/footers (same text on ≥ 60% of pages at same y) are removed and listed in extraction.removedHeaders.
5. ocr.ts (pdf_scan + image): pdf-to-img renders pages at 200 DPI → tesseract.js worker with langPath = repo root (fra+eng), PSM 6; HEIC converted with heic-convert (installed). Output lines with bbox and confidence. Process pages sequentially, report progress to the job (job.updateProgress).
6. lib/tenders/classify.ts (deterministic): turns RawLine[] into draft TenderRow[]: detect numbering with regex ^((LOT\s*)?[0-9A-Z]{1,3}([.\-][0-9A-Z]{1,3}){0,5})\b, level = number of separators (+1 for LOT); kind = item when a quantity parses and a unit is present, section when numbered and no quantity, note when unnumbered text without quantity (or merged into the previous description when it is a wrapped continuation line: same column x, no number, previous row has no quantity yet → append, keep sourceRef of first line), subtotal when text matches /^(sous[- ]?total|total|report)/i. Units normalised via lib/tenders/units.ts map (m², m2, M2 → m2; ml, m.l. → ml; u, U, unité, pce → u; ens, ensemble → ens; ft, fft, forfait → fft; m3, m³ → m3; kg; t; l; h).
7. issues per row: numbering_gap (1.1 then 1.3), unit_unknown, qty_unparsed, low_ocr_confidence (< 0.75).
Unit tests (table-driven) for parse-number (French/English formats, negative rejected, "1 234,567" → 1234.567), units, numbering/level detection, wrapped-line merge, subtotal detection, header detection with 6 real header variants.
Run: npm run test:unit -- tests/unit/tenders
```

### B4: AI structuring step + deterministic validator + worker

```
Implement M04/B4.
1. lib/tenders/ai-structure.ts: only used when feature aiTenderImport is on AND (sourceType is pdf_scan/image/docx OR the deterministic pass left > 10% rows with issues OR no header was detected). Send the RawLines (index, text, cells, page) in chunks of max 250 lines with 10 lines of overlap, via callOpenAIJson({ schemaName: "tender_rows", model: process.env.TENDER_AI_MODEL || process.env.EXPENSE_OCR_MODEL || "gpt-4.1-mini", jsonSchema }). The JSON schema output: rows[{ sourceLineIndexes: number[], kind, number|null, description, unit|null, quantity|null }]. System prompt (store in lib/tenders/prompts.ts, French+English aware): "You structure construction bills of quantities. Use ONLY text present in the input lines. Never invent, translate, correct spelling, summarise or reorder. Each output row must reference the input line indexes it came from, in ascending order. Keep numbering exactly as written."
2. lib/tenders/validate.ts (deterministic guard, ALWAYS run after AI): for every AI row: (a) sourceLineIndexes ascending and globally non-decreasing across rows → else reject AI output for that chunk; (b) description, after whitespace normalisation, must equal the concatenation of the referenced source texts minus the number/unit/quantity tokens (token-set similarity ≥ 0.97 and every word of description present in source) → else flag "text_mismatch" and fall back to the deterministic row; (c) number must appear verbatim in the source; (d) quantity must appear in the source (after French number parsing). Every source line must be covered by exactly one row (no drops, no duplicates); uncovered lines become kind "note" with issue "unassigned". Confidence = min(ocrConfidence, aiAgreement).
3. workers/tender-extraction-worker.ts (pattern of workers/expense-draft-ocr-worker.ts): load tender by {_id, companyId}; status extracting; run engine by sourceType → classify → (optional AI + validate) → assign rowIds (uuid), order/originalOrder, parentRowId from levels → save rows + stats + extraction meta → status review; on error status failed with message (user-safe) and keep the original. Add npm script "worker:tenders": "tsx workers/tender-extraction-worker.ts". Concurrency 2. Never modify the original object.
4. Fixtures: tests/fixtures/tenders/ with at least: dpgf-gros-oeuvre.xlsx (≥ 120 lines, 3 levels, merged cells), dqe-etancheite.pdf (native text, 2 pages, repeated header), bordereau.docx (table), cctp-scan.pdf (scanned 2 pages, 300 DPI), photo-boq.jpg (phone photo of a printed BOQ), and the client screenshots when received (tests/fixtures/tenders/client/*.png). For each, an expected JSON (<name>.expected.json: ordered rows {kind, number, description, unit, quantity}). Create the xlsx/docx/pdf fixtures programmatically in tests/fixtures/tenders/build-fixtures.ts so they are reproducible (pdf via @react-pdf/renderer; scan via rendering the pdf to PNG with pdf-to-img and adding noise/rotation 1.5°). AI fixtures for AI_MOCK in tests/fixtures/ai/tender_rows.json.
5. Accuracy test tests/integration/tenders/accuracy.test.ts: run the full pipeline (AI_MOCK for unit runs; a separate opt-in run with real AI via TENDER_AI_LIVE=1) and compare with expected JSON:
   - native xlsx/csv/docx/pdf_text: 100% of rows present, 100% exact order, 100% exact numbering, 100% exact units, 100% exact quantities, descriptions exact after whitespace normalisation.
   - scans/photos: ≥ 95% rows matched (fuzzy description ≥ 0.9), 100% order among matched rows, ≥ 95% exact quantities, and every mismatch flagged with an issue (no silent errors).
   Print a per-fixture accuracy table.
6. Perf: worker processing time per fixture logged; assert native 300-line file < 20 s and 10-page scan < 120 s (01-TESTING-STRATEGY §7); skip timing asserts on CI (env CI) but always log.
Run: npm run test:unit && npm run test:int -- tests/integration/tenders
```

### B5: Review API (edit rows) and validation → Quote

```
Implement M04/B5.
1. PATCH /api/tenders/[id]/rows (action "edit", status must be review): body { rows: TenderRowInput[] , baseUpdatedAt } with optimistic concurrency (409 if updatedAt changed). Allowed operations are expressed as the full ordered list: edit text/number/unit/quantity/kind/unitPrice/vatRate, reorder, split (new rowId, same sourceRef), merge (keep first rowId, join descriptions with a space), delete (only rows with kind note/subtotal or rows the user created; source rows are "hidden" via hidden:true instead of deleted, so the original structure can always be restored). Server recomputes level/parentRowId/issues/stats. Zod: description ≤ 4000, quantity ≥ 0 with ≤ 3 decimals, unit ≤ 20.
2. POST /api/tenders/[id]/reset-row {rowId} → restores the row from the extraction snapshot (store extraction snapshot rowsOriginal[] at the end of B4, immutable).
3. POST /api/tenders/[id]/validate (action "create" on quotes too; check BOTH tenders.create and quotes.create): body { clientId (required, same company), date, defaultVatRate, title?, projectId? }. Rules: every item row has quantity > 0 (otherwise 400 listing rowIds); prices may be empty (→ 0, quote stays draft so prices can be completed in the quote editor). Creates a DRAFT Quote through the existing quote repository/creation path (so numbering via Counter, totals via computeQuoteTotals, audit, activity all apply) with lineItems mapped 1:1 in review order: kind, number, level, unit, description→name, quantity, unitPrice, vatRate (row or default), sourceRowId, discount 0. Sets quote.tenderDocumentId; tender.status validated, quoteId set. Idempotent: second call returns the same quote (409 with quoteId if already validated). If projectId is given, links both tender and quote to the project and creates two Document records (category "tender_original" pointing to the original storageKey, and "quote" referencing the quote).
4. The tender stays read-only after validation; further changes happen in the quote editor (existing UI, now structure-aware).
Tests: tests/integration/tenders/validate.test.ts: order/number/unit/quantity preserved 1:1 for the xlsx fixture; totals equal computeQuoteTotals; hidden rows excluded; idempotency; cross-company clientId → 404; concurrency 409. tests/api/tenders/review-api.spec.ts: role matrix (secretary view-only → 403 on PATCH), feature off → 403.
Run: npm run test:int && npm run test:api -- tests/api/tenders
```

### B6: Accepted quote → project (one click, idempotent)

```
Implement M04/B6.
1. POST /api/quotes/[id]/create-project (authorizeCompanyRoute moduleKey "projects", action "create", feature "construction"; also requires quotes.view). Body: { name?, siteAddress? (defaults from client address), startDate?, endDate?, supervisorId?, teamUserIds?, status? (default "planned"), includeMaterialsFromQuote?: boolean }. Quote must be status "accepted" or signedStatus "signed" → else 409 "quote_not_accepted".
2. In a Mongo transaction (session): create Project via the M03 repository with clientId, clientSnapshot, sourceQuoteId, tenderDocumentId, budget = quote totalExcludingTax, number via Counter "project:<year>"; create WorkItems from quote lineItems in order (kind item/section/note; subtotal rows skipped) with contractQuantity, unit, number, level, parentId (resolve from levels), unitPriceExcludingTax (net after discount = line totalExcludingTax / quantity rounded), vatRate, contractAmountExcludingTax = line.totalExcludingTax; set quote.projectId; create Document links for the quote (category "quote") and, if present, the tender original (category "tender_original"); create default tasks from a company default template if M03 provides one (else none); write audit + activity.
3. Idempotency: unique partial index {companyId, sourceQuoteId} on Project. If it already exists, return 200 { project, alreadyExisted: true } without creating anything.
4. Validation: supervisorId and teamUserIds must be active users of the same company (role not external_accountant).
5. GET /api/projects/[id]/work-items (moduleKey "projects", view): ordered list; strip unitPriceExcludingTax, vatRate, contractAmountExcludingTax when the caller lacks projectFinancials.view (use a shared serializer lib/projects/serialize-work-item.ts so M07/M08 reuse it). PATCH /api/work-items/[id] (projects.edit): instructions, status, description fixes; financial fields only with projectFinancials + projects.manage.
Tests: tests/integration/projects/quote-to-project.test.ts (lines→work items 1:1, amounts sum to quote total, idempotent double call, concurrent double call creates one project (Promise.all), non-accepted quote 409, cross-company supervisor 400/404). tests/api/projects/work-items.spec.ts: technician gets work items WITHOUT any money key (assert keys absent, not null); manager gets them.
Run: npm run test:int && npm run test:api -- tests/api/projects
```

## 6. Frontend steps

### F1: Tenders list + upload (desktop & mobile)

```
Implement M04/F1. Page app/tenders/page.tsx inside the CRM shell; add "/tenders" to proxy.ts protectedRoutePrefixes and lib/route-access.ts; sidebar entry "Tenders / Appels d'offres" (icon lucide FileSpreadsheet) shown only with tenders.view AND construction feature (follow components/app-sidebar.tsx + /api/sidebar pattern).
- hooks/useTenders.ts (SWR list) and hooks/useTender.ts (detail + status polling every 2 s while queued/extracting, stops on review/failed).
- Upload dialog components/tenders/tender-upload-dialog.tsx: title, optional client (existing client picker), optional project, drag & drop zone + file input with accept list and on mobile `capture="environment"` option "Take a photo"; shows size/type errors before upload; presign → PUT with progress bar → POST /api/tenders → toast → navigate to /tenders/[id]/review.
- List: data-table on desktop (title, client, source type icon, status badge, rows, created, actions), cards on mobile (< 640px). Status badges with text: Queued, Extracting x%, Review, Validated, Failed. Empty state with "Import your first tender".
- data-testids: tender-upload-open, tender-upload-file, tender-upload-submit, tender-row-<id>, tender-status-<id>.
- i18n keys tenders.* EN + FR (e.g. tenders.title "Tenders" / "Appels d'offres", tenders.upload "Import a tender" / "Importer un appel d'offres", statuses, errors).
```

### F2: Review screen: original side by side with editable table

```
Implement M04/F2. Page app/tenders/[id]/review/page.tsx.
Layout desktop (≥ 1024px): resizable two panes. Left: original viewer components/tenders/original-viewer.tsx: PDF via pdfjs-dist canvas rendering (page thumbnails + zoom; highlight the bbox of the selected row), images with zoom/pan, XLSX shown as a read-only grid of the original sheet (sheet tabs) highlighting the source cell, DOCX as sanitized HTML. Right: components/tenders/rows-editor.tsx: virtualised list (render only visible rows; 2,000 rows must scroll at 60fps) with columns N°, Description, Unit, Qty, Unit price (optional), VAT. Section rows bold and indented by level; issue badges (icon + text) on rows; filter "Show only rows with issues"; counters (items / sections / issues).
Mobile (< 1024px): tabs "Original" / "Lines"; tapping "View in original" on a row switches tab and highlights the location.
Row actions (menu + keyboard): edit inline, change kind (item/section/note), split, merge with next, move up/down, drag & drop reorder (@dnd-kit sortable), hide/restore, reset to extracted. Undo/redo stack (Ctrl+Z / Ctrl+Shift+Z) in local state. Autosave debounce 1.5 s with PATCH and baseUpdatedAt; show "Saved" / "Saving…" / conflict dialog on 409 (reload or overwrite).
Footer sticky: "Validate and create quote" → dialog (client picker preselected, date, default VAT 17% (Luxembourg standard; company default from M02 CompanySettings if set), project optional) → POST validate → redirect to the quote editor /quotes/<id>. Disabled with reason tooltip if any item lacks a quantity.
Failed state: show error, "Retry extraction" and "Download original".
data-testids: review-row-<rowId>, review-row-qty-<rowId>, review-issues-filter, review-validate-open, review-validate-submit, original-viewer.
EN/FR keys under tenders.review.*.
Accessibility: table semantics (role="grid" with aria-rowindex) or a list with labelled inputs; all inputs labelled; drag & drop has keyboard alternative (move up/down buttons).
```

### F3: Quote editor & PDF: structure-aware

```
Implement M04/F3. In the existing quote editor (components/quotes/**):
- Show number + unit columns when any line has them (otherwise the editor looks exactly as before. Snapshot test).
- Add "Add section" and "Add note" buttons; section rows show computed subtotal (computeSectionSubtotals) read-only; quantity input accepts decimals with comma or dot (FR/EN), max 3 decimals.
- Keyboard: Tab moves to next price cell, so pricing 200 lines is fast ("complete the prices").
- Bulk price helper: "Apply catalogue price" matches lines by exact description or catalogue reference and fills unit prices (confirmation dialog listing matched lines; never silent).
- Quote detail shows a "Source tender" link (opens the original via GET /api/tenders/[id]/original) when tenderDocumentId exists.
- Mobile 360px: lines become stacked cards (number + description, unit × qty, price input).
data-testids: quote-add-section, quote-line-price-<index>, quote-source-tender-link.
```

### F4: "Create project" from accepted quote

```
Implement M04/F4. On the quote detail page, when status accepted/signed and the user has projects.create and construction feature: button "Create project" (data-testid quote-create-project). Opens a sheet (vaul drawer on mobile) prefilled: name (client + quote number), site address (client address; editable fields street/postal/city/country), start/end dates, supervisor (company users picker), team (multi-select), include materials toggle. Submit → POST /api/quotes/[id]/create-project → navigate to /projects/<id>. If the project already exists, the button reads "Open project" and links to it.
In /projects/[id] (M03 page), add tab "Work items" (components/projects/work-items-tab.tsx): ordered, indented sections, unit, contract qty, status, instructions (editable with permission); money columns rendered ONLY if present in the API payload. Documents tab shows the tender original and the quote (badges "Original tender" / "Submitted quote").
EN/FR keys projects.workItems.*, quotes.createProject.*.
```

## 7. Test steps

| ID | Layer | What |
|---|---|---|
| T1 | Unit | parse-number, units, numbering/level, classify (wrapped lines, subtotals, headers), validate (AI guard: reorder rejected, invented text rejected, dropped line → note "unassigned"), structured quote maths, computeSectionSubtotals, legacy totals unchanged (frozen fixture) |
| T2 | Integration | tender repository scoping, full pipeline per fixture (accuracy thresholds from B4.5), validate→quote 1:1, quote→project transaction + idempotency + concurrency, PDF text order, quote→invoice keeps structure, `expectIndexUsed` on tender list and work-item list queries |
| T3 | API | every new route × (401, 403 role, 403 feature off as Beta, 400, 404 other company, happy path with Zod response schema). Work items: money keys absent for technician/standard_user |
| T4 | Security | classify all new routes as `company` in `tests/security/route-classification.ts`; add params `id` (tender, quote, project, work item variants) to `tests/security/id-params.ts`; tenant matrix covers `/api/tenders/[id]/original` (Beta can't get Alpha's file); presign rejects disallowed types and > 30 MB; storage key prefix = company; mass assignment (`companyId`, `status: "validated"`, `quoteId` in body ignored) |
| T5 | E2E (desktop-chrome, mobile-chrome, mobile-safari) | `tests/e2e/tenders/import-xlsx.spec.ts`: upload xlsx → review shows rows in exact order with numbering → edit one quantity → validate → quote editor shows sections/subtotals → fill 3 prices with Tab → send → sign via outbox link → create project → work items tab ordered. `import-photo.spec.ts` (mobile projects): photo upload with issues → filter issues → fix → validate. `field-staff-no-prices.spec.ts`: technician opens project work items → no "€" anywhere on the page |
| T6 | A11y | axe on /tenders, /tenders/[id]/review, quote editor with sections, project work-items tab (desktop + mobile): 0 serious/critical |
| T7 | Perf | budgets.json: `GET /api/tenders?limit=20` (300 ms p95), `GET /api/tenders/[id]` with 2,000 rows (300 ms p95, payload < 2 MB gzip), `POST /api/tenders` enqueue (300 ms), `GET /api/projects/[id]/work-items` 500 items (300 ms); worker timings per §7; review page with 2,000 rows: LCP < 2.5 s on Pixel 7 emulation, scroll without long tasks > 200 ms |
| T8 | Regression | M00 regression suite green (especially quotes, sign, invoices, PDF) |

Seed extension (`scripts/seed-test.ts`, append only): Alpha gets 1 tender in `review` (from the xlsx fixture), 1 accepted structured quote, 1 project created from it with work items; ids added to `SEED_IDS`.

## 8. Manual QA checklist

- [ ] Download 2 real public French tenders (one DPGF xlsx, one DQE pdf) + the client screenshots; import each.
- [ ] For each: compare the review list with the original **line by line** for the first 40 lines: same order, numbering, units, quantities, text.
- [ ] Photograph a printed BOQ page with a phone (PWA/browser) and import: issues are flagged, nothing silently wrong.
- [ ] Time it: upload → review → prices for 50 lines → quote sent. Note minutes (goal: minutes, not hours).
- [ ] Quote PDF: sections and subtotals in the original order; legacy quote PDFs look unchanged.
- [ ] Sign the quote via the email link → "Create project" → work items match the quote; click "Create project" again → opens the same project.
- [ ] Log in as technician: project work items visible, no prices anywhere (including network tab JSON).
- [ ] Original tender downloadable from the project's Documents tab; file bytes identical (compare sha256).

## 9. Pitfalls

- **Never change source text.** No spell-fix, no translation, no trimming of inner content (only collapse whitespace). The validator is the guard. Do not relax its thresholds to pass tests.
- AI may reorder when chunks overlap. Dedupe overlap rows by `sourceLineIndexes`, then re-run the order check.
- French numbers: "1.234,50" vs "1,234.50" vs "1 234,50" (narrow no-break space U+202F). Test all of them.
- `quantity min:1` removal must not let **items** have 0. Validator by `kind`.
- Existing quotes have no `kind`; every new code path must treat missing `kind` as `"item"`.
- pdfjs in Node needs the **legacy** build and no worker (`disableWorker`/`isEvalSupported:false`); in the browser use the worker from `pdfjs-dist/build/pdf.worker.min.mjs`.
- Tesseract workers are heavy. Reuse one worker per job and terminate it in `finally`.
- The quote→project call must be **transactional** (MongoMemoryReplSet in tests supports it).
- Prices come from the quote; field staff APIs strip them server-side. Hidden columns are not enough.
- Don't block the API thread with extraction. Always 202 + worker.

## 10. Gate

01-TESTING-STRATEGY.md §8 all green + the tender accuracy table printed with thresholds met. Tag `m04-done`.
