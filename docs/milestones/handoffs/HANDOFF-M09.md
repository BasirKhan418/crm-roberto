# Handoff: M09 Modules, plans, licences & industry templates

- Date: 2026-12-04   Branch: `milestone/m09-modules-plans-industry-templates` (from `main` at `3213f05`)   Tag: `m09-done`
- PR #12 (base `main`), merged with a merge commit after GitHub CI was green on the final head.
- One session (with one context compaction after Wave 1); no mid-milestone handoff file was needed.

## 1. Status
**Done.** B1–B7, F1–F6 and T1–T7 are built, reviewed by the lead, merged with `--no-ff` and verified by the gate (§4).
Manual QA: `TESTING-GUIDE-M09.md` (pending, Khaled). Production migration: prepared, dry-run on test data with 0
mismatches, NOT run (needs the project owner's authorisation, `M09-migration-dry-run/README.md`).
- **User decisions this milestone:**
  - Finish M09 completely (UI, tests, gate, CI green) before merging to main (2026-12-04).
  - After the gate (2026-12-04): **merge to main as is** — leave the two mobile-safari CI test-timing failures and
    the 4 perf routes over budget as open items for M10 (§7) instead of fixing the tests first.
  - Approved test edit: `tests/e2e/regression/admin.spec.ts` finds Alpha / Beta / Gamma through the search box (M09
    specs create companies; 12 per page, newest first). Same assertions. No other existing test was edited.

## 2. Steps
| Step | Status | Commit(s) | By |
|---|---|---|---|
| Phase A + CI repairs | ✅ | 90b8687, 0b7843a, 5915667, 0ce8af1 | lead: Node 20 ICU axis label, Linux visual baselines workflow (D3), CI tsc heap (D14) |
| B1 + resolver + contract | ✅ | ab104f6, 126b31e | lead |
| B2 + B3 + B5 (+ D1, D11, D12) | ✅ | merge 905896d | agent A (Wave 1) |
| B4 | ✅ | merge 21389ca | agent B (Wave 1) |
| B6 + B7 | ✅ | merge e494095 | agent C (Wave 1) |
| Wave 1 integration | ✅ | 796b7e9 | lead: templates in the M09 seed, 100 % thresholds |
| KI-004 root cause | ✅ | merge (KI-004 helper) | helper agent: one `deflateSync` per PDF stream (D18) |
| F1 + F6 step | ✅ | merge 7eaf6d0 | agent A (Wave 2) |
| F2 + F6 section + F5 | ✅ | merge 096f5af | agent C (Wave 2) |
| F3 + F4 | ✅ | merge (Wave 2 B) | agent B (Wave 2) |
| Wave 2 lead items | ✅ | d2c1650, 48f7cb9 | lead: hidden modules in the settings sub-menu, module requests card + badge |
| T3 + T4 + chat flake | ✅ | merge (Wave 3 A) | agent A (Wave 3) |
| T5 + T6 | ✅ | a54650a | agent B (Wave 3) |
| T7 prep + T1/T2 gaps | ✅ | merge (Wave 3 C) | agent C (Wave 3) |
| D22, migration verification, gate, perf | ✅ | a156c3b, 89b9272, gate commits | lead |

### How the parallel agents were used
- One rules file, now `handoffs/M09-AGENT-RULES.md` (M08 rules + §13–§19: M09 specifics, decisions, owners per wave,
  isolation rules, report format), copied to the scratchpad and extended before each wave.
- Wave 1 (backend, 3 agents + 1 helper): A = entitlements cache / compat / user limit / migration / company module
  routes; B = Super Admin commercial APIs + licence cron; C = templates engine + terminology. KI-004 helper in parallel.
- Wave 2 (frontend, 3 agents): A = useTerm, hidden menus, banner, industry step; B = admin modules / plans /
  subscriptions / licence card; C = settings modules, template section, template builder.
- Wave 3 (tests, 3 agents, ≤ 2 test servers): A = T3/T4 gaps + chat flake (3101); B = T5/T6 (3102); C = T7 prep +
  T1/T2 gaps without a server.
- After every wave: lead review of every diff (authorizer per route, company only from auth, no findById, additive
  shapes / enums / keys, append-only registration rows, no edited tests), `--no-ff` merges, `npx tsc --noEmit` after
  each merge, then a full lead re-run on fresh servers (PROGRESS rows). Agents' numbers were never used as proof.
- Lessons: `lib/i18n/m09-messages.ts` merges conflict on the BLOCKS line every wave → rebuild from both blocks;
  deleting worktrees with copied `node_modules` loads the machine (do it before a gate, not during).

## 3. What now exists (exact paths)
- **Models:** `db/models/{ModuleDefinition,Plan,CompanySubscription,IndustryTemplate}.ts`; additive
  `Company.industryKey` / `appliedTemplates`; `CompanySettings.terminology` / `productUnits` / `dashboardWidgets`;
  AuditLog entity `module|plan|subscription`, actions `module_requested|template_applied|template_apply_failed`, index
  `audit_action_recent`.
- **Logic:** `lib/modules/{catalogue,resolve-entitlements,entitlements,subscription-state,commercial-http,
  admin-commercial-ui,modules-page}.ts`; `lib/templates/{apply-template,validate-template,http,public,template-editor,
  industry-options}.ts`; `lib/terminology.ts`, `lib/terminology-client.ts`, `lib/licence-banner.ts`;
  `lib/cron/licence-pass.ts`; `lib/pdf/pdfkit-sync-deflate.ts`; `lib/company-route-access.ts` (entitlements,
  `allowAfterLicenceEnd`).
- **Repositories:** `db/repository/{company-modules,admin-commercial-common,admin-modules,admin-plans,subscriptions,
  industry-templates,user-limit,legacy-flag-overrides}.ts`.
- **Routes:** see 00-GROUND-RULES §5 "Built in M09" (22 M09 routes, all classified in
  `tests/security/route-classification.ts`).
- **Pages / components:** `app/settings/modules`, `app/admin/{modules,plans,subscriptions,templates,templates/[key]}`,
  `app/admin/companies/[id]` (licence card, effective modules, legacy flags read only, apply template),
  `components/{licence-banner.tsx,workspace-setup/industry-step.tsx}`, `components/settings/modules/*`,
  `components/admin/{commercial,templates}/*`, `hooks/{useTerm,useCompanyModules,useCompanyTemplates,
  useAdminCommercial}.ts`.
- **Scripts:** `scripts/seed-modules-and-plans.ts` (`seed:catalogue`), `scripts/seed-industry-templates.ts`
  (`seed:templates`), `scripts/seed-m09.ts`, `scripts/migrations/20261205-feature-flags-to-subscriptions.ts`
  (`migrate:subscriptions`), `scripts/migrations/verify-feature-flags-to-subscriptions.ts` (`verify:subscriptions`).
- **CI:** `.github/workflows/visual-baselines.yml` (Linux baselines on the CI image); tsc step 4 GB heap.

## 4. Tests (gate on the final head, fresh servers, lead machine)
```
npm run lint            → ok
npx tsc --noEmit        → ok
npm run build           → ok
npm run test:unit       → Test Files 160 passed (160) / Tests 4403 passed (4403)
npm run test:int        → Test Files 132 passed (132) / Tests 1943 passed | 1 skipped (1944)  (skip = Redis bench, no Redis)
coverage (4 lead files) → Statements 100% (329/329) · Branches 100% (311/311) · Functions 100% (74/74) · Lines 100% (276/276)
                          (resolve-entitlements 133/133, apply-template 72/72, subscription-state, terminology)
npm run test:api        → 787 passed
npm run test:security   → 1369 passed
npm run test:e2e        → 356 passed / 33 skipped / 1 failed (m02/custom-fields-records desktop: pre-existing
                          intermittent, also seen in M06; alone 3 browsers × 3 → 27 passed; green in the CI-identical run)
npm run test:a11y       → 300 passed
CI=true npx playwright test --project=api --project=security --project=desktop-chrome --project=mobile-chrome
  --project=mobile-safari --project=a11y   → 2813 passed / 33 skipped (14.3 min), 0 failed
npm run test:perf       → 46/50 PASS, exit 1 (PERF_SEED=1 server alone, 3 min settle; tests/perf/baseline-m09.json)
                          M09 admin subscriptions p95 158.8 / 146.4 ms (≤ 400) PASS; over budget:
                          /api/clients on the subscribed perf company p95 59.7 ms (≤ 37.6, D21; same route earlier in
                          the run 45.2 ms vs M08 34.2), /api/dashboard/financial p95 399.8 (≤ 300),
                          construction dashboard cold p95 880.9 (≤ 800) and cached p95 4458 (≤ 150: a stall, p50 23 ms)
GitHub CI run 47384125875 (Wave 3 head): lint/typecheck/build ✓, unit + integration ✓, Playwright 2810 passed /
                          1 flaky / 2 failed, both mobile-safari only: regression/admin (search typed before hydration,
                          the text was reset) and m09/company-modules (8) (strict mode saw a transient hidden second
                          copy of the page during navigation). Earlier run 47360809419 (Wave 1 + KI-004) fully green.
```
New test files: unit `tests/unit/{modules,templates,terminology,i18n,pdf,testing}/m09-*` + resolver/catalogue/state;
int `tests/integration/{modules,templates,migrations,perf}/m09-*` + B2–B6 files; api `tests/api/m09/*`; security
`tests/security/m09-t4-security.spec.ts`; e2e `tests/e2e/m09/*`; a11y `tests/a11y/m09-modules-plans-templates.a11y.spec.ts`.

## 5. Decisions (M09-D1…D22)
- **D1** legacy admin flag writes keep working and translate into subscription overrides; admin GETs return the
  configured flags. **Why:** existing specs and the Super Admin UI toggle through those endpoints.
- **D2** test seed: Alpha business, Beta starter + 5 overrides, Gamma suspended, Delta legacy; each resolves to its
  pre-M09 flags (proven). **Why:** zero behaviour change for the existing suites.
- **D3** Linux visual baselines generated on the CI image by a workflow. **Why:** baselines are per OS.
- **D4** no subscription → legacy flags exactly. **Why:** code works before and after the migration.
- **D5** reasons and rule order (override → addon → plan → retired → not_visible → dependency → expired).
- **D6** licence status rules (trial, past_due / grace with warning, cancelled until end, expired = core only).
- **D7** `productUnits` / `dashboardWidgets` on CompanySettings. **Why:** no other model stored what templates add.
- **D8** i18n namespace `settingsModules`. **Why:** shallow i18n merge (new top-level namespaces only).
- **D9** seeded Alpha / Beta get 1,000 extra users / GB. **Why:** limits never block shared suites; limits are
  proven on own companies.
- **D10** no new vercel.json cron; licence pass inside `/api/cron/reminders` + own route + scheduler job. **Why:** Hobby.
- **D11** storage limit = min(M06 quota, plan limit) with the existing 402 contract. **Why:** no response change.
- **D12** every direct reader of `Company.featureFlags` resolves through the entitlements. **Why:** overrides must
  work everywhere.
- **D13** module requests = AuditLog rows + admin list + badge. **Why:** no Super Admin notification model.
- **D14** CI tsc step 4 GB heap. **Why:** OOM exit 134 on the runner.
- **D15** (agent A, Wave 1) cache keeps M09 inputs only, Company row always fresh; admin GETs show configured flags;
  seats = active users + pending invitations; hiding on a legacy company materialises its subscription.
- **D16** (agent B, Wave 1) suspension → existing 401 `auth.accountSuspended` and exact restore via
  `suspendedUserIds`; priceHistory stores the new prices; platform audit rows use the zero companyId.
- **D17** (agent C, Wave 1) template fields map to real M02 entities; version bump only on real change / publish in
  use; reserved key `import`; applies and failures audited; terms replaced only when defined.
- **D18** KI-004 closed: every server PDF through `renderPdfToBuffer` (one `deflateSync` per stream). **Why:**
  pdfkit's async per-operator deflate made renders 7–34 s under load (CI quote-send toast failures since M06).
- **D19** (agent C, Wave 3) the perf company gets the licence the migration would create. **Why:** measure the
  post-migration production state.
- **D20** (agent C, Wave 3) CompanyUsage latest-period query sorted `{companyId: -1, period: -1}` (index walked
  backwards, no blocking SORT).
- **D21** `/api/clients` p95 budget on a subscribed company = baseline-m08 p95 34.2 ms × 1.10 = 37.6 ms (the user's
  ≤ +10 % rule); admin subscriptions p95 ≤ 400 ms.
- **D22** read-only `/api/exports` stays available after the licence ENDED (checked against the flags configured
  before the end; never for suspension, a running licence or a company without exports). **Why:** M09 §4.5 contract
  "cancelled after grace → export allowed".
- Wave 2/3 UI decisions (recorded in the agent reports, binding for later work): `termOr` / `termLabel` replace only
  defined terms (French gender agreement not adjusted in composite labels); terminology only in `/api/me`, not checkMe;
  "Contact us" → `/settings/modules`; custom roving-tabindex radio group (Enter must select); legacy flags card truly
  read only; PATCH bodies send changed keys only; subscriptions KPIs counted client-side, MRR "estimated"; M02
  custom-field / workflow editors reused through optional props (`templateMode`, `onTemplateSave`) with unchanged
  defaults; phone toasts open below `[data-fullscreen-view]` headers; auth footer `text-zinc-600`, blue count badge
  `bg-sky-700` (contrast).

## 6. Plan files updated
00-GROUND-RULES §5 "Built in M09" + "Traps learned in M09"; M10 §2.4 "Built in M09"; README §5; PROGRESS;
known-issues (KI-004 closed); DEPLOYMENT (licence cron row).

## 7. Known issues & tech debt
- **Open for M10 (user decision: merged with these open):**
  - CI mobile-safari: `tests/e2e/regression/admin.spec.ts` must wait for hydration before typing in the search box
    (retry the fill until the filtered list shows); `tests/e2e/m09/company-modules.spec.ts` (8) and
    `tests/e2e/m09/licences.spec.ts` (5) should target the visible element (`.filter({ visible: true })`) after
    navigations. Test edits need the user's approval.
  - Perf: `/api/clients` on a subscribed company p95 59.7 ms vs the 37.6 ms budget (authorizer + entitlements path:
    profile `entitlementContextForCompany` / `getCompanyUserObjectIds`), `/api/dashboard/financial` 399.8 ms,
    construction dashboard cold 880.9 ms / cached p95 4458 ms (p50 23 ms: one stall). Re-measure on a quiet machine
    first (M08 passed 47/47 on the same routes), then optimise.
- `tests/e2e/m02/custom-fields-records.spec.ts:56` (desktop) intermittent under parallel load (M06 and M09 gates);
  passes alone and in the CI-identical run. Likely Alpha client list pagination with other specs' clients.
- `POST /api/cron/licences` in E2E processes every subscription on the shared server (harmless with the current seed).
- A DB-only module on a legacy company is listed in the catalogue but not in `/api/settings/modules` (no entitlement
  state). No failure; revisit if custom modules are added.
- The admin subscriptions overview sorts after the `$lookup` in memory (~12 ms at 1,000 companies; within budget).
- French gender agreement in composite labels with custom terms (e.g. "Aucune ordre de travail").
- Onboarding tour keys copied in `tests/e2e/m09/helpers.ts` from `tests/setup/factories.ts` (one source would be nicer).

## 8. Manual QA result
Pending: `TESTING-GUIDE-M09.md` (15 checks, ~60 min).

## 9. What the next session must know
- Production migration is ready but NOT run: ask the project owner; follow `M09-migration-dry-run/README.md`.
- Set real plan prices before the demo (`/admin/plans`); payments are M11.
- New server PDFs: `renderPdfToBuffer` only. New menu entries: `isNavPathHidden`. New entity labels: `useTerm`.
- Tests must create their own companies for licence / plan / template mutations (rules §19 isolation).

## 10. Next
M10 Release hardening, full regression, demo & handover (`M10-release-hardening-and-demo.md`, §2.4 lists what M09
gives it).
