# Handoff: M04 Tender (BOQ) → quotation → project — part 5

- Date: 2026-12-02   Branch: `milestone/m04-tender-to-quote`   Tag: none (mid-milestone)
- Commits this session (each step = step commit + "progress" commit):
  - T1: caff563, 095592b;
  - T2: 62a630c, 6de2417;
  - T3: f75e6e3, b56e532;
  - T4: 6d4751b, 555283e;
  - T5: 35b6c34, e6d6fb5;
  - T6: af38a41 + progress;
  - then this handoff commit.
- Draft PR #5 (CI only).
  - Run 46834413126 on 67cc814 (start of this session): **green**.
  - Run 46837164657 on b56e532 (T1–T3): **green**.
  - Run 46838975881 on e6d6fb5 (T4, T5) was in progress while this file was written. The handoff commit (T6 + this file) is pushed after it finishes.

## 1. Status
Partial (part 5). T1–T6 are done, committed and green locally. Next step: **T7**.
The session stopped after T6 for context protection (02-SESSION-PROMPTS §3.2).

**Action first in the next session:**
- `gh run list -b milestone/m04-tender-to-quote -L 2`: the newest run (this handoff's commit) must be green. Check that the run on e6d6fb5 is green too, or was cancelled by the handoff push. A cancelled run is acceptable only if a newer run covers the same code.
- Any failure: find the root cause (no retries).
- Never push while a run is in progress.

## 2. Steps
| Step | Status | Commit | Notes |
|---|---|---|---|
| pre, B1–B6, F1–F4 | ✅ | see parts 1–4 | |
| T1 | ✅ | caff563 | unit gaps; D36 |
| T2 | ✅ | 62a630c | index usage; D37 (tender list indexes) |
| T3 | ✅ | f75e6e3 | API contract gaps + original disposition (int) |
| T4 | ✅ | 6d4751b | security spec m04-security |
| T5 | ✅ | 35b6c34 | E2E xlsx journey + phone photo; D38 (review page bug) |
| T6 | ✅ | af38a41 | a11y + 5 fixes; D39 |
| T7, T8, Gate | ⬜ | | next: T7 |

## 3. What now exists (new in part 5, exact paths)

### Tests
- `tests/unit/tenders/schedule.test.ts` (8). It mocks BullMQ, the repository and the processor. It covers queue job ids (`<id>` / `<id>-retry-<n>`), enqueue error and the 5 s timeout (→ `failed` + `tenders.errors.queue_unavailable`), and inline mode.
- Unit gap cases added to:
  - `tests/unit/quotes/structured-lines.test.ts` ("line maths edge cases");
  - `tests/unit/quotes/structured-editor.test.ts` (blank catalogue name);
  - `tests/unit/tenders/numbering.test.ts` (LOT letters, lowercase gaps);
  - `tests/unit/tenders/parse-number.test.ts`;
  - `tests/unit/projects/work-items.test.ts`.
- `tests/integration/tenders/indexes.test.ts` (7). It covers:
  - the tender list: default, status, client, project and search;
  - the sha256 duplicate lookup;
  - the work-item list by order.
  - The checks are: no COLLSCAN, and no SORT stage on the list.
- `tests/integration/tenders/original-route.test.ts` (9). It mocks `authorizeFileDownload` and checks the disposition:
  - inline for PDF and images;
  - attachment for csv, xlsx and docx, and with `?download=1`;
  - a foreign tender gives 404, and 401/403 happen without any presign.
- `tests/api/tenders/contract-gaps.spec.ts` (6). It covers:
  - 401 and role 403 on POST /api/tenders, status, original, retry and DELETE;
  - 404 for unknown, malformed and foreign ids;
  - the retry happy path on a `no_rows` failure (a header-only CSV), and the delete shape `{_id}`;
  - a standard_user team member gets no money keys and cannot write a price.
- `tests/security/m04-security.spec.ts` (7). It covers:
  - presign type / empty / size refusal and the key prefix;
  - registration refuses foreign, documents-area, `../` and leading-slash keys;
  - foreign client/project on a tender → 400 on the field;
  - Alpha (construction ON) → Beta ids → 404 with no Beta data;
  - mass assignment on POST /api/tenders, validate, create-project and PATCH work item.
- `tests/e2e/m04/import-xlsx.spec.ts` (3 browsers). The full UI journey:
  - upload in the dialog with client 1 → review order → "10,5" → validate;
  - editor: 3 prices with Tab, subtotal 562,20 → save (the editor returns to `/quotes`);
  - send for signing → the client signs through the outbox link → Create project (draft) → 121 work items in order.
- `tests/e2e/m04/import-photo.spec.ts` (phones only):
  - photo → flags → issues filter → numbering "45"/"51" fixed → validate.
  - The phone list is virtualised (232 px cards), so the spec asserts `review-counters` and the rendered cards, not a DOM count of every row.
- `tests/a11y/m04-tenders.a11y.spec.ts` (19). axe at 1440/360 on 9 views (structured quote editor and detail included), plus a keyboard test of the import dialog with focus return.

### Code changes (all additive or bug fixes)
- `db/models/TenderDocument.ts`: the 3 list indexes end with `_id: -1` (D37).
- `app/tenders/[id]/review/page.tsx`: the extracting view stays until the reloaded detail has left the polling states (D38).
- `components/tenders/rows-editor.tsx`: dnd-kit `accessibility.container = document.body`.
- `components/tenders/original-viewer.tsx`: 4 scroll areas get `tabIndex=0 role=region aria-label=t('viewerScroll')`. New i18n key `tenders.review.ui.viewerScroll` in EN and FR.
- `components/quotes/LineItemRow.tsx`: `aria-label` on the discount %, discount amount and VAT inputs (`${t.<col>} ${lineLabel}`). The layout is unchanged.
- `app/quotes/[id]/page.tsx`: the line-items `overflow-x-auto` wrapper is a focusable `role=region` labelled `t.lineItems`.
- `components/business/ResponsivePanel.tsx`: remembers the focused element on open (`onOpenAutoFocus`) and gives focus back on close (`onCloseAutoFocus`). This applies to every M03/M04 panel.
- `components/ui/button.tsx`, `components/ui/badge.tsx`: the destructive variant text is `text-red-700 dark:text-destructive` (D39).

## 4. Tests (latest runs, this session)
- unit **1385 passed** (57 files);
- int **530 passed**: 521 at T2, then +9 `original-route` at T3 (alone 9/9). The full int suite was last run at T2.
- api **362 passed**; security **826 passed**;
- e2e 3 browsers **266 passed / 19 skipped / 0 failed** (after T6; visual baselines unchanged);
- a11y **91 passed**;
- tsc ok; lint ok.
- **Coverage (unit+int)** on M04 lib:
  - lines ≥ 90 % on every file (`schedule`/`queue` 0 → 100 %);
  - branches 100 % on `structured-editor`, `numbering`, `parse-number`, `units`, `review`, `review-editor`, `from-quote`, `serialize-work-item`;
  - `quote-calculations` has 4 unreachable guards (D36).
- **Accuracy table:** unchanged (no extraction change).

## 5. Decisions (M04-D36…D39)
- **D36, unreachable guards in `lib/quote-calculations.ts`.**
  - Decision: four guards stay in place, not covered and not removed:
    - L51 `clampNumber` non-finite: callers pass finite values only;
    - L262/L303/L323 `subtotals.get(section) ?? 0`: every section index is set first.
  - Every other branch of the money/quantity/numbering files is 100 %.
  - Why: removing defensive guards from the single money source to reach a number adds risk, and "ignore" comments would hide real gaps later.
- **D37, tender list indexes.**
  - Decision: `{companyId, createdAt:-1, _id:-1}`, `{companyId, status, createdAt:-1, _id:-1}` and `{companyId, clientId, createdAt:-1, _id:-1}`.
  - Why: the list sorts by `{createdAt:-1, _id:-1}`. With indexes ending at `createdAt`, the planner chose `companyId_1` + a blocking in-memory SORT of all the company's tenders. No TenderDocument exists in production yet.
- **D38, the review page waits for the extracted rows.**
  - Decision: `ReviewWorkspace` mounts only when the LOADED detail is out of uploaded/queued/extracting. The live status only drives the badge and progress.
  - Why: the page used the live "review" status with the stale detail (0 rows). The workspace keeps its first rows, so a user who opened the review during OCR saw "No line to show" until a reload. The photo E2E reproduced it 2/2 on phones.
- **D39, destructive buttons and badges.**
  - Decision: `text-red-700` in light mode (dark mode unchanged).
  - Why: the M00 quote Delete button measured 4.0:1 (#e7000b on #fde6e7), below WCAG AA 4.5:1. The same variant serves 41 buttons. No visual-baseline page renders one.
- **Other rules fixed in part 5:**
  - `ResponsivePanel` returns focus to its opener. Radix refocuses only a `DialogTrigger`, and these panels are opened from state.
  - Specs that need the content disposition of a download assert it at integration level: the local test storage driver never sets `Content-Disposition`.

## 6. Plan files updated
None yet (end of milestone). Phase D must do it (list from parts 2–4, plus this part):
- **00-GROUND-RULES §5:**
  - WorkItem cents (D27), `tender_original` server-only (D22), the new routes and pages, `createProject` session/extras;
  - D29–D39;
  - reusable blocks: `lib/quotes/structured-editor.ts`, `StructuredLinesTable`, `CreateProjectPanel`, `WorkItemsTab`, `useWorkItems`;
  - `ResponsivePanel` focus return; the destructive variant colour;
  - E2E traps: virtualised review list on phones; the editor's save goes to `/quotes`.
- **M07 §2.1:** work item cents and net unit price, `serializeWorkItem`, D28, `WorkItemsTab` (progress columns go there).
- **M08:** the work-items serializer; tender list indexes (D37) as a pattern for sorted lists.

## 7. Known issues & tech debt
- KI-003 unchanged.
- **E2E traps** (still valid, plus new ones):
  - WebKit `/api/me` abort → page-guard redirect;
  - Radix menu exit animation;
  - price inputs: use `fill()` or Tab;
  - new: the review list on phones is virtualised (do not count DOM rows);
  - new: after "Save changes" the quote editor navigates to `/quotes` (M00 behaviour).
- The validated tenders created by E2E journeys stay in Alpha's tender list (a validated tender cannot be deleted). The list specs compare by position, so this is harmless.
- Watched: tasks quick add on mobile-safari (local) was green in the full E2E run.

## 8. Manual QA result
Not run (milestone in progress).

## 9. What the next session must know
- **T7 (perf)** (M04 §7 T7, 01-TESTING-STRATEGY §7):
  - **Perf seed** (`tests/perf/seed-perf.ts`, append only):
    - the perf company has NO `featureFlags.construction`: set it to true, or every M04 route answers 403;
    - add a 2,000-row tender in review (with `rowsOriginal`; use deterministic ids from `tests/perf/perf-ids.ts` `perfObjectIdHex("tender:perf:big")`);
    - add a 500-work-item project (`perfObjectIdHex("project:perf:workitems")`; build items like `makeWorkItemsFromQuote`);
    - the tender original needs a stored object only if a perf route reads it (none does).
  - **Budgets** (`tests/perf/budgets.json`, `{{id:<label>}}` placeholders, D69):
    - `GET /api/tenders?page=1&limit=20` (list 300/600);
    - `GET /api/tenders/{{id:tender:perf:big}}` (300 ms p95; payload < 2 MB gzip, so measure the gzipped size once and record it);
    - `POST /api/tenders` enqueue (300). It needs an uploaded object per call. Look at how `run-latency.ts` handles `cycle` bodies. A POST that is refused before the enqueue is not a valid measure.
    - `GET /api/projects/{{id:project:perf:workitems}}/work-items` (300).
  - **Review page LCP** < 2.5 s on Pixel 7 with 4× CPU and the 2,000-row tender (Playwright + web-vitals snippet, the M03 T7 pattern if one exists; else a spec under `tests/perf/`). Also no long tasks > 200 ms while scrolling.
  - **Run rules:**
    - start `PERF_SEED=1 npx tsx tests/setup/test-server.ts` in another terminal, never while `npm run build` or another Playwright server uses port 3100;
    - check `uptime` first (load > 10 skews latency by +50 %);
    - save the result as `tests/perf/baseline-m04.json`.
- **T8:** run the M00 regression suite (`tests/e2e/regression/*`, the quotes/sign/invoices/PDF specs) on 3 browsers. It was green inside the T6 full E2E run; re-run after T7.
- **Gate:** 01-TESTING-STRATEGY §8 + `npx vitest run tests/integration/tenders/accuracy.test.ts` (print the table). Confirm the PR #5 CI run is green. Write `TESTING-GUIDE-M04.md` (format of TESTING-GUIDE-M03.md).
- **Phase D:**
  - `HANDOFF-M04.md` covering parts 1–5 + T7/T8/gate;
  - README §5, PROGRESS;
  - plan files (§6);
  - tag `m04-done`; push the branch and the tag;
  - print the M05 prompt.
- Commit messages: no Co-Authored-By / Claude / "Generated with" lines.

## 10. Next
Continue M04 from **T7**.
