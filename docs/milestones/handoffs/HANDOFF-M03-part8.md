# Handoff: M03 Business Center — part 8 (T3, T4, T5 done)

- Date: 2026-12-01   Branch: milestone/m03-business-center   Tag: none (mid-milestone)
- Last step commits: 8557343 M03/T3, 6488197 M03/T4 (+ 1f2c95c lint), f7eaa97 M03/T5 (+ progress commits; this handoff commit follows)
- Earlier parts (read all seven):
  - part 1 (`HANDOFF-M03-part1.md`): B1, decisions M03-D1…D11;
  - part 2 (`HANDOFF-M03-part2.md`): B2–B3, D12…D27;
  - part 3 (`HANDOFF-M03-part3.md`): B4–B5, D28…D39;
  - part 4 (`HANDOFF-M03-part4.md`): B6, B7, F1, D40…D49;
  - part 5 (`HANDOFF-M03-part5.md`): F2, F3, D50…D58;
  - part 6 (`HANDOFF-M03-part6.md`): F4, F5, D59…D62;
  - part 7 (`HANDOFF-M03-part7.md`): F6, T1, T2, D63…D65.

## 1. Status
Partial (part 8).
- **Phase A baseline (this session) was green:** unit 979, int 444, tsc ok, api + security + 3 browsers 1176 passed / 16 skipped / 0 failed. The watched tasks flake did not recur.
- **T3, T4 and T5 are done and green.**
  - After T5: unit **996** (39 files); int **449** (35 files); api + security + desktop-chrome + mobile-chrome + mobile-safari **1323 passed / 16 skipped / 0 failed**; tsc ok; lint ok.
  - The 16 skips are unchanged and intended (3× KI-003 fixme, desktop-only settings/token flows, 1 mobile-only check).
- **Next step: T6** (a11y), then T7 (perf), the gate, `TESTING-GUIDE-M03.md` and the final handoff `HANDOFF-M03.md`.
- This session stopped after T5 to protect context: T6, T7 and the gate are large.

## 2. Steps
| Step | Status | Commit | Notes |
|---|---|---|---|
| B1 … B7, F1 … F6, T1, T2 | ✅ | see parts 1–7 | |
| T3 | ✅ | 8557343 | API contract gaps (123 tests) |
| T4 | ✅ | 6488197, 1f2c95c | M03-D66 catalogue cost write gate; mass assignment; cross-company body references |
| T5 | ✅ | f7eaa97 | E2E (c) bell, (e) deadlines + reminder cron, (g) admin finance, visual baselines; M03-D67 reminder double-send fix |
| T6, T7 | ⬜ | | **next: T6** |

## 3. What now exists (exact paths)

### T3 API contract
- `tests/api/business-center-contract.spec.ts` (123 tests). It holds the gaps found after auditing every per-module spec; the per-module specs are unchanged.
  - 401 without a session and the external accountant refused, on all 55 M03 company route/method pairs (`ALPHA_CALLS`).
  - 403 per role default (00-GROUND-RULES §4.1) on 21 sub-routes (`FORBIDDEN`). Each check is refused before any write.
  - 400 with the field path on 10 mutating sub-routes (`INVALID`). Validation runs before the record is read, so seeded ids are safe.
  - 404 + no Beta name/id in the body, for Beta ids on 28 sub-routes (`CROSS_COMPANY`); unknown ids on 6 sub-routes.
  - Zod shapes of every DELETE (`{_id}`; decisions and documents also return `deletedAt`), share-link revoke and email (`{sent}`, recipients de-duplicated case-insensitively), feed-token status, `/api/clients/[id]/projects`, cron totals.
  - Secretary time entries carry no cost fields.
  - `GET|POST /api/cron/calendar-reminders`: 401 without, with a wrong, or with a CRM cookie instead of the secret; 200 with `Authorization: Bearer` or `x-cron-secret` (`TEST_CRON_SECRET` from `tests/setup/test-env.ts`).
- Feature-off coverage was already complete (serial `m02-feature-flags.spec.ts` `BUSINESS_CENTER_CALLS`).

### T4 Security
- **M03-D66 fix:**
  - `lib/financials/catalogue.ts` `withoutHiddenCatalogueCost(input, canViewCost)` drops `costPriceExcludingTax` (null included) from create/update inputs.
  - `app/api/catalogue/route.ts` (POST) and `app/api/catalogue/[id]/route.ts` (PATCH) call it with `canViewCatalogueCost(auth)` before writing. The response uses the same flag.
- **Tests:**
  - `tests/integration/business-center/catalogue-cost-gate.test.ts` (4). It uses a role-matrix override: catalogue view/create/edit without manage for the secretary, with advanced roles on.
    - The secretary's PATCH and null-clear leave the stored cost unchanged; the secretary's create stores none.
    - A manager without catalogue:manage but with projectFinancials:view still writes the cost; the administrator writes it on create.
    - It fails without the fix (proved by stashing the routes).
  - `tests/unit/financials/catalogue-cost.test.ts` (17): `withoutHiddenCatalogueCost`, `catalogueMarginPct`, `presentCatalogueItem`.
  - `tests/security/m03-security.spec.ts` (6):
    - project PATCH ignores `number`, `companyId`, `createdBy`, `deletedAt`, `status`;
    - a time entry's `costRateSnapshot` is the worker's rate (manager 60) and PATCH cannot change it, `userId`, `projectId` or `companyId` (entry dated today − 10 days, so the parallel E2E time grids never hit the 24 h/day limit);
    - share links ignore `downloadCount`, `status`, `revokedAt`, `tokenHash`, `companyId`, `createdBy`;
    - document PATCH cannot rewrite `versions`/`currentVersion`; task, event and decision PATCH keep the company and author;
    - project links refuse Beta's invoice, expense and client attachment;
    - Beta references are refused with 400 on the field by tasks (`relatedId`), calendar (`clientId`, `projectId`, also on PATCH), documents (`projectId` on upload-url, `clientId` on PATCH), time entries (`userId`, `taskId`) and decisions (`relatedDocumentIds`, `decidedBy`).
- **Already complete (verified, nothing added):**
  - `tests/security/id-params.ts` (every M03 `[param]`) and route classification (scan test);
  - `ID_BODIES`;
  - public token rate limits (`calendar-ics.spec.ts` 60/h, `share.spec.ts` 30/10 min);
  - foreign/traversal storage keys on create and versions (`documents-files.spec.ts`);
  - `findbyid-allowlist.json` unchanged.

### T5 E2E
- **`tests/e2e/m03/journeys.spec.ts`** (6 tests × 3 browsers):
  - **(e) deadlines:** the month view at the seeded deadlines shows the sent quote's expiry, the issued invoice's due date, and a task due date (one task per browser project, on quote day + 7/8/9, because a month cell shows at most 3 chips). Deadline chips link to their record.
    - The seeded quotes and invoices have fixed November 2026 dates, so their deadlines are in December 2026; the spec reads them from `GET /api/calendar?from=2026-11-15&to=2027-01-31`.
  - **(e) reminder:**
    - An appointment is created in the UI starting in 5–10 minutes (Luxembourg wall clock) with a 15-min reminder (in-app + email).
    - Then `GET /api/cron/calendar-reminders` with `CRON_SECRET` → a bell entry "Calendar reminder" + exactly one email in the outbox (a second run sends nothing).
    - Titles carry a random suffix (parallel repeats can start in the same millisecond).
  - **(g):** the admin Finance tab of the in-progress project shows the technician's labour of 360 €, the cost KPI, and the missing-rates warning.
  - **Visual baselines** (`toHaveScreenshot`, `maxDiffPixelRatio` 0.01), in `tests/e2e/m03/journeys.spec.ts-snapshots/*-darwin.png`:
    - the project detail overview tab of the seeded **completed** project (no team; nothing writes to it), as manager;
    - the calendar month grid of **January 2030** (fixed and empty, so it is deterministic).
  - These are the first visual baselines in the repo.
- **`tests/e2e/m03/tasks.spec.ts`:** new test "delegated user" runs after the existing delegation test (serial file). The standard user sees the task and the bell entry "Task delegated to you". Bell entries are `button`s inside the `menu`, not `menuitem`s.
- **Mapping of T5 (a)–(g):** (a)(b) `projects.spec.ts`; (c)(d) `tasks.spec.ts`; (e) `journeys.spec.ts` (+ `calendar.spec.ts` for the UI reminder form); (f) `documents.spec.ts`; (g) `time-finance.spec.ts` (manager 7.5 h) + `journeys.spec.ts` (admin).

### M03-D67 fix (`lib/calendar/reminder-pass.ts`)
- The reminder claim filter is now `reminders.<i>.sentAt: { $type: "null" }`.
- Regression test in `tests/integration/calendar/reminders.test.ts`: 4 concurrent passes with distinct clocks, 5 rounds, 2 reminders each → exactly 2 sends per round. It fails without the fix.

## 4. Tests
- **Last runs:** unit **996 passed** (39 files); int **449 passed** (35 files); api + security + 3 browsers **1323 passed / 16 skipped / 0 failed**; `journeys` + `tasks` E2E **90/90** with `--repeat-each=3` on 3 browsers; tsc ok; lint ok.
- **Spec-writing traps found this session:**
  - The secretary has NO catalogue create/edit by default. Catalogue edit always comes with catalogue:manage for the default roles, so the D66 case needs a role-matrix override, and therefore an integration test (overrides race with parallel API specs).
  - Feed tokens: administrators' are seeded (never revoke them); read_only (api calendar.spec), secretary/standard_user/technician (security calendar-ics.spec) and manager (e2e calendar.spec) are used by parallel specs. Do not create or revoke tokens for these users in another spec.
  - The secretary cannot see the technician's task (D16): money checks on tasks use the technician.
  - The seeded completed project has no team (`project-team-list` is absent; wait for the "Team" heading).
  - Never build unique names from `Date.now()` alone: parallel repeats collide. Use `randomUUID()`.

## 5. Decisions (M03-D66…D67; D1…D65 in parts 1–7)
- **M03-D66, catalogue cost write gate.**
  - Decision: POST/PATCH `/api/catalogue*` drop `costPriceExcludingTax` (a number or null) when the caller cannot see it (`canViewCatalogueCost`: catalogue:manage OR projectFinancials:view). The stored value stays unchanged (null on create), with no error, like the project budget amount without projectFinancials.
  - Why: a field the caller cannot see must not be writable (mass assignment). Silently ignoring it keeps the legacy catalogue form working for every role.
- **M03-D67, reminder claim on an array element.**
  - Decision: the appointment reminder claim matches `reminders.<i>.sentAt` with `{ $type: "null" }` instead of `null`.
  - Why: on an array path MongoDB also evaluates `<i>` as a field name of each element. That field is missing, and `null` matches missing, so the condition stayed true after the first claim, and concurrent cron runs (Vercel can trigger twice) each sent the reminder. `$type: "null"` matches only the stored null (`sentAt` defaults to an explicit null, and a moved start re-arms it with an explicit null).
  - Found by the T5 (e) E2E: two browser projects called the cron at the same time.

## 6. Plan files updated
None yet (done in the final handoff). On top of parts 2–7 §6, add to 00-GROUND-RULES §5 / future milestones:
- the MongoDB trap of D67 (claims on array elements use `$type: "null"`). M05 checklists/reminders and M06 purchase-order reminders will reuse the cron/claim pattern;
- `withoutHiddenCatalogueCost` (D66): M06 materials must gate cost writes the same way;
- visual baselines live next to the spec (`*-snapshots/*-darwin.png`); a Linux CI needs its own baselines (`--update-snapshots` once on the CI image).

## 7. Known issues & tech debt
- KI-002 and KI-003 are unchanged.
- The watched tasks flake (part 7 §7) did not recur in 3 full runs plus 90 repeated runs. Keep watching it in the gate.
- Visual baselines are macOS (`darwin`) only; see §6.

## 8. Manual QA result
Not run (M00–M02 QA also still pending).

## 9. What the next session must know (T6, T7, gate, verified in code where stated)
- **T6 a11y** (not started; I did not read the pattern file this session):
  - New file `tests/a11y/m03-business-center.a11y.spec.ts`, pattern `tests/a11y/m02-settings.a11y.spec.ts` (`a11y` Playwright project, Desktop Chrome, scans at 1440×900 and 360×780, waits for finite animations; see HANDOFF-M02 D57).
  - Pages: `/projects`, `/projects/[id]?tab=<overview|tasks|calendar|documents|decisions|time|finance|links>`, `/tasks` (+ supervision), `/calendar?view=month` and `?view=agenda`, `/documents`, `/share/<alpha.share.activeToken>` (public, no cookies), `/profitability`.
  - Keyboard: create a task (quick add + Enter), open/close a sheet (Escape), calendar prev/next/today buttons.
  - Calendar grid cells are already named ("Monday 7 December, 3 items").
  - Part 7 §7: `components/dashboard/financial-period-selector.tsx` year/date inputs have visual `<p>` labels; fix with `aria-label` or `<Label htmlFor>` if axe flags them.
  - `npm run test:a11y` runs alone in the gate.
- **T7 perf** (unchanged from part 7 §9):
  - Budgets in `tests/perf/budgets.json` (M03 §7 T7 list).
  - Extend `tests/perf/seed-perf.ts`: 300 projects, 20k tasks, 5k events, 3k documents, 30k time entries.
  - Raise `ICS_RATE_LIMIT_PER_HOUR` in `tests/setup/test-server.ts` when `PERF_SEED=1` (D1).
  - The M02 D54 "cycle" budgets are still open.
  - Run `PERF_SEED=1 npx tsx tests/setup/test-server.ts` in another terminal, never while `npm run build` or another Playwright server uses port 3100.
- **Gate:** 01-TESTING-STRATEGY §8 (lint, tsc, build, unit, int, api, security, e2e, a11y, perf). Then write `docs/milestones/handoffs/TESTING-GUIDE-M03.md` (format of `TESTING-GUIDE-M02.md`, one check per M03 §8 line) and the final `HANDOFF-M03.md` (parts 1–8).
- **Run order:** `npx tsc --noEmit` → targeted Playwright → full `--project=api --project=security --project=desktop-chrome --project=mobile-chrome --project=mobile-safari --reporter=dot` (~3.5 min). Delete `playwright-report/` before `npm run lint`.

## 10. Next
Continue M03 from **T6** (`docs/milestones/M03-business-center.md` §7 T6), then T7, the gate, `TESTING-GUIDE-M03.md`, and the final handoff `HANDOFF-M03.md` (covering parts 1–8).
