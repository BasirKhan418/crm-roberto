# Handoff: M04 Tender (BOQ) → quotation → project — part 4

- Date: 2026-12-02   Branch: `milestone/m04-tender-to-quote`   Tag: none (mid-milestone)
- Commits this session: 3372999 (F3), 912fd5c (F3 progress), 151dda1 (F4), F4 progress commit, then this handoff commit.
- Draft PR #5 (CI only).
  - CI run 46828686061 on 394016f (start of this session): **green**.
  - Run 46830778448 (F3 push) was cancelled by the F4 push (`cancel-in-progress`). Mistake: the push happened while that run was in progress.
  - Run 46832186156 (F3 + F4) and the run on this handoff's commit cover the same code. Check the newest one first (§1).

## 1. Status
Partial (part 4). F3 and F4 are done, committed, pushed and green locally. Next step: **T1**.
The session stopped after F4 for context protection (02-SESSION-PROMPTS §3.2).

**Action first in the next session:**
- `gh run list -b milestone/m04-tender-to-quote -L 2`: the newest run (this handoff's commit) must be green. A cancelled older run is expected.
- Any failure: find the root cause (no retries).
- Do not push while a run is in progress.

## 2. Steps
| Step | Status | Commit | Notes |
|---|---|---|---|
| pre, B1–B6, F1, F2 | ✅ | see parts 1–3 | |
| F3 | ✅ | 3372999 | structure-aware quote editor + detail; D32, D33 |
| F4 | ✅ | 151dda1 | create project from quote, work items tab, documents badges; D34, D35 |
| T1…T8 | ⬜ | | next: T1 |

## 3. What now exists (new in part 4, exact paths)

### F3: quote editor and detail
- **Lib** `lib/quotes/structured-editor.ts` (client-safe, pure):
  - layout: `LEGACY_LINE_GRID` (the exact M00 grid), `STRUCTURED_LINE_GRID`;
  - line structure: `structureFieldsOf`, `lineKind`, `newSectionLine`, `newNoteLine`, `sectionNumberPatch` (number → level via `numberingLevel`);
  - price cells: `hasPriceCell`, `adjacentPriceIndex`;
  - subtotals: `editorSubtotals` (section subtotals + stored-subtotal amounts, same maths as the PDF);
  - catalogue prices: `catalogueMatchKey`, `matchCatalogueLines`, `applyCatalogueMatches`.
- **Components (`components/quotes/`):**
  - `LineItemRow.tsx`:
    - section / note / subtotal rows;
    - N° and unit inputs only when `structured`;
    - quantity: a text input (`inputMode=decimal`) parsed with `parseQuantityInput`;
    - price: a text input parsed with `parseEuroInputToCents`, wrapped in `data-testid="quote-line-price-<index>"`, inner input `data-price-index`;
    - `onPriceTab` handles Tab / Shift+Tab.
  - `LineItemsBuilder.tsx`: detects `isStructuredLineList`; computes subtotals; price-to-price Tab only for structured quotes; buttons `quote-add-section`, `quote-add-note`, `quote-apply-catalogue` (quote mode).
  - `CatalogueMatchDialog.tsx`: loads every catalogue page (100 per page, at most 20 pages), lists the matches (`quote-catalogue-match-<index>`), applies them only on `quote-catalogue-apply`.
  - `StructuredLinesTable.tsx`: the detail table for structured quotes (`quote-structured-lines`, rows `data-row-type` section|note|item|subtotal).
  - `QuoteTotals.tsx`: "before discount" skips non-items and keeps decimal quantities (legacy integers unchanged).
- **Pages:**
  - `app/quotes/[id]/edit/page.tsx` now keeps `kind/number/level/unit/sourceRowId`. Before, an edit dropped them, so a tender quote could not be saved: its sections became items with quantity 0, which gave a 400.
  - `app/quotes/[id]/page.tsx`:
    - structured table;
    - `quote-source-tender-link` → `/api/tenders/<tenderDocumentId>/original` (new tab), shown when `canAccessCrmPath('/tenders')`;
    - `computeQuoteLine` now receives `kind`.

### F4: create project, work items tab, documents
- **Quote detail** (`app/quotes/[id]/page.tsx`): the button `quote-create-project`.
  - `data-state="create"` when the quote is accepted or signed, the user has projects:create, and `featureFlags.construction === true`. It opens `components/quotes/CreateProjectPanel.tsx`.
  - `data-state="open"` (a link) when `GET /api/projects/<quote.projectId>` returns `sourceQuoteId` = this quote.
- **`components/quotes/CreateProjectPanel.tsx`** (ResponsivePanel, testId `quote-project-panel`):
  - export `initialProjectForm` (name "<client> · <quote number>", site address from the client, country only when it is a 2-letter code);
  - fields: name, status (draft|planned|in_progress, default planned), street/postal/city/country, dates, supervisor + team (`useCompanyUsers`; without users:view → "usersUnavailable"), materials toggle (default on);
  - submit POSTs `/api/quotes/[id]/create-project`, toasts created / alreadyExisted, then navigates to `/projects/<id>`.
  - testids: `quote-project-{name,status,street,city,supervisor,team-<userId>,materials,submit}`.
- **`hooks/useWorkItems.ts`**: `useWorkItems(projectId)` → GET `/api/projects/[id]/work-items`.
- **`components/projects/work-items-tab.tsx`** (`WorkItemsTab`):
  - table ≥ 768 px, cards below; sections indented by level;
  - money columns + `work-items-total` only when the API sent `contractAmountExcludingTax`;
  - with projects:edit: a status select (`work-item-status-<id>`) and an instructions panel (`work-item-edit-<id>` → `work-item-instructions-input` → `work-item-save`, PATCH `/api/work-items/[id]`).
- **`components/projects/SubmittedQuoteEntry.tsx`**: a link entry (`project-submitted-quote`, `project-submitted-quote-link`) with the badge "Submitted quote".
- **`app/projects/[id]/page.tsx`:**
  - `PROJECT_TABS` = overview, **workItems**, tasks, …;
  - `available.workItems = featureFlags.construction === true`;
  - the tab label comes from `workItems.ui.tab`;
  - the Documents tab renders `SubmittedQuoteEntry` above `DocumentsWorkspace` when `project.sourceQuoteId` is set and the caller has quotes:view (quote number from `summary.links.quotes`).
- **`components/documents/DocumentsWorkspace.tsx`**: `tenderBadge` (`doc-tender-original-<id>`, "Original tender") on `category === 'tender_original'`, in list and grid.

### i18n (`lib/i18n/m04-messages.ts`, EN + FR; FR calls a work item "ouvrage")
- `quoteStructure.editor.*`, `quoteStructure.catalogue.*`, `quoteStructure.detail.*`;
- `quoteProject.ui.*`;
- `workItems.ui.*`.

## 4. Tests
- **Added:**
  - unit `tests/unit/quotes/structured-editor.test.ts` (20);
  - e2e `tests/e2e/m04/quote-editor.spec.ts` (3 tests × 3 browsers);
  - e2e `tests/e2e/m04/quote-to-project.spec.ts` (3 tests × 3 browsers). It includes the technician "no price" check on the seeded PRJ-2026-004: API without money keys, no total/edit/status controls, no "€" in `main`.
- **Latest runs:**
  - unit **1357 passed** (56 files);
  - e2e m04/quote-editor 9 passed; m04/quote-to-project 9 passed;
  - regression quotes + invoices + m02 company-defaults + quote-pdf-custom-field + all m04: 61 passed / 5 skipped;
  - m03 projects + documents + journeys + all m04: 85 passed / 2 skipped;
  - a11y m03 50 passed;
  - tsc ok; lint ok;
  - int was not re-run (no server code changed this session; 514 at Phase A).
- **Accuracy table:** unchanged (no extraction change).

## 5. Decisions (M04-D32…D35)
- **D32, legacy quotes keep the legacy editor.**
  - Decision: the N°/unit columns, the section subtotals and the price-to-price Tab appear only when `isStructuredLineList(lines)`. A legacy quote keeps the exact M00 grid (`LEGACY_LINE_GRID`, unit-tested) and the M00 Tab order (price → discount).
  - The quantity and price inputs became text inputs with `inputMode=decimal` for every quote: comma or dot; prices displayed with `formatCentsInput`.
  - "Add section / Add note / Apply catalogue prices" are available on every quote; adding a section makes the quote structured.
  - Why: the spec requires a legacy quote to look exactly as before, and typing "12,5" must work in FR. The existing tests fill those inputs (`fill("150")`) and still pass.
- **D33, catalogue prices are matched by name only.**
  - Decision: an item line matches a catalogue item when the descriptions are equal with whitespace collapsed and case ignored (accents kept). A name shared by two catalogue items is never matched. Lines already at the catalogue price are not listed. The line's discount % is kept.
  - Why: the catalogue model (`db/models/Catelogue.ts`) has no reference/SKU field. The dialog lists every match before applying ("never silent").
- **D34, the Create project / Open project button.**
  - Decision: one testid `quote-create-project` with `data-state` create|open.
    - "Open project" is shown when `quote.projectId`'s project has `sourceQuoteId` = this quote.
    - A quote filed in a project without `sourceQuoteId` still shows "Create project" (D28 fills that project).
  - Panel defaults: status planned, materials on, site = client address. A blank site is omitted, so the server derives it.
  - The Work items tab shows only with construction on (the API is construction-gated). Its label is `workItems.ui.tab` (D2: no nested key under `projects.*`).
- **D35, Documents tab.**
  - Decision: the submitted quote is a link entry above the project's documents, rendered only with quotes:view (D23). `tender_original` documents carry the "Original tender" badge.
  - Why: field staff with documents:view must not reach prices.
- **Other rules fixed in part 4:**
  - The quote editor prints amounts with its default `PriceDisplay` locale (fr-FR), like the existing line totals.
  - The detail page and the work items tab pass the UI locale.

## 6. Plan files updated
None yet (end of milestone). Still to do at the end (from parts 2–3, plus this part):
- **00-GROUND-RULES §5:**
  - WorkItem cents (D27), `tender_original` server-only (D22), the new routes and pages, `createProject` session/extras;
  - D29–D35;
  - new reusable blocks: `lib/quotes/structured-editor.ts`, `StructuredLinesTable`, `CreateProjectPanel`, `WorkItemsTab`, `useWorkItems`.
- **M07 §2.1:** work item cents and net unit price, `serializeWorkItem`, D28, `WorkItemsTab` (progress columns go there).
- **M08:** the work-items serializer.

## 7. Known issues & tech debt
- KI-003 unchanged.
- CI run 46830778448 was cancelled by an early push (see the header). Not a code issue.
- **E2E traps (still valid):**
  - WebKit `/api/me` abort → page-guard redirect;
  - Radix menu exit animation (part 3 §7).
- **New E2E note:** a mouse click on a price input puts the caret inside "0.00" (select-on-focus does not survive the click). Use `fill()` or Tab into the cell.
- The quote status route is `PATCH /api/quotes/[id]/status` (draft → sent → accepted).
- Tender extraction does not read a "PU" column into prices. Specs that need priced quotes set prices with `PATCH /api/quotes/[id]` (see `priceQuote` in `quote-to-project.spec.ts`).
- **Watched:**
  - tasks quick add on mobile-safari (local): not run this session;
  - the local Playwright web-server start timeout did not recur (6 runs).

## 8. Manual QA result
Not run (milestone in progress).

## 9. What the next session must know
- **T1 (unit):**
  - audit M04 §7 T1 against the existing files: `tests/unit/tenders/*`, `tests/unit/quotes/structured-lines.test.ts`, `tests/unit/quotes/structured-editor.test.ts`, `tests/unit/projects/work-items.test.ts`;
  - add only the gaps, e.g. 100 % branches on `lib/quotes/structured-editor.ts` and `lib/tenders/review.ts` (run coverage for these files).
- **T2 (integration):** check `expectIndexUsed` on the tender list and the work-item list queries (§7 T2). Add them if missing.
- **T3 (API):** every new route × (401, 403 role, 403 feature off, 400, 404 other company, happy path with a Zod response schema). Look first at `tests/api/tenders/*`, `tests/api/projects/work-items.spec.ts`, `tests/api/m02-feature-flags.spec.ts`.
- **T4 (security):**
  - classification / id-params / ID_BODIES are already registered;
  - check that the tenant matrix covers `/api/tenders/[id]/original`, presign type/size refusal, storage key prefix, and mass assignment (`companyId`, `status: "validated"`, `quoteId` in the body).
- **T5 (E2E, `tests/e2e/m04/`):**
  - an xlsx journey: upload → review order → edit a quantity → validate → editor sections/subtotals → 3 prices with Tab → send → sign via the outbox link → create project → work items ordered;
  - a photo journey (mobile projects): issues → filter → fix → validate;
  - field-staff no-prices: already in `quote-to-project.spec.ts`; extend it only if needed.
  - Reuse `priceQuote` / `acceptQuote` patterns. Never clear the outbox.
- **T6 (a11y):** new `tests/a11y/m04-*.a11y.spec.ts` on `/tenders`, `/tenders/[id]/review`, a structured quote editor, the project Work items tab, and the Create project panel (1440 + 360).
- **T7 (perf):** perf seed with a 2,000-row tender and a 500-work-item project (`tests/perf/seed-perf.ts`, labels in `perf-ids.ts`), budgets in `budgets.json` (§7 T7), review page LCP < 2.5 s on Pixel 7.
- **T8:** M00 regression suite (quotes, sign, invoices, PDF).
- **Gate:** 01-TESTING-STRATEGY §8 + the accuracy table (`npx vitest run tests/integration/tenders/accuracy.test.ts`).
- **Run order** is unchanged: `npx tsc --noEmit` → targeted Playwright → full run. Delete `playwright-report/` and `coverage/` before `npm run lint`.

## 10. Next
Continue M04 from **T1**.
