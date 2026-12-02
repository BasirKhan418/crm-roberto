# Handoff: M04 Tender (BOQ) → quotation → project

- Date: 2026-12-02   Branch: `milestone/m04-tender-to-quote`   Tag: `m04-done`
- Last step commits: c6cbf3c M04/T7, dac6e73 M04/T8, 73fb259 M04/Gate, then this handoff commit.
- Draft PR #5 (https://github.com/BasirKhan418/crm-roberto/pull/5) exists only so CI runs on the branch. CI run 46856865155 on 73fb259 (the gate commit): **green** (§4).
- This file covers the whole milestone. Each step's detail, with every path, is in the part handoffs. They stay valid and are referenced below:
  - part 1: pre, B1–B4, D1–D18;
  - part 2: CI pre-step, B5, B6, D19–D28;
  - part 3: F1, F2, D29–D31;
  - part 4: F3, F4, D32–D35;
  - part 5: T1–T6, D36–D39.
  - T7, T8, the gate and D40 are described here (part 6 work).

## 1. Status
**Done.** Manual QA is pending (the guide is `handoffs/TESTING-GUIDE-M04.md`; M00–M03 QA are also still pending).
- Every step (pre, B1–B6, F1–F4, T1–T8) is committed.
- The full 01-TESTING-STRATEGY §8 gate is green on the final code: lint, tsc, build, unit, int, api, security, e2e on 3 browsers, a11y and perf (strict, 23/23 routes plus the review page). The tender accuracy table meets its thresholds. The output is in §4.
- A tender (XLSX, CSV, Word, PDF with text, scanned PDF, photo) is imported and extracted in the original order, reviewed side by side with the untouched original, and validated into a draft structured quote. The quote is priced, sent and signed with the existing flow, and becomes a project with work items in one idempotent click. Field staff see work items without prices.

## 2. Steps
| Step | Status | Commit | Notes |
|---|---|---|---|
| pre | ✅ | 3ce3a8c, c695327, 22b246a, 0040558 | Linux CI root causes + baselines; D13, D14, D19 |
| B1 | ✅ | c0c3568 | structured quote/invoice lines, PDFs; D1, D2 |
| B2 | ✅ | e08385f | TenderDocument, repository, upload, queue, feature `construction`; D3–D7 |
| B3 | ✅ | eb64024 | engines XLSX/CSV/DOCX/PDF text/OCR + classification; D8–D10 |
| B4 | ✅ | 6e01619 | AI step + deterministic validator, worker, fixtures, accuracy; D11, D12, D15–D17 |
| B5 | ✅ | 5b300a8 | review API, validate → draft quote; D20–D26 |
| B6 | ✅ | b1eab12 | quote → project + work items; D23, D27, D28 |
| F1 | ✅ | 05c96c7 | /tenders + import dialog; D29 |
| F2 | ✅ | 4d4f390 | review screen; D30, D31 |
| F3 | ✅ | 3372999 | structure-aware quote editor + detail; D32, D33 |
| F4 | ✅ | 151dda1, 67cc814 | create project, work items tab, documents badges; D34, D35 |
| T1 | ✅ | caff563 | unit gaps; D36 |
| T2 | ✅ | 62a630c | index usage; D37 |
| T3 | ✅ | f75e6e3 | API contract gaps |
| T4 | ✅ | 6d4751b | security |
| T5 | ✅ | 35b6c34 | E2E journeys; D38 |
| T6 | ✅ | af38a41 | a11y + 5 fixes; D39 |
| T7 | ✅ | c6cbf3c | perf seed, budgets, review page vitals; D40 |
| T8 | ✅ | dac6e73 | M00 regression on 3 browsers (65 passed / 4 skipped) |
| Gate | ✅ | 73fb259 | full gate + perf on the final code + TESTING-GUIDE-M04.md |

## 3. What now exists (exact paths)
The full inventory, with every exported function and data-testid, is in the part handoffs §3. Summary of what later milestones depend on:

### Models (`db/models/`)
- `TenderDocument.ts`:
  - per M04 §4.1, plus `rows[].hidden`, `rowsOriginal` (immutable snapshot), `extraction.progress` and `extraction.removedHeaders` (D4);
  - row prices are integer cents (D20);
  - indexes `{companyId, status, createdAt:-1, _id:-1}`, `{companyId, createdAt:-1, _id:-1}`, `{companyId, clientId, createdAt:-1, _id:-1}` (D37), `{companyId, projectId}` and `{companyId, "original.sha256"}`.
- `WorkItem.ts`:
  - kinds `item|section|note`; statuses `not_started|in_progress|done|removed`;
  - money in integer cents (D27);
  - `completedQuantity` and `completedPercent` are reserved for M07;
  - `sourceAmendmentId`;
  - indexes `{companyId, projectId, order}` + unique partial `work_item_company_quote_line`.
- Additive fields:
  - `Quote` / `Invoice` lines: `kind/number/level/unit/sourceRowId`, quantity min 0;
  - `Quote.tenderDocumentId` (model versions 6);
  - `Company.featureFlags.construction` (default false) and `aiTenderImport` (null = follows construction);
  - AuditLog entities `tender` / `workItem`, and actions `validated`, `rows_edited`, `extraction_retried`.

### Libraries
- `lib/quote-calculations.ts` (structured helpers), `lib/pdf/StructuredLineRows.tsx`.
- `lib/tenders/*`:
  - constants, errors, inspect, queue, schedule, process, pipeline;
  - `extract/{xlsx,csv,docx,layout,pdf-text,ocr,header,grid,types}.ts`;
  - parse-number, units, numbering, classify, ai-structure, prompts, validate, stats;
  - review, review-editor, upload, original-preview, http.
- `lib/quotes/structured-editor.ts`.
- `lib/work-items/{constants,from-quote}.ts`, `lib/projects/serialize-work-item.ts`.
- `lib/documents/constants.ts` (`USER_DOCUMENT_CATEGORIES`, `tender_original`).
- `lib/auth-cookie.ts` (D13).

### Repositories (`db/repository/`)
- `tender.ts`, `work-item.ts`.
- `quote.ts`: `createQuote(…, links?)`, `lineStructureOf`.
- `project.ts`: `createProject({session?, extras?})`, `announceCreatedProject`.
- `document.ts`: `createLinkedDocument`.

### API routes (all class `company`, feature `construction`; registered in route-classification, id-params, ID_BODIES, feature-off)
- `POST /api/tenders/upload-presign` (tenders:create);
- `GET /api/tenders` (view), `POST /api/tenders` (create, 202 enqueue);
- `GET /api/tenders/[id]` (view), `DELETE /api/tenders/[id]` (delete; 409 once validated);
- `GET /api/tenders/[id]/status`, `GET /api/tenders/[id]/original` (302 presigned, `?download=1`);
- `POST /api/tenders/[id]/retry` (edit);
- `PATCH /api/tenders/[id]/rows` (edit, `baseUpdatedAt` → 409);
- `POST /api/tenders/[id]/reset-row` (edit);
- `POST /api/tenders/[id]/validate` (tenders:create + quotes:create);
- `POST /api/quotes/[id]/create-project` (projects:create + quotes:view; 201 new / 200 `alreadyExisted`);
- `GET /api/projects/[id]/work-items` (projects:view);
- `PATCH /api/work-items/[id]` (projects:edit).

### Pages, components, hooks
- **Pages:**
  - `/tenders`, `/tenders/[id]/review` (both in `proxy.ts` and `lib/route-access.ts`; sidebar entry `nav-tenders`, D29);
  - `/quotes/[id]` (structured table, Source tender, Create/Open project);
  - `/quotes/[id]/edit` (keeps the structure);
  - `/projects/[id]` (Work items tab; Submitted quote entry in Documents).
- **Components:**
  - `components/tenders/*` (TenderStatusBadge, tender-upload-dialog, rows-editor, original-viewer, review-workspace, validate-dialog);
  - `components/quotes/{LineItemRow,LineItemsBuilder,CatalogueMatchDialog,StructuredLinesTable,QuoteTotals,CreateProjectPanel}.tsx`;
  - `components/projects/{work-items-tab,SubmittedQuoteEntry}.tsx`;
  - `components/documents/DocumentsWorkspace.tsx` (badge);
  - `components/business/ResponsivePanel.tsx` (focus return);
  - `components/ui/{button,badge}.tsx` (D39).
- **Hooks:** `hooks/{useTenders,useTender,useWorkItems}.ts`.

### Scripts, workers, env vars, packages
- Worker `workers/tender-extraction-worker.ts` (`npm run worker:tenders`).
- Env vars (in `.env.example`):
  - `TENDER_EXTRACTION_MODE`: queue (default) | inline (tests);
  - `TENDER_AI_MODEL`: falls back to `EXPENSE_OCR_MODEL`, then gpt-4.1-mini.
- Packages: `mammoth@1.13.0`, `pdfjs-dist@5.6.205` (direct; worker vendored at `public/vendor/pdf.worker.min.mjs`). `next.config.ts` `serverExternalPackages` adds pdfjs-dist, pdf-to-img, tesseract.js and mammoth.
- i18n: `lib/i18n/m04-messages.ts` (EN + FR), new top-level namespaces `quoteStructure.*`, `tenders.*`, `quoteProject.*`, `workItems.*` (D2). `documents.categories.tender_original` is in `m03-messages.ts`.

### Seed and test data
- **Seed** (`scripts/seed-test.ts`, both full companies; Alpha has construction ON, Beta OFF):
  - tender "Seed DPGF" in review (6 rows, CSV original);
  - accepted structured quote DEV-2026-005;
  - project PRJ-2026-004 created from it, with 6 work items.
- **Perf seed** (`tests/perf/seed-perf.ts`, this session):
  - Perf company construction ON;
  - 2,000-row CSV tender (`tender:perf:big`);
  - accepted 500-line quote + project with 500 work items (`project:perf:workitems`).

### T7 (this session)
- `tests/perf/perf-ids.ts`:
  - `perfTenderRows`, `perfTenderCsv` (read back by the real pipeline as exactly the seeded rows, unit-tested);
  - `perfUploadCsv`, `splitAmongConnections`, `cumulativeLayoutShift` (web-vitals session windows).
- `tests/perf/run-latency.ts`:
  - `uploads` budgets: each request registers its own object, uploaded first through presign + PUT, so the run can be repeated;
  - `maxGzipBytes` (raw + gzip size column);
  - `pages` checks.
- `tests/perf/web-vitals.ts`: Chromium with the device and CDP CPU throttling; a warm-up visit, then a fresh context. It reports LCP, rows-visible time, CLS, and long tasks while scrolling.
- `tests/perf/budgets.json`: 4 new routes + 1 page. Baseline: `tests/perf/baseline-m04.json`.

## 4. Tests
- **Added in M04:**
  - **Unit:** 1036 → 1395 (57 files). tenders/*, quotes/structured-lines, quotes/structured-editor, projects/work-items, security/auth-cookie, testing/perf-ids.
  - **Integration:** 457 → 530 (46 files). quotes/structured-quote, pdf/structured-quote-pdf, tenders/{repository, accuracy, validate, review-routes, indexes, original-route}, projects/quote-to-project.
  - **API:** `tests/api/tenders/{tenders-api,review-api,contract-gaps}.spec.ts`, `tests/api/projects/work-items.spec.ts`, and feature-off checks for every M04 route in `tests/api/m02-feature-flags.spec.ts`.
  - **Security:** `tests/security/m04-security.spec.ts`; isolation matrix extended.
  - **E2E** (`tests/e2e/m04/`): tenders-list, tender-review, quote-editor, quote-to-project, import-xlsx, import-photo.
  - **A11y:** `tests/a11y/{shell-header,m04-tenders}.a11y.spec.ts`.
- **Gate output, on the final code** (73fb259; `TSC OK` is echoed by the gate command; lint prints nothing when clean):
```
> lint          eslint: no errors
TSC OK
> build         ✓ Compiled successfully in 8.0s
> test:unit     Test Files  57 passed (57) · Tests  1395 passed (1395)
> test:int      Test Files  46 passed (46) · Tests  530 passed (530)
> test:api      362 passed (35.5s)
> test:security 826 passed (44.1s)
> test:e2e      266 passed / 19 skipped (3.1m)   (desktop-chrome, mobile-chrome, mobile-safari)
> test:a11y     91 passed (1.4m)
GATE_EXIT=0
```
- **Perf** (strict, 20 connections × 15 s, `PERF_SEED=1` server, load 5–8, `tests/perf/baseline-m04.json`, PERF_EXIT=0). M00–M03 routes all PASS (unchanged); M04 rows:
```
route                                                  | p50   | p95   | p99   | budget p95/p99 | req   | gzip KB   | result
GET /api/tenders?page=1&limit=20                       | 12.3  | 15.2  | 22.3  | 300/600        | 23663 |           | PASS
GET /api/tenders/<2,000-row tender>                    | 169.9 | 198.5 | 217   | 300/600        | 1752  | 51.6/1953 | PASS
GET /api/projects/<500 work items>/work-items          | 84.7  | 102.5 | 110.5 | 300/600        | 3502  |           | PASS
POST /api/tenders (enqueue, one upload per request)    | 38.5  | 52.7  | 71.3  | 300/600        | 2999  |           | PASS
page: tender review (2,000 rows), Pixel 7, 4× CPU      | rows 399 ms | LCP 440 ms | CLS 0 | 0 long tasks while scrolling (≤ 200 ms) | PASS
```
- **Tender accuracy table** (`npx vitest run tests/integration/tenders/accuracy.test.ts --silent=false`, AI_MOCK):
```
fixture                 | source   | method            | expected | extracted | exact % | matched % | exact qty % | silent errors | OCR conf.
dpgf-gros-oeuvre.xlsx   | xlsx     | xlsx              | 125      | 125       | 100     |           |             |               |
dqe-etancheite.pdf      | pdf_text | native_pdf        | 26       | 26        | 100     |           |             |               |
bordereau.docx          | docx     | docx+ai_structure | 14       | 14        | 100     |           |             |               |
cctp-scan.pdf           | pdf_scan | ocr+ai_structure  | 23       | 23        |         | 100       | 100         | 0             | 0.796
photo-boq.png           | image    | ocr+ai_structure  | 12       | 12        |         | 100       | 100         | 0             | 0.783
```
- **T8 regression** (`tests/e2e/regression/*`, 3 browsers): 65 passed / 4 skipped (3× KI-003 fixme, 1 mobile-only check on desktop).
- **CI:** run 46841339601 on 535f877 (start of this session) was green. Run **46856865155 on 73fb259 (gate commit): green**. Lint/typecheck/build ok; unit + integration 1925 passed (103 files); Playwright api + security + e2e (3 browsers) + a11y 1545 passed / 19 skipped (12.9 m), no flaky test.

## 5. Deviations from the plan / decisions (M04-D1…D40)
D1–D39 are in the part handoffs §5 (part 1: D1–D18, part 2: D19–D28, part 3: D29–D31, part 4: D32–D35, part 5: D36–D39). The ones that bind future milestones:
- **D1:** money in integer cents; one cent rounding per line.
- **D2:** new top-level i18n namespaces only.
- **D3, D22:** `tender_original` references the tender's object and is server-only.
- **D7:** `TENDER_EXTRACTION_MODE`, 5 s enqueue timeout.
- **D8–D10:** French number parsing; numbering tokens; item flags.
- **D13:** Secure cookies except on loopback.
- **D14:** the bell's name stays "Notifications".
- **D20, D27:** tender and work-item money in cents (net unit price).
- **D23, D35:** no priced quote PDF in project documents; the Submitted quote is a link entry for quotes:view only.
- **D26:** validate claims the tender first.
- **D28:** a quote filed in a project fills that project.
- **D29:** the Tenders sidebar entry is client-side gated, not in `/api/sidebar`.
- **D30:** source rows are hidden, never deleted.
- **D32:** legacy quotes keep the exact M00 editor/PDF.
- **D33:** catalogue matched by name.
- **D34:** `quote-create-project` create|open.
- **D36:** 4 unreachable guards kept in the money file.
- **D37:** sorted-list indexes end with `_id: -1`.
- **D38:** the review page waits for the reloaded detail.
- **D39:** destructive variant `text-red-700`.

New in this session:
- **M04-D40, browser budgets and the enqueue budget.**
  - Decision:
    - LCP, CLS and long tasks are read from the browser's own PerformanceObserver entries (buffered), which are the entries the web-vitals library reads. The library is not added as a dependency.
    - The review page is budgeted on two numbers: LCP, and the time the first data row appears (MutationObserver). Both must be < 2.5 s.
    - Long tasks are measured while the 2,000-row list is scrolled to its end in 40 steps.
    - `POST /api/tenders` is measured with every request registering its own freshly uploaded object (presign + PUT before the measurement), with the test server's inline extraction running after each 202.
    - Browser code in the runner is passed as source text.
  - Why:
    - One devDependency less for a 30-line observer.
    - The measured LCP (~0.4 s) was an early shell paint that the data rows never outgrow, so LCP alone would not prove the 2,000 lines are drawn.
    - A storage object can be registered only once (409 otherwise), so a looping body would measure refusals, not the enqueue.
    - Inline extraction is stricter than production's separate worker, and all 6,000 measured uploads were extracted to review with 0 failed.
    - tsx compiles named functions with an `__name` helper that does not exist in the page (the first run reported no LCP at all).
    - The CPU throttle was checked: rows at 133 ms at 1×, ~390 ms at 4× and 2,028 ms at 20×.
- **No deviation from M04 §7 T7/T8 otherwise.** The spec names `tests/e2e/tenders/*.spec.ts`; the specs live in `tests/e2e/m04/` (session rule, part 5) and `field-staff-no-prices` is part of `m04/quote-to-project.spec.ts`.

## 6. Plan files updated
- `00-GROUND-RULES.md` §5:
  - §5.1 "Built in M04": models, cents, indexes, flags, storage area, `tender_original`, `createProject` / `createQuote` extras, env vars, worker, packages;
  - §5.2: M04 routes as built;
  - §5.3: reusable M04 building blocks (incl. ResponsivePanel focus return and the destructive colour), D29–D40 summary, and the M04 traps (i18n namespaces, virtualised phone list, `/quotes` after save, price inputs, WebKit `/api/me`, Radix menus, `priceQuote`, D28, `Content-Disposition`, tsx `__name`).
- `M07-progress-amendments-invoicing-completion.md`: new §2.2 "Built in M04":
  - work item cents and the net unit price;
  - `completedQuantity` / `completedPercent`;
  - `serializeWorkItem` whitelist + financial keys;
  - D28;
  - `sourceAmendmentId` and the unique partial index;
  - `WorkItemsTab` (progress columns go there);
  - structured invoice lines.
- `M08-global-construction-dashboard.md`: new §2.2 "Built in M04":
  - the work-items serializer and contractual sums in cents;
  - the D37 sorted-list index pattern;
  - perf data and page budgets.
- `README.md` §5, `PROGRESS.md`.

## 7. Known issues & tech debt
- **KI-003:** unchanged (expense VAT-inclusive 1-cent drift; `test.fixme`; awaiting the client's decision).
- Validated tenders created by E2E journeys stay in Alpha's tender list (a validated tender cannot be deleted). The list specs compare by position, so this is harmless.
- `app/catalogue/page.tsx` `loadItems` has no stale-response guard (legacy M00; consider in M10).
- A project number consumed by a losing concurrent create-project leaves a gap. This is acceptable: projects are not legally continuous.
- The AI step is mocked in every automated suite (`AI_MOCK=1`). The live check is `TENDER_AI_LIVE=1 npx vitest run tests/integration/tenders/accuracy.test.ts` with a real `OPENAI_API_KEY` (staging).
- Vercel deployments have failed since June; left alone as instructed.

## 8. Manual QA result
Not run yet. The guide is `handoffs/TESTING-GUIDE-M04.md` (8 checks = M04 §8, every login). M00–M03 QA are also still pending.

## 9. What the next session must know
- **Read before M05:** this file, `00-GROUND-RULES.md` §5 (Built in M03 + M04, building blocks, traps), and `M05-planning-employees-checklists-pwa.md` §2.1.
- **Construction gating:** M04 routes use `feature: "construction"`, and Alpha has it ON while Beta has it OFF. The Beta isolation matrix therefore stops at 403. Cross-company reads with the feature on are tested from Alpha → Beta ids in `tests/security/m04-security.spec.ts`; copy that pattern for M05 construction routes. Feature-off checks go in the serial `tests/api/m02-feature-flags.spec.ts`.
- **Shared seeded records:**
  - never add tasks to Alpha's seeded in-progress project;
  - never call create-project on Alpha's seeded accepted quote DEV-2026-005 (D28);
  - E2E projects are created as draft and deleted;
  - restore the technician's cost rate (45);
  - never clear the outbox.
- **E2E traps:** see 00-GROUND-RULES §5.3.
  - Virtualised phone lists: assert counters.
  - Quote "Save changes" → `/quotes`.
  - `fill()` or Tab on price inputs.
  - WebKit `/api/me` abort.
  - Radix menu exit animation.
  - `main main` headings.
  - The bell's name stays "Notifications".
- **Perf:**
  - `PERF_SEED=1 npx tsx tests/setup/test-server.ts`, then `npm run test:perf` (~6 min);
  - never run it while `npm run build` or a Playwright server uses port 3100;
  - check `uptime`;
  - page budgets live in `budgets.json` `pages` (use them for the M05 PWA/planning page LCP).
- **Run order:** `npx tsc --noEmit` → targeted Playwright → full run. Delete `playwright-report/`, `test-results/` and `coverage/` before `npm run lint`.
- **Commits** carry no Co-Authored-By / Claude / "Generated with" lines.

## 10. Next
**M05 Planning, employees & absences, checklists, reminders, PWA & push** (`docs/milestones/M05-planning-employees-checklists-pwa.md`), on a new branch `milestone/m05-planning-pwa` created from `milestone/m04-tender-to-quote` at tag `m04-done` (main is still at M03's 730e18a; M04 is not merged yet).
