# Handoff: M04 Tender (BOQ) → quotation → project — part 2

- Date: 2026-12-02   Branch: `milestone/m04-tender-to-quote`   Tag: none (mid-milestone)
- Commits this session: 22b246a + 0040558 (M04/pre CI), 5b300a8 (B5), b1eab12 (B6), progress commits, then this handoff commit.
- Draft PR #5 (CI only). Last CI run: 46810702484 on 0040558, **green** (1432 passed / 16 skipped, 0 flaky). The branch is pushed with this handoff; check the new run first (§1).

## 1. Status
Partial (part 2). The CI pre-step, B5 and B6 are done, committed and green locally. Next step: **F1**.

**Action first in the next session:**
- `gh run list -b milestone/m04-tender-to-quote -L 1`: the run on this handoff's commit must be green.
- Any failure: find the root cause (no retries).

## 2. Steps
| Step | Status | Commit | Notes |
|---|---|---|---|
| pre | ✅ | 3ce3a8c, c695327, 22b246a, 0040558 | Linux baselines (all 3 browsers); D13, D14; catalogue flake root cause (D19) |
| B1–B4 | ✅ | c0c3568, e08385f, eb64024, 6e01619 | see HANDOFF-M04-part1.md |
| B5 | ✅ | 5b300a8 | review API + validate → draft quote |
| B6 | ✅ | b1eab12 | quote → project + work items |
| F1…F4, T1…T8 | ⬜ | | next: F1 |

## 3. What now exists (new in part 2, exact paths)
- **Lib:**
  - `lib/tenders/review.ts`: `applyRowEdits`, `recomputeTenderRows`, `resetRowFromSnapshot`, `itemsMissingQuantity`, `EXTRACTION_ONLY_ISSUES`.
  - `lib/tenders/http.ts` + `tenderFailureResponse` (adds `details`, e.g. `rowIds`, `quoteId`, `updatedAt`, `code`, at the top level of the JSON).
  - `lib/work-items/constants.ts` (kinds, statuses, `WORK_ITEM_FINANCIAL_KEYS`), `lib/work-items/from-quote.ts` (`buildWorkItemsFromQuoteLines`, `materialsPlanFromQuoteLines`).
  - `lib/projects/serialize-work-item.ts` (`serializeWorkItem(s)`: whitelist; the money keys are absent without financials). `lib/financials/strip.ts` entity `workItem`.
  - `lib/documents/constants.ts`: `USER_DOCUMENT_CATEGORIES` + `DOCUMENT_CATEGORIES` (= user categories + `tender_original`, appended).
- **Model:** `db/models/WorkItem.ts` (§4.3 + `updatedBy`). Indexes `{companyId, projectId, order}`; unique partial `work_item_company_quote_line`.
- **Repositories:**
  - `db/repository/tender.ts`: `updateTenderRows`, `resetTenderRow`, `validateTender`, `tenderRowsToQuoteLines`; Failure has `details`.
  - `db/repository/quote.ts`: `createQuote(..., links?)` (5th param `{tenderDocumentId, projectId}`, server-side only).
  - `db/repository/document.ts`: `createLinkedDocument` (idempotent per project + category + key; with a session it writes no audit, the caller does after the commit).
  - `db/repository/project.ts`: `createProject({..., session?, extras?})` and `announceCreatedProject`; `ProjectRow.sourceQuoteId/tenderDocumentId` typed.
  - `db/repository/work-item.ts`: `createProjectFromQuote`, `isQuoteAccepted`, `listProjectWorkItems`, `updateWorkItem`.
- **Validators:** `validators/tender.schema.ts` (prices are integer cents; validate accepts `customFields`); `validators/work-item.schema.ts` (`createProjectFromQuoteSchema`, `updateWorkItemSchema`, `QUOTE_PROJECT_START_STATUSES`); `validators/document.schema.ts` (create/update use user categories).
- **API routes** (all class company, registered in route-classification, id-params, ID_BODIES and feature-off):
  - `PATCH /api/tenders/[id]/rows` (tenders:edit): body `{rows, baseUpdatedAt}`. 200 `{success, tender}`; 409 `{message, updatedAt}` (conflict) or notEditable; 400 `{rowIds}`.
  - `POST /api/tenders/[id]/reset-row` (tenders:edit): body `{rowId}`. 200 `{success, tender}`; 404 for a row that is not a source row.
  - `POST /api/tenders/[id]/validate` (tenders:create AND quotes:create): body `{clientId, date?, defaultVatRate, title?, projectId?, customFields?, locale?}`.
    - 201 `{success, quote:{_id, quoteNumber}, tender}`;
    - 409 `{quoteId}` when already validated;
    - 400 `{rowIds}` when an item has no quantity, `noLines` when every line is hidden;
    - 404 for a client or project of another company.
  - `POST /api/quotes/[id]/create-project` (projects:create + quotes:view, feature construction): body `{name?, siteAddress?, startDate?, endDate?, supervisorId?, teamUserIds?, status? (draft|planned|in_progress, default planned), includeMaterialsFromQuote?, customFields?}`.
    - 201 `{success, project, alreadyExisted:false, workItemCount}`;
    - 200 `alreadyExisted:true`;
    - 409 `{code:"quote_not_accepted"}`, `project_deleted`, or `linkedToOtherProject {projectId}`;
    - 400 people.
  - `GET /api/projects/[id]/work-items` (projects:view, construction): `{success, items, total}`; 404 if the project is not visible.
  - `PATCH /api/work-items/[id]` (projects:edit, construction): `{instructions?, status?, description?, unitPriceExcludingTax?, vatRate?}` → `{success, item}`.
- **i18n** (`lib/i18n/m04-messages.ts`, EN+FR): `tenders.review.*` (server errors only so far), `quoteProject.*`, `workItems.*`. `documents.categories.tender_original` in `lib/i18n/m03-messages.ts`.
- **Seed** (both full companies): `quoteProject: {quote, project, workItems[6]}`.
  - Quote DEV-2026-005: accepted + signed, client 1, structured lines, total 595 350 cents.
  - Project PRJ-2026-004: planned, supervisor = manager, team = technician, budget 5 953.50 €, sourceQuoteId set.
  - Counters: quote 5, project 4.
- **Factories:** `SeedQuoteLine` / `makeQuote` structured lines, `makeWorkItemsFromQuote`, `makeCatalogueItem({type})`.
- **UI component change:** `components/documents/DocumentUploadPanel.tsx` offers only `USER_DOCUMENT_CATEGORIES` (the Documents filter still lists all).

## 4. Tests
- **Added:**
  - unit `tenders/review` (9), `projects/work-items` (5);
  - int `tenders/validate` (13), `tenders/review-routes` (3), `projects/quote-to-project` (10), seed +1;
  - api `tenders/review-api` (5), `projects/work-items` (4);
  - feature-off +6.
- **Changed on purpose** (stated in the commits):
  - `tests/e2e/m03/time-finance.spec.ts`: the catalogue search uses the real seeded name and waits for the filtered response (D19);
  - `tests/api/tenders/tenders-api.spec.ts`: the list order is compared by position (parallel specs now create Alpha tenders);
  - `tests/integration/seed.test.ts`: counts and counters for the M04 seed extension.
- **Latest runs:**
  - unit 1279 (52 files); int 514 (44 files);
  - api+security+e2e (3 browsers)+a11y **1465 passed / 16 skipped / 0 failed**;
  - tsc ok; lint ok.
- Accuracy table: unchanged from part 1 (no extraction change).

## 5. Decisions (M04-D19…D28)
- **D19, catalogue E2E flake.**
  - Decision: `time-finance.spec.ts` searches "Alpha Bâtiment Item 1" and waits for the filtered response.
  - Why: the seeded name is "<company> Item N". "Alpha Item 1" always returned 0 items (CI trace: total 0); it passed only inside the 300 ms debounce.
- **D20, tender row prices are integer cents.**
  - Why: like quote lines, so validate copies them unchanged. The review UI converts euros ↔ cents.
- **D21, extraction-only issues.**
  - Decision: `text_mismatch`, `low_ocr_confidence`, `unassigned` and an ambiguous `qty_unparsed` stay on a row until a person edits its CONTENT (kind/number/description/unit/quantity). That edit sets confidence 1. A price or VAT edit keeps them. Structural issues are recomputed on every save.
  - Why: a human-checked row is no longer an OCR doubt, but a price entry does not check the text.
- **D22, `tender_original` is server-only.**
  - Decision: uploads and edits cannot set it (`USER_DOCUMENT_CATEGORIES`); the list filter can.
  - Why: the "Original tender" badge must not be forgeable.
- **D23, no priced quote PDF in the project's Documents.**
  - Decision: the "Submitted quote" is the quote itself, linked by `quote.projectId` / `project.sourceQuoteId`. F4 shows it in the Documents tab as a link entry only to callers with quotes:view.
  - Why: a PDF document would be downloadable with documents:view (technicians) and would bypass projectFinancials stripping. A draft quote with empty prices is not a "submitted" quote either.
- **D24, review operations.**
  - Split: a new rowId placed after its origin inherits the origin's sourceRef and originalOrder.
  - Merge: the first row keeps its rowId with the joined text; a merged SOURCE row is sent back with `hidden:true`.
  - Delete: only rows the user created, or rows whose SNAPSHOT kind is note/subtotal.
  - Reset-row: re-inserts a deleted source row before the first later source row.
  - A new row may not reuse a snapshot rowId.
- **D25, validate accepts quote `customFields`.**
  - Decision: checked by `customFieldsForCreate`, exactly like POST /api/quotes. Required quote fields block validation with the same 400.
- **D26, validate claims the tender first.**
  - Decision: status review → validated at the reviewed `updatedAt`, then the quote is created. A failed creation releases the claim (`timestamps:false`).
  - Why: 3 concurrent calls create 1 quote (int test).
- **D27, work item money is integer cents.**
  - Decision: `unitPriceExcludingTax` = the quote line's NET unit price (quotes store net; base = before discount) and `contractAmountExcludingTax` = the line total.
  - Why: quotes and invoices are cents. `Math.round(qty × price) = amount` holds, which is M07's `lineValue`.
  - Project `budget.amountExclTax` stays in EUROS (= quote total / 100), as in M03.
- **D28, a quote already filed in a project fills that project.**
  - Decision: when `quote.projectId` points to a live project without `sourceQuoteId` (e.g. a tender validated with a projectId), create-project sets that project's `sourceQuoteId` (and `tenderDocumentId` / budget only if empty), creates the work items, and does not create a second project. If that project came from another quote: 409 `linkedToOtherProject`.
- **Other rules fixed in part 2:**
  - Work-item routes use feature `construction`.
  - The create-project route answers 200 (existing) / 201 (new).
  - Supervisor and team must be active, same company and not external_accountant.
  - Without a body siteAddress, the site address comes from the client's `addressDetails` (country only if it is a 2-letter code).

## 6. Plan files updated
None yet (end of milestone). To do at the end:
- 00-GROUND-RULES §5: WorkItem cents (D27), `tender_original` server-only (D22), the new routes, `createProject` session/extras;
- M07 §2.1: work item cents and net unit price, `serializeWorkItem`, D28;
- M08: the work-items serializer.

## 7. Known issues & tech debt
- KI-003 unchanged.
- Watched flakes:
  - catalogue margin: **root-caused and fixed** (D19);
  - tasks quick add on mobile-safari (local): not seen this session.
- `app/catalogue/page.tsx` `loadItems` has no stale-response guard: out-of-order list responses can overwrite each other. This is legacy M00 code and harmless today; consider it in M10.
- A project number consumed by a losing concurrent create-project leaves a gap. Projects are not legally continuous, so this is acceptable.

## 8. Manual QA result
Not run (milestone in progress).

## 9. What the next session must know
- **F1/F2:**
  - Tender UI pages are `/tenders` and `/tenders/[id]/review`: add them to `proxy.ts` and `lib/route-access.ts`, and add a sidebar entry gated by tenders.view + construction.
  - The review PATCH sends the WHOLE ordered list with `baseUpdatedAt` (the tender's `updatedAt` from the last response). Prices are in cents.
  - 409 conflict → the response has `updatedAt`. 400 → the response has `rowIds`.
  - Validate: `{clientId, defaultVatRate, date?, title?, projectId?}` → redirect to `/quotes/<quote._id>`.
  - New UI strings go under `tenders.review.*` in `lib/i18n/m04-messages.ts` (top-level namespaces only, D2).
- **F3:** quote lines already carry kind/number/level/unit (B1). Use `computeSectionSubtotals` / `buildStructuredRenderRows` from `lib/quote-calculations.ts`. `Quote.tenderDocumentId` → "Source tender" link to `GET /api/tenders/[id]/original`.
- **F4:**
  - Button `quote-create-project` when the quote is accepted or signed, the caller has projects.create and the construction feature is on. If the quote already has a project (`quote.projectId` + that project's `sourceQuoteId`), show "Open project".
  - Add the Work items tab via `PROJECT_TABS` + the `available` map in `app/projects/[id]/page.tsx`. Render money only if the keys are present (`MoneyOrHidden`/`PriceDisplay` take cents for work items: use `PriceDisplay`).
  - Documents tab badges: `tender_original` = "Original tender"; "Submitted quote" = link entry for quotes:view (D23).
  - Strings in `quoteProject.*` / `workItems.*`.
- **E2E:**
  - Use the seeded PRJ-2026-004 (`alpha.quoteProject.project`; the technician is on its team) for the field-staff "no €" spec.
  - New specs go in `tests/e2e/m04/`.
  - Don't change seeded work items without restoring them.
- **Perf (T7)** needs a perf seed of a 2,000-row tender and a 500-work-item project (`tests/perf/seed-perf.ts`).
- Run order is unchanged: `npx tsc --noEmit` → targeted Playwright → full run (~3 min). Delete `playwright-report/` and `coverage/` before `npm run lint`.

## 10. Next
Continue M04 from **F1**.
