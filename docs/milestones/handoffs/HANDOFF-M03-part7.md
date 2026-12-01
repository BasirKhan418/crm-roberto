# Handoff: M03 Business Center — part 7 (F6, T1, T2 done)

- Date: 2026-12-01   Branch: milestone/m03-business-center   Tag: none (mid-milestone)
- Last step commits: 82ceee3 M03/F6, 580ee38 M03/T1, b38d112 M03/T2 (+ progress commits; this handoff commit follows)
- Earlier parts (read all six):
  - part 1 (`HANDOFF-M03-part1.md`): B1, decisions M03-D1…D11;
  - part 2 (`HANDOFF-M03-part2.md`): B2–B3, D12…D27;
  - part 3 (`HANDOFF-M03-part3.md`): B4–B5, D28…D39;
  - part 4 (`HANDOFF-M03-part4.md`): B6, B7, F1, D40…D49;
  - part 5 (`HANDOFF-M03-part5.md`): F2, F3, D50…D58;
  - part 6 (`HANDOFF-M03-part6.md`): F4, F5, D59…D62.

## 1. Status
Partial (part 7).
- **Phase A baseline (this session) was green:** unit 962, int 440, tsc ok, api + security + 3 browsers 1160 passed / 14 skipped / 0 failed.
- **F6, T1 and T2 are done.** All frontend steps of M03 are now built.
  - After T2: unit **979** (38 files); int **444** (34 files); tsc ok; lint ok.
  - Last full Playwright run (after F6): api + security + desktop-chrome + mobile-chrome + mobile-safari **1175 passed / 16 skipped / 1 failed**.
    - The 2 new skips are intended: the hourly-cost E2E runs on desktop-chrome only.
    - The 1 failure is a **watched flake** (§7). It is in a pre-existing F3 spec, and it passed 16/16 when run alone.
- **Next step: T3** (API contract), then T4…T7, the gate, TESTING-GUIDE-M03.md and the final handoff.
- This session stopped after T2 to protect context: T3–T7 plus the gate are large.

## 2. Steps
| Step | Status | Commit | Notes |
|---|---|---|---|
| B1 … B7, F1 … F5 | ✅ | see parts 1–6 | |
| F6 | ✅ | 82ceee3 | time + finance tabs, /profitability, cost rate, catalogue cost; D63–D65 |
| T1 | ✅ | 580ee38 | unit branch coverage; share-token test made deterministic |
| T2 | ✅ | b38d112 | index-usage test; T2 audit |
| T3 … T7 | ⬜ | | **next: T3** |

## 3. What now exists (exact paths)

### F6 Time and profitability UI
- **Project tabs** (`app/projects/[id]/page.tsx`):
  - `time` is on (projects:view): `components/projects/ProjectTimeTab.tsx`, props `projectId, canLog (projects:edit), canManage (projects:manage), users`.
  - `finance` is on with projectFinancials:view: `components/projects/ProjectFinanceTab.tsx`, prop `projectId`.
- **`ProjectTimeTab`:**
  - Weekly grid (Mon–Sun) of my hours, with prev/this/next week buttons (`time-prev-week`, `time-this-week`, `time-next-week`).
  - Cells `time-cell-<yyyy-mm-dd>`: `inputMode="decimal"`, accept a "7,5" comma; ±0.25 steppers on mobile ("Add/Remove 15 minutes on …"); `time-note`; `time-save`; `time-week-total`.
  - Entries list (`time-entries-table` on desktop with rows `time-entry-<id>`; cards `time-entry-card-<id>` on mobile; delete button `time-delete-<id>`).
  - Person filter `time-person-filter` (projects:manage); totals per person `time-totals`.
  - Without projects:edit (technician) the cells are disabled, with a read-only note.
- **`ProjectFinanceTab`:**
  - KPI cards `finance-kpi-revenue|cost|margin|margin-pct|budget`, with an "Estimated" badge `finance-estimated`.
  - Missing-rate warning `finance-missing-rates`.
  - Recharts bar chart (`accessibilityLayer={false}`, `aria-hidden`) plus a text list `finance-breakdown`.
  - Labour per person `finance-user-<userId>`.
- **Page `app/profitability/page.tsx`:**
  - Group by `profitability-groupby` (Radix Select; options `profitability-groupby-<g>`).
  - `FinancialPeriodSelector`, opening on the current year (D64).
  - Sortable table `profitability-table` (`profitability-sort-<key>`, `aria-sort`; rows `profitability-row-<key>`; footer `profitability-total`); cards `profitability-card-<key>` on mobile.
  - CSV button `profitability-export` (D65).
  - An invalid custom period shows `profitability.validation.invalidRange` and fetches nothing.
- **`/projects` header:** a "Profitability" link `project-profitability-link` (projectFinancials:view).
- **Settings → Users** (`app/settings/users/page.tsx`):
  - An "Hourly cost" column appears when businessCenter is on AND settings:manage AND projectFinancials:view.
  - Cell `components/settings/UserCostRateCell.tsx` (`user-cost-rate-<id>`, save `user-cost-rate-save-<id>`, Enter submits; validated with `costRateSchema`; `parseCostRateInput`).
  - The page's `CompanyUser` type gains `hourlyCostRate`; inline texts gain `hourlyCostColumn` (EN/FR).
- **Catalogue:**
  - `components/catalogue/CatalogueItemModal.tsx`: prop `canViewCost`; field `catalogue-cost-price` (euros in the input, cents in the payload; empty = null); live preview `catalogue-margin-preview`. Texts `costPrice` and `marginPreview` (EN/FR).
  - `components/catalogue/CatalogueTable.tsx`: `CatalogueItem.marginPct/costPriceExcludingTax`; a margin column (`catalogue-margin-<id>`) appears when any item has `marginPct`; label `labels.marginPct`.
  - `app/catalogue/page.tsx`: `canViewCatalogueCost` = catalogue:manage OR (businessCenter on AND projectFinancials:view); passed to both modals. Duplicate copies the cost; the edit mapping carries `costPriceExcludingTax`; texts `marginPct` (EN/FR).
- **Lib (pure, client-safe):**
  - `lib/time-entries/week.ts`: `weekDays`, `buildDayCells`, `parseHoursInput`, `stepHours`, `formatHoursInput`, `planWeekSave`; types `DayCell`, `CellOperation`.
  - `lib/profitability/report-view.ts`: `PROFITABILITY_SORT_KEYS`, `periodToRange` (null when invalid), `sortReportRows`, `csvCell`, `buildReportCsv`.
- **i18n** (`lib/i18n/m03-messages.ts`, EN + FR): `time.ui.*`, `profitability.ui.*` (incl. `link`, `costRate*`).

### T1 / T2 tests
- `tests/unit/time-entries/week.test.ts` (6), `tests/unit/profitability/report-view.test.ts` (5), `tests/unit/business/m03-branches.test.ts` (6).
- `tests/unit/share/token.test.ts`: the last-character mutation is now deterministic (it used to equal the token 1 time in 64). The assertion is unchanged; this is stated in the T1 commit.
- `tests/integration/business-center/indexes.test.ts` (4).
- `tests/e2e/m03/time-finance.spec.ts` (6 tests × 3 browsers, 2 intended skips).
- Coverage: 100 % branches on `lib/profitability/compute.ts`, `lib/time-entries/rules.ts`, `lib/projects/status.ts`, `lib/calendar/ics.ts`, `lib/calendar/feed-rules.ts`, `lib/share/token.ts`.

## 4. Tests
- **Last runs:** unit **979 passed** (38 files); int **444 passed** (34 files); api + security + 3 browsers **1175 passed / 16 skipped / 1 failed** (the watched flake, §7); e2e `m03/time-finance` 16 passed / 2 skipped; tsc ok; lint ok.
- **Spec-writing traps found this session:**
  - A toast assertion after a second save can match the first toast that is still visible. Wait for state instead (button gone, `expect.poll` on the API).
  - Padding test tokens with a fixed character collides ("A1" + "0…" = "A10" + "0…"). Use a separator.
  - Every entry the time-finance spec creates is on a project it creates per browser project (deterministic totals); it deletes the entries and the project in `afterAll`.

## 5. Decisions (M03-D63…D65; D1…D62 in parts 1–6)
- **M03-D63, time grid editing.**
  - Decision:
    - One cell per day = the sum of my entries. It is editable only for 0 entries (POST) or 1 editable entry (PATCH; DELETE at 0).
    - Days with several entries or a locked entry, and days after tomorrow, are read-only (changes go through the list).
    - One optional note per save applies to the changed days.
  - Why: a cell must map to exactly one record so a save never guesses which entry to change, and the API refuses days after tomorrow.
- **M03-D64, profitability default period.** Decision: `/profitability` opens on the current calendar year. Why: projects span months, so a one-month default (the dashboard's) is mostly empty.
- **M03-D65, CSV export.**
  - Decision: the report CSV is built client-side from the loaded rows (UTF-8 BOM, comma separated, dot decimals). Text cells starting with `= + - @` (or tab/CR) are prefixed with `'`.
  - Why: the spec asks for a client-side export, and project/client names are user input (formula injection).

## 6. Plan files updated
None yet (done in the final handoff). On top of parts 2–6 §6, add to 00-GROUND-RULES §5 / future milestones:
- the page `/profitability` (built) and its reusable helpers `lib/profitability/report-view.ts`;
- `components/settings/UserCostRateCell.tsx` (M05 employee accounts can reuse the pattern for other per-user money fields);
- `lib/time-entries/week.ts` (M05 planning / absences can reuse the week helpers);
- the catalogue modal prop `canViewCost` (M06 materials should follow the same cost-visibility rule).

## 7. Known issues & tech debt
- KI-002 and KI-003 are unchanged.
- **Watched flake (pre-existing F3 spec):** `tests/e2e/m03/tasks.spec.ts` › "the project Tasks tab lists the project's tasks and adds one to the project" failed once on mobile-safari during the full run.
  - Trace: the quick-add input appeared at +0 ms, was filled, and rendered empty at +10 ms. No POST and no new request followed, so the subtree was remounted right after its first render.
  - It passed 16/16 alone (`--repeat-each=4`).
  - Checked and ruled out: no `key` on the locale; `useAuthMe` silent refreshes keep `loading` false; no layout gates `/projects/[id]`; the `/api/me/events` refresh fires only when role/company/role-matrix change.
  - Next: if it recurs, add a temporary mount counter to `TaskWorkspace` and re-run the full suite.
- **Must be fixed in T4 (mass assignment):** `POST /api/catalogue` and `PATCH /api/catalogue/[id]` accept `costPriceExcludingTax` from callers who cannot see it (`canViewCatalogueCost` false, e.g. a secretary with catalogue:edit).
  - Fix: drop the key from `parsed.data` before `createCatalogueItem` / `updateCatalogueItemById` when `!(await canViewCatalogueCost(auth))`.
  - Add an API security test (secretary sends a cost → the stored cost is unchanged, checked as administrator), and record it as M03-D66.
  - The UI already hides the field for them.
- The `FinancialPeriodSelector` (M00 component, reused on `/profitability`) has year/date inputs whose labels are visual `<p>` elements. T6 axe may flag them (`label`). Fix there with `aria-label`/`<Label htmlFor>` if it does.

## 8. Manual QA result
Not run (M00–M02 QA also still pending).

## 9. What the next session must know (T3–T7 notes, verified in code)
- **T3 API contract.**
  - Existing specs: `tests/api/{projects,tasks,calendar,documents,share-links,profitability,sidebar-business-center,dashboard-today}.spec.ts` plus the serial `m02-feature-flags.spec.ts` businessCenter block (`BUSINESS_CENTER_CALLS`).
  - Compare every route of M03 §5 (and the extra routes in parts 2–6) against these files for the 401 / 403 / 403-feature / 400 / 404 cross-company / 2xx + Zod shape set. Add only what is missing.
  - The "money absent for technician/secretary" checks already cover projects, summary, time entries and the catalogue (secretary) in `profitability.spec.ts`. Check time entries for the secretary too.
- **T4 security.**
  - Routes are classified (`tests/security/route-classification.ts`, scan test in `tests/unit/security/route-classification.test.ts`); `id-params.ts` and `ID_BODIES` were extended per step.
  - Still to verify/add:
    - the catalogue cost mass-assignment fix (§7);
    - mass assignment of `companyId`, `number` (project), `costRateSnapshot` (time entry), `downloadCount` (share link) on create/update → ignored;
    - link endpoints rejecting another company's quote/invoice/expense (int test exists in `projects/repository.test.ts`; add an API security case if missing);
    - a storageKey with another company's prefix → 400 (see `tests/security/documents-files.spec.ts`);
    - public token rate limits (`tests/security/{calendar-ics,share}.spec.ts`).
  - `tests/security/findbyid-allowlist.json` must only shrink.
- **T5 E2E.** Map §7 T5 (a)–(g) to the existing specs:
  - (a)/(b): `projects.spec.ts`;
  - (c)/(d): `tasks.spec.ts` (check the **bell notification** for the new assignee after delegation; add it if missing, desktop bell only like M02);
  - (e): calendar month with quote expiry + invoice due + task due, appointment with a 15-min reminder, then `GET|POST /api/cron/calendar-reminders` with `CRON_SECRET` (header `Authorization: Bearer` or `x-cron-secret`; value from `tests/setup/test-env.ts`) → notification; **likely missing, add it**;
  - (f): `documents.spec.ts`;
  - (g): `time-finance.spec.ts` (manager; §7 says admin, so add an admin check of the Finance labour cost if you want literal coverage).
  - Visual baselines: screenshots of the project detail and the calendar (pattern: look for `toHaveScreenshot` in `tests/e2e`). No console errors / no 5xx (fixtures already fail on console errors: `isBrowserNoise`).
- **T6 a11y.** New file `tests/a11y/m03-business-center.a11y.spec.ts`, pattern `tests/a11y/m02-settings.a11y.spec.ts`:
  - pages: `/projects`, `/projects/[id]` each tab (`?tab=`), `/tasks`, `/calendar` (month + agenda via `?view=`), `/documents`, `/share/<seeded active token>`, `/profitability`;
  - keyboard: create a task, open/close a sheet, calendar prev/next buttons.
  - Calendar grid cells are already named ("Monday 7 December, 3 items").
- **T7 perf.**
  - Budgets in `tests/perf/budgets.json` (M03 §7 T7 list). Extend `tests/perf/seed-perf.ts`: 300 projects, 20k tasks, 5k events, 3k documents, 30k time entries.
  - Raise `ICS_RATE_LIMIT_PER_HOUR` in `tests/setup/test-server.ts` when `PERF_SEED=1` (D1).
  - The M02 D54 "cycle" budgets are still open.
  - Run `PERF_SEED=1 npx tsx tests/setup/test-server.ts` in another terminal, never while `npm run build` or another Playwright server uses port 3100.
- **Run order:** `npx tsc --noEmit` → targeted Playwright → full `--project=api --project=security --project=desktop-chrome --project=mobile-chrome --project=mobile-safari --reporter=dot` (~3 min). Delete `playwright-report/` before `npm run lint`.

## 10. Next
Continue M03 from **T3** (`docs/milestones/M03-business-center.md` §7 T3), then T4–T7, the gate (01-TESTING-STRATEGY §8), `TESTING-GUIDE-M03.md`, and the final handoff `HANDOFF-M03.md` (covering parts 1–7).
