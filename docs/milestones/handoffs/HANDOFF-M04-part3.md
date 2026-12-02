# Handoff: M04 Tender (BOQ) → quotation → project — part 3

- Date: 2026-12-02   Branch: `milestone/m04-tender-to-quote`   Tag: none (mid-milestone)
- Commits this session: 05c96c7 (F1), 4d4f390 (F2), progress commits, then this handoff commit.
- Draft PR #5 (CI only). CI run 46819680238 on ad259ec (start of this session) was **green**. The branch is pushed with this handoff; check the new run first (§1).

## 1. Status
Partial (part 3). F1 and F2 are done, committed and green locally. Next step: **F3**.
The session stopped after F2 for context protection (02-SESSION-PROMPTS §3.2).

**Action first in the next session:**
- `gh run list -b milestone/m04-tender-to-quote -L 1`: the run on this handoff's commit must be green.
- Any failure: find the root cause (no retries).

## 2. Steps
| Step | Status | Commit | Notes |
|---|---|---|---|
| pre, B1–B6 | ✅ | see part 1 / part 2 | |
| F1 | ✅ | 05c96c7 | /tenders list + import dialog; D29 |
| F2 | ✅ | 4d4f390 | review screen; D30, D31 |
| F3, F4, T1…T8 | ⬜ | | next: F3 |

## 3. What now exists (new in part 3, exact paths)
- **Access:**
  - `/tenders` is in `proxy.ts` `protectedRoutePrefixes`.
  - `lib/route-access.ts` `canAccessCrmPath('/tenders…')` requires `featureFlags.construction === true` (strict, paid module) and `tenders:view`.
  - Sidebar: `components/app-sidebar.tsx` legacy `navItems` entry `tenders` (icon FileSpreadsheet, `data-testid="nav-tenders"`, EN "Tenders" / FR "Appels d'offres"), shown through `canAccessCrmPath` (D29).
- **Lib (client-safe):**
  - `lib/tenders/upload.ts`: `tenderFileMimeType` (extension wins), `tenderFileProblem` (type / empty / > 30 MB).
  - `lib/tenders/review-editor.ts`:
    - `EditorRow`, `toRowEdits`, `missingQuantityRowIds`, `editorCounts`;
    - `updateRow`, `setRowKind`, `splitPoint`, `splitRow`, `canMergeWithNext`, `mergeWithNext`, `removeRow`, `moveRow`, `moveRowTo`, `mergeServerRows`;
    - `parseQuantityInput`, `parseEuroInputToCents`, `parseVatInput`, `formatDecimalInput`, `formatCentsInput` (FR comma or EN dot);
    - history: `createHistory`, `pushHistory(group)`, `undo`, `redo`, `HISTORY_LIMIT` 100;
    - `rowIdOfFieldPath`.
  - `lib/tenders/original-preview.ts`: `parseCsvRecords` (reuses the CSV engine), `sanitizeOriginalHtml` (whitelist + `data-line` numbering identical to the DOCX engine), `sheetColumnName`.
- **Hooks:**
  - `hooks/useTenders.ts`: `useTenders(params)`, refreshes every 2 s while a listed tender is uploaded/queued/extracting; `isTenderPolling`, `TENDER_POLL_MS`.
  - `hooks/useTender.ts`: `useTender(id)` → `{tender, liveStatus, progress, …}`. It polls `/status` every 2 s while extracting, then reloads the detail once. Types `TenderDetail`, `TenderRow`.
- **Components (`components/tenders/`):**
  - `TenderStatusBadge.tsx` (`TenderStatusBadge`, `TenderSourceLabel`, `tenderStatusLabel`).
  - `tender-upload-dialog.tsx`: presign → PUT with progress → POST → toast → `/tenders/<id>/review`. It has a camera input on phones; a refused file never fills the title.
  - `rows-editor.tsx` (`RowsEditor`, `REVIEW_ROW_HEIGHT` 88, `REVIEW_CARD_HEIGHT` 232): virtualised `role="grid"`; cards below 640 px; dnd-kit + `sortableAccessibility`; Alt+↑/↓.
  - `original-viewer.tsx`:
    - PDF via pdf.js (worker `/vendor/pdf.worker.min.mjs`), thumbnails ≤ 50, zoom, bbox highlight. Scan bboxes are 200 DPI pixels, so they are × 72/200.
    - Image zoom; XLSX/CSV windowed grid with the source row/cell highlighted; DOCX via `mammoth` in the browser (dynamic import).
  - `review-workspace.tsx`:
    - history, autosave 1.5 s (PATCH with `baseUpdatedAt`; one request in flight), conflict AlertDialog (reload / overwrite);
    - 400 → invalid rows; resizable panes ≥ 1024 px; tabs below;
    - sticky validate footer; `flush()` before validate / reset-row.
  - `validate-dialog.tsx`: `ValidateDialog`, `FALLBACK_VAT_RATE` 17.
- **Pages:** `app/tenders/page.tsx`, `app/tenders/[id]/review/page.tsx` (extracting / failed + retry / validated banner / workspace keyed by reload count).
- **Static:** `public/vendor/pdf.worker.min.mjs` (= pdfjs-dist 5.6.205), ignored in `eslint.config.mjs`.
- **i18n** (`lib/i18n/m04-messages.ts`, EN + FR): `tenders.statuses.*`, `tenders.sources.*`, `tenders.issues.*`, `tenders.ui.*` (list + import), `tenders.review.ui.*` (review screen).
- **data-testids:**
  - F1: `tender-upload-open/-file/-title/-submit/-camera`, `tender-row-<id>`, `tender-status-<id>`, `tender-search`, `tender-status-filter`, `tender-original-<id>`.
  - F2, rows: `review-row-<rowId>` (role=row, `data-row-id`, `data-kind`, `data-hidden`), `review-row-{number,desc,unit,qty,price,vat,menu,issues}-<rowId>`, `review-action-<kind|split|merge|up|down|hide|restore|remove|reset|locate>`.
  - F2, workspace: `review-issues-filter`, `review-undo/redo`, `review-save-state` (`data-state` saved|dirty|saving), `review-counters`, `review-status`, `review-validate-open/-reason/-submit/-vat/-date/-title/-project`, `review-conflict(-reload|-overwrite)`, `review-tab-lines/-original`.
  - F2, viewer and states: `original-viewer`, `original-highlight`, `original-page`, `original-download`, `review-extracting`, `review-failed`, `review-retry`, `review-validated`, `review-resize`.

## 4. Tests
- **Added:**
  - unit `tenders/f1-access` (19), `tenders/review-editor` (27), `tenders/original-preview` (12);
  - e2e `tests/e2e/m04/tenders-list.spec.ts` (4), `tests/e2e/m04/tender-review.spec.ts` (5), helpers `tests/e2e/m04/helpers.ts` (`createTender` through the real upload flow and waiting for review; `deleteTender`; `fixtureFile`; `csvFile`).
- **Latest runs:**
  - unit **1337 passed** (55 files);
  - e2e m04 **25 passed** on desktop-chrome, mobile-chrome and mobile-safari (the second run in a row was green);
  - tsc ok; lint ok.
  - int was not re-run after F1/F2 (no server code changed; baseline 514 at the start of the session).
- **Accuracy table:** unchanged (no extraction change).

## 5. Decisions (M04-D29…D31)
- **D29, Tenders sidebar entry.**
  - Decision: the entry is a legacy `navItems` entry gated client-side by `canAccessCrmPath` (construction explicitly on + tenders:view). It is not part of `GET /api/sidebar`.
  - Why: the M03 contract tests (`tests/api/sidebar-business-center.spec.ts`, `tests/integration/business-center/sidebar-dashboard.test.ts`) pin exactly the four Business Center entries, and existing tests may not be edited. The proxy and every API still enforce access server-side.
- **D30, the review editor never deletes a source row.**
  - Decision: "Remove" deletes a row added in the current editing session and hides any other row; a merge hides the absorbed row unless it was added in this session.
  - Why: the server accepts hiding for every row and keeps the structure restorable. The client does not need the extraction snapshot, so GET stays one document read.
- **D31, pdf.js worker vendored.**
  - Decision: `public/vendor/pdf.worker.min.mjs` is a copy of `node_modules/pdfjs-dist/build/pdf.worker.min.mjs`. The unit test `tenders/original-preview` fails if the two differ (re-copy after a pdfjs-dist upgrade). `eslint.config.mjs` ignores `public/vendor/**`.
  - Why: a static same-origin worker URL is deterministic under Turbopack. Resolving a package worker with `new URL(…, import.meta.url)` was not verified for `next build`.
- **Other rules fixed in part 3:**
  - Cards below 640 px in the editor (spec), and below 768 px in the list (same `useIsMobile` breakpoint as the M03 lists).
  - The editor validates FR/EN numbers client-side; prices are typed in euros and sent in cents (D20).
  - The validate dialog's default VAT is the company default (`useCompanyDefaults`, settings:view) or 17 %.

## 6. Plan files updated
None yet (end of milestone). Still to do at the end (from part 2):
- 00-GROUND-RULES §5: WorkItem cents (D27), `tender_original` server-only (D22), the new routes and pages, `createProject` session/extras, D29–D31;
- M07 §2.1: work item cents and net unit price, `serializeWorkItem`, D28;
- M08: the work-items serializer.

## 7. Known issues & tech debt
- KI-003 unchanged.
- **E2E trap (new):** WebKit aborts an in-flight `/api/me` when the test navigates. `useAuthMe` then returns no user and the page guard redirects (to /dashboard, then /expenses on phones), which interrupts the next `goto`. Wait for the page to finish loading before navigating away. Every CRM page has this guard; it is harmless for users.
- **E2E trap (new):** Radix menus stay mounted during their exit animation. Use the `rowAction` helper pattern in `tender-review.spec.ts`: wait for `getByRole("menu")` count 0 before opening another menu.
- One local Playwright run timed out waiting 240 s for the web server (the build never reached "Compiled"). The immediate re-run was fine and nothing was left on port 3100. Watch for it; if it recurs, capture the `[WebServer]` output.
- Watched flake: tasks quick add on mobile-safari (local) was not run this session.

## 8. Manual QA result
Not run (milestone in progress).

## 9. What the next session must know
- **F3 (quote editor and PDF, structure-aware):**
  - Read `components/quotes/{QuoteForm,LineItemsBuilder,LineItemRow,QuoteTotals}.tsx`, `app/quotes/[id]/page.tsx`, `app/quotes/[id]/edit`.
  - Quote lines already carry kind/number/level/unit/sourceRowId (B1). Use `computeSectionSubtotals`, `buildStructuredRenderRows`, `isStructuredLineList` and `formatLineQuantity` from `lib/quote-calculations.ts`.
  - The number/unit columns appear only when a line has them (snapshot: a legacy quote looks exactly as before).
  - Add section/note buttons (`quote-add-section`); decimal quantities with comma or dot (reuse `parseQuantityInput` from `lib/tenders/review-editor.ts`); Tab between price cells (`quote-line-price-<index>`); the catalogue price helper with a confirmation dialog; mobile 360 px cards.
  - "Source tender" link (`quote-source-tender-link`) to `/api/tenders/<tenderDocumentId>/original` when the quote has `tenderDocumentId`.
  - The F2 E2E already reaches `/quotes/<id>` after validate: extend that journey in T5.
- **F4:** unchanged from part 2 §9 (create-project sheet, work-items tab via `PROJECT_TABS` + `available`, Documents badges, D23).
- **E2E:**
  - new specs in `tests/e2e/m04/`; reuse `tests/e2e/m04/helpers.ts`;
  - `page.request` carries the browser session;
  - the test env runs extraction inline (`createTender` polls status until review).
- **T6:** new pages `/tenders` and `/tenders/[id]/review` need axe specs (pattern `tests/a11y/m03-business-center.a11y.spec.ts`). The editor uses `role="grid"` with `role="row"`/`gridcell`/`columnheader`, and compact captions are bound with `<Label htmlFor>`.
- **T7:** the perf seed needs a 2,000-row tender and a 500-work-item project. The review page with 2,000 rows must reach LCP < 2.5 s on Pixel 7.
- **Run order** is unchanged: `npx tsc --noEmit` → targeted Playwright → full run. Delete `playwright-report/` and `coverage/` before `npm run lint`.

## 10. Next
Continue M04 from **F3**.
