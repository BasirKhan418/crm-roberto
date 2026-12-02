# Handoff: M04 Tender (BOQ) → quotation → project — part 1

- Date: 2026-12-02   Branch: `milestone/m04-tender-to-quote`   Tag: none (mid-milestone)
- Last commits: 3ce3a8c M04/pre (Linux baselines), c695327 M04/pre (Linux CI root causes), c0c3568 M04/B1, e08385f M04/B2, eb64024 M04/B3, 6e01619 M04/B4, then this handoff commit.
- Draft PR: https://github.com/BasirKhan418/crm-roberto/pull/5 (opened only so CI runs on the branch; `ci.yml` runs on PRs and on pushes to main).

## 1. Status
Partial (part 1). M04/pre and B1–B4 are done, committed and green locally. Next step: **B5**.

**Action first in the next session (CI pre-step not finished):**
1. `gh run view 46751453625` (PR #5, on commit c695327). It ran with the cookie and bell fixes.
2. If the Playwright job reached the mobile-safari visual tests, download the report:
   - `gh run download 46751453625 -n playwright-report` into a new, empty scratch dir;
   - parse `index.html` (zip embedded as `playwrightReportBase64`) for the `*-actual.png` attachments of `journeys.spec.ts` "visual baselines";
   - add `project-detail-overview-mobile-safari-linux.png` and `calendar-month-mobile-safari-linux.png` to `tests/e2e/m03/journeys.spec.ts-snapshots/`;
   - commit as "M04/pre: Linux visual baselines (mobile-safari)".
3. Any other failure: find its root cause (no retries). One watched CI flake: mobile-chrome `tests/e2e/m03/time-finance.spec.ts` "catalogue shows the margin column…". It failed once in run 46740527526 and passed on retry: the screenshot shows the search returned 0 items, so a search-before-load race is likely. Investigate if it recurs.
4. Commits after c695327 (B1–B4 are earlier; B4 + handoff are local only) were not pushed, so that the CI run would not be cancelled (`cancel-in-progress`). Push once the run has finished, then confirm the new run is green.

## 2. Steps
| Step | Status | Commit | Notes |
|---|---|---|---|
| pre | ✅ (mobile-safari baselines pending) | 3ce3a8c, c695327 | Linux baselines desktop/mobile Chrome; Secure cookies on loopback (D13); bell accessible name (D14) |
| B1 | ✅ | c0c3568 | structured quote/invoice lines, PDFs |
| B2 | ✅ | e08385f | TenderDocument, repository, routes, queue, feature `construction` |
| B3 | ✅ | eb64024 | engines XLSX/CSV/DOCX/PDF text/OCR, classification |
| B4 | ✅ | 6e01619 | AI step + validator, worker, fixtures, accuracy test |
| B5…B6, F1…F4, T1…T8 | ⬜ | | next: B5 |

## 3. What now exists (exact paths)
- **Models:**
  - `db/models/TenderDocument.ts` per §4.1 plus additive fields (D4): `rows[].hidden`, `rowsOriginal` (immutable snapshot, set by the job runner), `extraction.progress`, `extraction.removedHeaders`.
    - Indexes: §4.1 + `{companyId, createdAt}` + `{companyId, clientId, createdAt}` (D5).
  - `db/models/Quote.ts` and `db/models/Invoice.ts` line fields `kind/number/level/unit/sourceRowId`; quantity min 0 + kind validators.
    - `Quote.tenderDocumentId` (`Quote.projectId` already existed from M03). Model versions bumped to 6.
  - `Company.featureFlags.construction` (default false) and `aiTenderImport` (default null = follows construction).
  - AuditLog entity `tender`/`workItem`; actions `validated`, `rows_edited`, `extraction_retried`.
- **Lib:**
  - `lib/quote-calculations.ts`: `QUOTE_LINE_KINDS`, `normalizeQuoteLineKind`, `isMoneyLine`, `computeSectionSubtotals` (keyed by section index), `buildStructuredRenderRows`, `isStructuredLineList`, `formatLineQuantity`.
  - `lib/pdf/StructuredLineRows.tsx`, used by both PDF templates only when `isStructuredLineList`.
  - `db/repository/quote.ts` exports `lineStructureOf(item)`.
  - `lib/tenders/`:
    - `constants.ts` (statuses, source types, kinds, issue codes, MAX_TENDER_ROWS 5000, 30 MB, MIME types, `sourceTypeForMime`);
    - `errors.ts` (TenderExtractionError, user-safe i18n errors `tenders.errors.*`);
    - `inspect.ts` (`readAndHash`, `detectTenderSource`); `pdfjs.ts`;
    - `queue.ts` (tender-extraction); `schedule.ts` (`scheduleTenderExtraction`, `TENDER_EXTRACTION_MODE`);
    - `process.ts` (`processTenderExtraction`); `pipeline.ts` (`runEngine`, `runTenderPipeline` → rows + `aiReport`);
    - `extract/{types,header,grid,xlsx,csv,docx,layout,pdf-text,ocr}.ts`;
    - `parse-number.ts`, `units.ts`, `numbering.ts`;
    - `classify.ts` (`classifyLines`, `assignLevelsAndIssues`, `finalizeRows`, `splitTrailingUnitQuantity`, OCR cleaners);
    - `ai-structure.ts`, `prompts.ts`, `validate.ts` (`mergeAiRows`, `checkAiRow`); `stats.ts`; `http.ts` (`toTenderView` strips storageKey/rowsOriginal).
  - `lib/auth-cookie.ts` (`shouldUseSecureCookies`, D13).
  - Features/modules:
    - `lib/company-features.ts` (+construction, +aiTenderImport);
    - `lib/permissions.ts` + `db/repository/role-matrix.ts` (+`tenders`: full/full/–/view/–/view/–);
    - `lib/storage/{keys,limits}.ts` (+area `tenders`).
- **Repository:** `db/repository/tender.ts`:
  - `createTender`, `getTender({withSnapshot})`, `getTenderStatus`, `listTenders`;
  - `setTenderStatus`, `requeueFailedTender`, `softDeleteTender`.
  - Not yet: `updateTenderRows`, `markValidated`, reset-row (B5).
- **Validators:** `validators/tender.schema.ts`. It already holds the B5 schemas (`updateTenderRowsSchema` with baseUpdatedAt, `resetTenderRowSchema`, `validateTenderSchema`); review them in B5.
- **API routes** (all `authorizeCompanyRoute({moduleKey:"tenders", action, feature:"construction"})`, class company, classified + id-params + feature-off):
  - `POST /api/tenders/upload-presign` (create);
  - `GET /api/tenders` (view), `POST /api/tenders` (create → 202 `{success, tender:{id,status,sourceType}, warning?:"duplicate_upload", duplicateOf?}`);
  - `GET /api/tenders/[id]` (view, `{success, tender}`), `DELETE /api/tenders/[id]` (delete; 409 once validated);
  - `GET /api/tenders/[id]/status` (view, `{success,item:{_id,status,progress,error,stats,updatedAt}}`);
  - `GET /api/tenders/[id]/original` (302 presigned, inline PDF/images, `?download=1`);
  - `POST /api/tenders/[id]/retry` (edit; 409 unless failed).
- **Worker:** `workers/tender-extraction-worker.ts`, `npm run worker:tenders`.
- **Seed:** Alpha `construction: true`; `tenders.review` per full company (CSV original `dpgf.csv`, 6 rows, client 1; Beta's for the isolation matrix). `makeTender` factory in `tests/setup/factories.ts`.
- **Env vars** (`.env.example`):
  - `TENDER_EXTRACTION_MODE` (queue | inline; test env = inline);
  - `TENDER_AI_MODEL` (falls back to `EXPENSE_OCR_MODEL`, then gpt-4.1-mini).
- **Packages:** `mammoth@1.13.0`; `pdfjs-dist@5.6.205` made direct (the version pdf-to-img already used). `next.config.ts` `serverExternalPackages: pdfjs-dist, pdf-to-img, tesseract.js, mammoth`.
- **i18n:** `lib/i18n/m04-messages.ts` (merged after M03): `quoteStructure.*`, `tenders.*` (errors, validation). Bell: `components/notifications-bell.tsx` + `CountBadge` `decorative` prop.
- **Fixtures:**
  - `tests/fixtures/quotes/legacy-totals.json`, `legacy-pdf-text.json`, `legacy-pdf-documents.ts` (all frozen before B1);
  - `tests/fixtures/tenders/*` + `build-fixtures.ts`;
  - `tests/fixtures/ai/tender_rows.json`.

## 4. Tests
- **Added:**
  - unit `quotes/structured-lines` (38), `tenders/{parse-number,units,numbering,classify,extract,validate}` (173), `security/auth-cookie` (15);
  - int `quotes/structured-quote` (6), `pdf/structured-quote-pdf` (6), `tenders/repository` (11), `tenders/accuracy` (6), seed +1;
  - api `tests/api/tenders/tenders-api.spec.ts` (7, incl. CSV → review with rows, native PDF → pdf_text), feature-off +8 in `m02-feature-flags.spec.ts`;
  - a11y `tests/a11y/shell-header.a11y.spec.ts` (2).
- **Latest runs:**
  - unit 1265 passed (50 files); int 487 passed (41 files);
  - api+security 1142 passed (after B3); api+security+e2e 3 browsers 1359 passed / 16 skipped (after B2);
  - bell + a11y header 10 passed; tsc ok; lint ok.
- **Accuracy table** (int, AI_MOCK):

  | fixture | method | expected | extracted | result |
  |---|---|---|---|---|
  | dpgf-gros-oeuvre.xlsx | xlsx | 125 | 125 | 100 % exact |
  | dqe-etancheite.pdf | native_pdf | 26 | 26 | 100 % exact |
  | bordereau.docx | docx + ai_structure | 14 | 14 | 100 % exact |
  | cctp-scan.pdf | ocr | 23 | 23 | 100 % rows, 100 % quantities, 0 silent |
  | photo-boq.png | ocr | 12 | 12 | 100 % rows, 100 % quantities, 0 silent |

## 5. Decisions (M04-D1…D18)
- **D1:** money is integer cents, so "roundMoney once per line" = one cent rounding per line; integer quantities give identical results (frozen fixture).
- **D2:** the M04 i18n file adds only NEW top-level namespaces (the merge in messages.ts is shallow): `quoteStructure.*`, `tenders.*`, later `workItems.*`. Do NOT add `projects.workItems.*` / `quotes.createProject.*` as nested keys of existing namespaces; use `workItems.*` and e.g. `quoteProject.*`.
- **D3:** the `tender_original` Document (B5/B6) references the tender's stored object (key under `tenders/`), no copy. Nothing deletes document objects, and the document download route presigns any key of the record.
- **D4, D5:** additive TenderDocument fields and indexes (above).
- **D6:** PDF text layer detected on the first 5 pages at upload (≥ 30 visible characters per page on average).
- **D7:** `TENDER_EXTRACTION_MODE` queue (default) / inline; enqueue timeout 5 s → tender `failed` with `queue_unavailable` (retryable).
- **D8:** ambiguous separators read the French way: lone comma = decimal; lone dot = decimal; repeated 3-digit groups = thousands; negatives rejected.
- **D9:** a numbering token needs a digit or single-letter groups; "LOT" alone is text.
- **D10:** a quantity without a unit is still an item (flagged `unit_unknown`); a unit without a readable quantity is an item flagged `qty_unparsed`. Thousands groups in text lines are resolved by quantity × price = total, otherwise flagged `qty_unparsed`. Rows above a table header are plain lines. The wrapped-line merge applies to PDF/OCR physical lines only, while the previous row has no quantity.
- **D11:** the photo fixture is a PNG (no JPEG encoder dependency).
- **D12:** OCR-only token cleaning (edge punctuation, standalone punctuation tokens).
- **D13 (pre):** session cookies stay Secure in production except on loopback hosts (Linux WebKit drops Secure cookies on http://localhost).
- **D14 (pre):** the bell's count badge is a decorative sibling. Accessible name "Notifications" (existing specs rely on it), count = description.
- **D15:** pdfjs-dist is pinned to the version pdf-to-img already uses.
- **D16:** the AI_MOCK fixture is the DOCX structure. On other AI-eligible sources the validator refuses it (`text_mismatch` on those rows), so the accuracy test does not count `text_mismatch` as a real flag.
- **D17:** the accuracy fuzzy match compares whitespace-free text (OCR word-spacing errors); thresholds unchanged.
- **D18:** draft PR #5 opened so CI runs on the branch.

## 6. Plan files updated
None yet (done at the end of the milestone: 00-GROUND-RULES §5, M05–M10 §2.1 where relevant).

## 7. Known issues & tech debt
- KI-003 unchanged.
- Watched flakes: tasks quick add on mobile-safari (local), catalogue margin on mobile-chrome (CI, §1).
- The F-step UI is not started. `PATCH /api/tenders/[id]/rows`, reset-row and validate are not built: the B5 schemas exist in `validators/tender.schema.ts`.

## 8. Manual QA result
Not run (milestone in progress).

## 9. What the next session must know
- **B5:**
  - `updateTenderRows` needs optimistic concurrency on `updatedAt` (409).
  - Source rows are hidden, never deleted (`rowsOriginal` holds the immutable snapshot for reset-row).
  - Server recompute: reuse `assignLevelsAndIssues` / parents logic from `lib/tenders/classify.ts` and `computeTenderStats`.
  - Validate creates a DRAFT quote through `createQuote` in `db/repository/quote.ts`: extend it additively to accept `tenderDocumentId`/`projectId` and the line structure. Lines already carry structure through `lineStructureOf`, and the Zod line schema accepts kind/number/level/unit/sourceRowId. Prices are cents.
  - With a projectId, add `DOCUMENT_CATEGORIES` `tender_original` (append) and create the Document records (D3).
- **B6:** `createProject` has no session (add an optional `session` param, additive). `strip.ts` needs a `workItem` entity. `PROJECT_TABS` + `available` map in `app/projects/[id]/page.tsx`.
- Alpha has construction ON in the seed, and Beta OFF (Beta calls get 403 "Feature disabled"; isolation still covered).
- Local Playwright: `npx tsc --noEmit` first, never edit sources during `next build`, and delete `playwright-report/` before `npm run lint`.
- OCR is fast here (~0.5 s/page); `tesseract.js` uses `fra.traineddata`/`eng.traineddata` at the repo root (`langPath: process.cwd()`, `gzip: false`).

## 10. Next
Continue M04 from **B5** (after the CI action in §1).
