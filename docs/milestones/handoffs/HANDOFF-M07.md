# Handoff: M07 Progress, amendments, flexible invoicing, completion & acceptance

- Date: 2026-12-04   Branch: `milestone/m07-progress-billing-completion` (from `main` at `33f2280`)   Tag: `m07-done`
- Last commit: see `git log -1` (the handoff commit). PR #9 (base `main`).
- This file covers the whole milestone. `HANDOFF-M07-part1.md` (mid-milestone checkpoint after Phase A, B1–B7 and the
  Wave 1 integration) stays valid for the backend: every model, route, lib path, the seed, D1–D18 and the Wave 1
  agent decisions. This file adds session 2: Wave 2 (F1–F4), Wave 3 (T1–T6), Wave 4 (T7, T8), the gate and the docs.

## 1. Status
**Done.** Manual QA pending (`handoffs/TESTING-GUIDE-M07.md`, staging; M00–M06 QA also still pending).
Every step B1–B7, F1–F4 and T1–T8 is committed and merged with `--no-ff` after the lead's review; the
01-TESTING-STRATEGY §8 gate result is in §4. **What M07 delivers:** progress per work item (percent or quantity, from
the phone, with history, end-of-day batch and photos); amendments (field report with photos → manager prices them →
customer accepts with a signature or refuses on a public link; accepted amendments update the work items and the
contract total, the original quote never changes); flexible project invoicing (advance % / fixed, progress invoices
from recorded progress, final balance or one full invoice, advances deducted pro rata or on the final, a planned
schedule whose steps are proposed by a cron and never issued alone); issued invoices immutable, corrections by credit
note (AV series, negative everywhere); a Billing tab with contract total, completed, invoiced, paid, outstanding,
remaining to invoice and completed-not-invoiced; invoice send to several recipients + cc; completion reports with
photos and reservations, signed on site on the supervisor's phone or remotely by link, the signed PDF archived once
(project + client) and never editable. Technicians never see money. KI-004 moved to a queued document-delivery job.

## 2. Steps
| Step | Status | Commit(s) | By / notes |
|---|---|---|---|
| Phase A | ✅ | – | main CI 47187767706 on 33f2280 green (session 1); session 2 baseline at ad5869b: tsc 0, unit 3773, int 1747 |
| B1 | ✅ | 9212ae5 | lead (part 1) |
| B2 | ✅ | c4f7dd1 | lead (part 1), 100 % coverage |
| B3, B4 | ✅ | merge 0de54c7 | agent A, Wave 1 (part 1) |
| B5 + KI-004 | ✅ | merge b6403e4 | agent B, Wave 1 (part 1) |
| B6 | ✅ | merge 593b606 | agent C, Wave 1 (part 1) |
| B7 | ✅ | 2b6308c, 24ecd66 | lead (part 1) |
| Wave 1 integration | ✅ | 593b606, 5692531 (D17), bb98e29 | lead (part 1) |
| F1 | ✅ | edc124f, 6f7295f, ed04408 | agent A: Progress tab, opt-in `?include=settings` |
| F2 | ✅ | 75caea6, ed04408 | agent A: amendments tab + detail + report form + public page, timeline rows, `?include=contractPreview` |
| F1 + F2 merge | ✅ | b6da1b7 | lead |
| F3 | ✅ | 7797140, 8053f26, 7b1930d, 6fdf260, 430a2b6, 25e8905 → merge 43b7e3d | agent B |
| F4 | ✅ | b38cc37, f349147, a691a43 → merge 4e844cc | agent C |
| Wave 2 integration | ✅ | 06f5709 (D19), 9c0606c (D21), f9eb662 (PROGRESS) | lead |
| D22 | ✅ | 7cf80ed | lead (Wave 3 agent A finding) |
| T1, T2 | ✅ | 598e064, 99a5e3e, 6a27fe4 → merge b25505d | agent A |
| T3, T4 | ✅ | 102f3c0, ca86e92, bb58f8a → merge fc46577 | agent B |
| T5, T6 | ✅ | 291faaf, 569818b → merge 0ebbf8d | agent C |
| T5 pollution fix | ✅ | 9de2db7 → merge a9fd81b | agent C (sent back by the lead) |
| Wave 3 integration | ✅ | 4879d14 (PROGRESS) | lead |
| T7 | ✅ | 7a36533 → merge bdcdd92 | Wave 4 helper agent; the official perf run + `tests/perf/baseline-m07.json` by the lead |
| T8 | ✅ | 571df6c → merge bdcdd92 | Wave 4 helper agent |
| Gate | ✅ | see §4 | lead, alone |
| TESTING-GUIDE-M07, HANDOFF-M07, plan files | ✅ | the handoff commit(s) | Wave 4 docs agent, reviewed by the lead |

### How the parallel agents were used (session 2)
- Same set-up as Wave 1 (part 1 §2): three background agents per wave (A / B / C), each in its own git worktree under
  `.claude/worktrees/`, `git merge --ff-only <branch tip>` first, one shared rules file (`handoffs/M07-AGENT-RULES.md`,
  copied to the scratchpad and extended per wave with the lead's decisions), ports 3101/3102/3103 with at most 2
  Playwright servers, an owned-file list per agent, and append-only blocks in shared files (`lib/i18n/m07-messages.ts`
  per namespace, the security registration files).
- **Wave 2 (frontend):**
  - A = F1 + F2 (owner of `proxy.ts` / `lib/route-access.ts`, the `/field` files and `TimelineItem.tsx`);
  - B = F3 (owner of `components/invoices/*` and the accountant portal page);
  - C = F4 (owner of `components/sign/SignatureCanvas.tsx`, additive props only).
  - The four tabs were pre-registered as placeholders in part 1, so no two agents edited `app/projects/[id]/page.tsx`.
- **Wave 3 (tests, new files only):** A = T1 + T2; B = T3 + T4 (owner of `tests/security`); C = T5 + T6. After the lead's
  full run, C got a second round: its m07 specs created this year's quotes / invoices that pushed the seeded
  DEV/FAC-<year>-001 rows off page 1 of the lists the regression specs read (sorted number desc, 10 per page); the fix
  deletes the spec's own quote after create-project and dates its own invoices last year (`PAST_INVOICE_DAY`).
- **Wave 4:** one helper agent authored T7 (perf seed, budgets, runner options, index tests on volume) and T8
  (regression through the routes); one docs agent wrote this handoff, the testing guide and the plan-file sections.
  The lead ran the official perf run and the gate alone.
- **Lead review** of every diff before merging (`--no-ff`, step order): authorizer + `assertProjectAccess` on every
  route, companyId only from auth or the token record, no findById, money stripped server-side, opt-in additions only
  (strict API schemas), EN + FR, no skipped or weakened tests, existing test files only gained registration rows.
  `npx tsc --noEmit` before each merge commit. After every wave the lead re-ran every suite on fresh servers (CI waits
  skipped by the user's decision until M09/M10); agent reports were never used as proof.
- **Incidents:**
  - the lead's `pkill -f tests/setup/test-server.ts` killed the agents' test servers too → servers are stopped by PID
    only from now on;
  - Wave 3 lead run under load (3–13, the T7 helper was seeding): 8 integration files timed out in `beforeAll` (10
    tests reported skipped) → the 8 files passed alone (74/74), then the quiet re-run was 103 files / 1759 passed;
  - 7 E2E failures on mobile regression lists = the pollution above (fixed, then 298 passed / 32 skipped);
  - one a11y failure (m04 create-project panel, desktop) was a pre-existing intermittent contrast issue → D21,
    20/20 after the fix.

## 3. What now exists (exact paths)
Backend (models, repositories, every API route, cron, worker, env vars, migration, seed, factories, i18n namespaces):
`HANDOFF-M07-part1.md` §3. Added in session 2:
- **Pages:**
  - `app/projects/[id]/amendments/[amendmentId]/page.tsx` (amendment detail);
  - `app/amendment/[token]/page.tsx`, `app/completion/[token]/page.tsx` (public token pages, no shell);
  - project tabs Progress / Amendments / Billing (projectFinancials:view) / Completion in `app/projects/[id]/page.tsx`
    (lazy, registered in part 1) now render the real components;
  - `app/invoices/[id]/page.tsx` (kind badge + immutability notice + link to the credited invoice, no edit / delete
    on immutable invoices), `app/invoices/[id]/edit/page.tsx` (redirects immutable invoices to the detail page, D19),
    `app/accountant-portal/sales-invoices/page.tsx` (kind badges + credit-note link).
- **Components:**
  - Progress: `components/projects/progress/{ProjectProgressTab,ProgressEntryPanel,ProgressHistoryPanel}.tsx`.
  - Amendments: `components/projects/amendments/{ProjectAmendmentsTab,AmendmentDetail,AmendmentLineEditor,AmendmentSendDialog,ReportExtraWorkPanel,PublicAmendmentView,amendment-shared}.tsx`;
    `/field` entry `components/field/m07-field-report-extra.tsx` (mounted in `components/field/field-workspace.tsx`).
  - Billing: `components/projects/billing/{ProjectBillingTab,BillingKpis,BillingInvoicesList,NewInvoiceWizard,BillingPreviewView,BillingDialog,CreditNoteDialog,ScheduleEditor}.tsx`.
  - Completion: `components/projects/completion/{ProjectCompletionTab,CompletionDraftEditor,CompletionPhotoPicker,CompletionReservationsEditor,CompletionSignOnsite,CompletionSendRemoteDialog,CompletionReportView,completion-shared}.tsx`,
    `components/projects/completion/public/PublicCompletionView.tsx`.
  - Invoices: `components/invoices/{EmailChipsInput,InvoiceKindBadge}.tsx`; `SendInvoiceModal.tsx` gains optional
    recipients + cc behind "Several recipients or a copy" (testids `invoice-send-more`, `invoice-send-recipients`;
    the one-click default is unchanged); `InvoiceTable.tsx` hides Edit on immutable invoices.
  - Shared, additive: `components/sign/SignatureCanvas.tsx` (optional `label`, `height`, `typedName`,
    `canvasTestId`, `clearTestId`; `/sign` unchanged by default); `components/projects/media/MediaUploader.tsx`
    (`onUploaded(mediaIds)`) + `hooks/useMediaUploadQueue.ts` (returns created media ids);
    `components/projects/media/TimelineItem.tsx` (History rows for `progress`, `amendment`, `invoice`).
  - Fixes: `components/ui/count-badge.tsx` (green badge emerald-700, contrast), `components/quotes/CreateProjectPanel.tsx` (D21).
- **Hooks:** `hooks/useProjectProgress.ts`, `hooks/useProjectAmendments.ts`, `hooks/useProjectBilling.ts`,
  `hooks/useCompletionReports.ts`; `hooks/useInvoices.ts` list items carry `invoiceKind`, `creditedAmountExclTax`.
- **UI helpers (pure, unit-tested):** `lib/construction/ui-progress.ts` (`groupProgressItems`, `parseProgressText`,
  `checkProgressInput`, `QUICK_PERCENTS`, `batchEntries`), `lib/construction/ui-amendments.ts` (`toLineBodies`,
  `parseRecipients`, `suggestedLineBodies`, `amendmentActionButtons`), `lib/construction/billing-ui.ts`
  (`formatCents`, `parseEurosToCents`, `parsePercentText`, `parseVatRateText`, `addEmailChips`, `wizardRequest`,
  `wizardPrefillOfEntry`, `billingBarWidths`, `schedulePercentTotal`, `paidStatusKey`). Comma or dot decimals.
- **Finance:** `lib/construction/project-finance.ts` `uninvoicedWorkOf()` + `buildAdvanceInvoice({ …, uninvoicedWork })`
  (D22), used by `db/repository/project-billing.ts`.
- **API additions (all opt-in or new; default shapes unchanged):**
  - `GET|POST /api/invoices/[id]/credit-note/preview` — invoices:manage like the credit-note route (D16), class
    `company`; GET = the dialog context (left to credit, creditable lines), POST `{amountExclTax} | {lines}` = a
    read-only preview (`creditNotePreviewSchema` in `validators/project-billing.schema.ts`; repository
    `getCreditNoteContext`, `previewCreditNote`).
  - `GET /api/projects/[id]/progress/summary?include=settings` → adds `settings: { allowProgressOverrun }`.
  - `GET|PATCH /api/projects/[id]/amendments/[amendmentId]?include=contractPreview` → adds `contractPreview`
    (`{before, after}` in cents, or null) for projectFinancials:view holders (`amendmentContractPreview` in
    `db/repository/amendment.ts`).
  - `GET /api/invoices` list items also select `invoiceKind`, `creditedAmountExclTax`.
  - `GET /api/projects/[id]/work-items/[workItemId]/progress` answers 404 for sections / notes (was an empty 200).
- **Public pages access:** `lib/route-access.ts` `PUBLIC_TOKEN_PAGE_PREFIXES = ["/sign", "/amendment", "/completion"]`
  + `isPublicTokenPagePath()`, used by `proxy.ts` (replaces its old `bypassRoutePrefixes`; matcher unchanged, D20).
- **i18n:** `ui` / `publicUi` blocks of the `progress`, `amendments`, `billing`, `creditNotes`, `completion`
  namespaces in `lib/i18n/m07-messages.ts` (EN + FR, parity test).
- **Perf:** `tests/perf/seed-perf.ts` `seedPerfM07` (append only: 300 perf projects × 60 work items, 40 entries per
  item of started projects = 360k ProgressEntry rows, 1,500 project invoices, 21 batch projects of 300 work items, one 200-line PDF
  project), `tests/perf/perf-ids.ts` (record sets, `PERF_CYCLE_BODY_BUILDERS`), `tests/perf/run-latency.ts`
  (per-budget `body`, `connections`, `cycle.bodyBuilder`), 6 M07 budgets in `tests/perf/budgets.json`,
  `tests/perf/baseline-m07.json` (lead's official run).
- **Docs:** `handoffs/TESTING-GUIDE-M07.md`, this file.

## 4. Tests
**Added in session 2** (session 1: part 1 §4):
- Unit: `tests/unit/construction/{ui-progress,ui-amendments,billing-ui,m07-d22-advance-guard,m07-t1-normalise-progress,m07-t1-multi-vat-lifecycle,m07-t1-property-credits-amendments}.test.ts`,
  `tests/unit/security/public-token-pages.test.ts`, `tests/unit/testing/m07-t7-perf-ids.test.ts`.
- Integration: `tests/integration/construction/{f12-ui-additions,m07-t2-money-chain,m07-t2-progress-atomicity,m07-t2-cron-routes}.test.ts`,
  `tests/integration/perf/{m07-t7-indexes,m07-d30-invoice-list-index}.test.ts`,
  `tests/integration/regression/{m07-t8-standard-invoice-paths,m07-t8-credit-notes-routes}.test.ts`.
- API: `tests/api/m07/{f3-credit-note-preview,m07-t3-include-params,m07-t3-route-gaps}.spec.ts` (+ `m07-t3-helpers.ts`,
  `m07-cleanup.ts`).
- Security: `tests/security/{m07-t4-registration-tenant,m07-t4-tokens-mass}.spec.ts`; registration rows for the
  credit-note preview route in `tests/security/{route-classification,id-params}.ts` and `tenant-isolation.spec.ts`.
- E2E: `tests/e2e/m07/{money-journey,amendment-refusal,technician-no-money}.spec.ts` (+ `helpers.ts`).
- A11y: `tests/a11y/{m07-progress-amendments,m07-billing,m07-completion,m07-t6-billing-wizard,m07-t6-amendments-signatures}.a11y.spec.ts`.
- Coverage (vitest thresholds): `project-finance.ts` 217/217 branches, `amendment-state.ts` 16/16,
  `completion-state.ts` 17/17.

**Gate (01-TESTING-STRATEGY §8):**
```
Final gate on a285478 (lead, fresh servers per suite, load 2.6–7.5; nothing else of this project running):
npm run lint            → exit 0
npx tsc --noEmit        → exit 0
npm run build           → exit 0
npm run test:unit       → Test Files 133 passed (133)   Tests 3849 passed (3849)
npm run test:int        → Test Files 107 passed (107)   Tests 1777 passed (1777)
npm run test:api        → 744 passed (11.4s)
npm run test:security   → 1304 passed (13.9s)
npm run test:e2e        → 298 passed, 32 skipped (3.6m)   [desktop-chrome, mobile-chrome, mobile-safari; skips = M06 baseline]
npm run test:a11y       → 277 passed (2.2m)
CI-identical single server (CI=true npx playwright test --project=api --project=security --project=desktop-chrome
  --project=mobile-chrome --project=mobile-safari --project=a11y) → 2623 passed, 32 skipped (8.6m), exit 0
npm run test:perf       → 44/44 PASS, exit 0 (PERF_SEED=1 server alone, 3 min settle, after D30; tests/perf/baseline-m07.json)
  M07: progress summary p95 27.1 ms · work-item history 20.9 · billing summary 63.5 · billing preview 71.9 ·
  progress batch (300 entries, 5 conn) 186.9 · invoice PDF 200 lines (1 conn) 436.7 · invoices list 20.9
Coverage (vitest, tests/unit/construction): project-finance.ts 217/217 branches, amendment-state.ts 16/16,
  completion-state.ts 17/17 → 250/250 = 100 %
GitHub CI (not waited on, user decision): run 47252183109 on bdcdd92 + D29: lint/typecheck/build pass, unit+int pass,
  Playwright failed on single-server pollution → fixed by the approved cleanup (proved by the CI-identical run above).
Vercel preview of the branch: Ready (crm-roberto-i61u5hf5r…, 3 min build); production not deployed.
```

## 5. Deviations / decisions (M07-D1…D30)
D1–D18 and the accepted Wave 1 agent decisions: `HANDOFF-M07-part1.md` §5. Added in session 2:
- **D19, `/invoices/[id]/edit` redirects immutable invoices to their detail page** (advance / progress / final,
  credit notes, credited invoices). **Why:** the API already answers 409 `billing.immutable`; an edit form that can
  only fail is worse than the detail page, which shows the immutability notice and the credit-note path (B's open
  question).
- **D20, proxy matcher unchanged; one public-token list.** `lib/route-access.ts` `PUBLIC_TOKEN_PAGE_PREFIXES`
  (`/sign`, `/amendment`, `/completion`) + `isPublicTokenPagePath()` replace the proxy's private `bypassRoutePrefixes`.
  **Why:** the matcher already covers these pages; one exported, unit-tested list stops a new public page from being
  redirected to the login (A's question).
- **D21, create-project panel note contrast.** The "users unavailable" note shown while the user list loads used
  `text-muted-foreground` on `bg-muted/60` (below AA) → `bg-muted` + `text-foreground`. **Why:** it was the root cause
  of the pre-existing intermittent axe failure in the m04-tenders a11y spec (20/20 after the fix).
- **D22, the advance guard also caps outstanding advances at the work still billable by quantity.**
  `(ADV − REC) + new ≤ min(CT − WB, uninvoicedWorkOf)` with `uninvoicedWorkOf = Σ max(0, lineValue(contract) −
  lineValue(invoiced))` over active items. **Why:** a credit note by amount lowers WB but not `invoicedQuantity`
  (D10), so `CT − WB` alone allowed an advance that later invoices could never recover (Wave 3 agent A, finding 1).
  Coverage stayed 100 % (project-finance 217/217, amendment-state 16/16, completion-state 17/17).
- **D23, a removal amendment after an advance is not blocked.** If the invoiced amount then exceeds the reduced
  contract, R = CT − I goes negative and the Billing tab shows it (over-invoiced). **Why:** the customer-signed
  amendment is the contractual truth; refusing it would hide the real contract. The remedy is a credit note on the
  advance (known issue: a UI hint is missing).
- **D24, fractional credited quantities may leave ±1 cent of R after the final invoice.** A credit note by quantity
  credits `value(top) − value(top − q)` while re-billing uses the cumulative window; with fractional quantities the
  two roundings can differ by one cent. **Why accepted:** each document stays correct to the cent and immutable;
  forcing equality would mean re-pricing an issued invoice. Known issue.
- **D25, no Documents section on the client page in M07.** "Client record" = the archive Document carries `clientId`
  (D17) and is listed in `/documents` filtered by that client. **Why:** the client page has no document list; adding
  one was outside M07's scope (C's open question). Candidate for later.
- **D26, credit notes are dated the day they are issued** (no date field). **Why:** a correction belongs to the day
  it is made and never back-dates the books. Consequence: a credit note of an older invoice lands in the current
  period of the accountant lists / exports (the accountant list margin).
- **D27, per-budget perf connections.** The progress batch budget (300 entries) runs with 5 connections, the
  200-line invoice PDF with 1 (`connections` in `tests/perf/budgets.json`). **Why:** "end of day" is a few
  technicians saving together, and a CPU-bound PDF render is budgeted per document, not 20 at once.
- **D28, "active item" in the perf seed = an item of a started project** (status in_progress / on_hold /
  completed): 40 entries each = 360k ProgressEntry rows. **Why:** planned projects have no progress; this is the
  realistic reading of "40 progress entries per active item".

- **D29, CI lint gets a 4 GB Node heap** (`.github/workflows/ci.yml`, `NODE_OPTIONS=--max-old-space-size=4096` on
  `npm run lint`). **Why:** ESLint ran out of memory on the GitHub runner ("JavaScript heap out of memory") since
  85191a3 (part 1, unnoticed because CI waits were skipped); the default runner heap is ~2 GB, local ~4.3 GB. Same
  limit as the test-server build (M06). CI run 47252183109: lint / typecheck / build pass again.
- **D30, index `{companyId, invoiceNumberYear: -1, invoiceNumberSequence: -1, createdAt: -1}` on Invoice** (default
  Mongo name, so the existing `index-usage` test's `companyId_1…` check still matches). **Why:** the official perf run
  showed `GET /api/invoices` completing 0 requests on its first concurrent burst: the list's default sort (number desc)
  had no index, so every request sorted ALL of a company's invoices in memory with full documents, and M07 project
  invoices carry large `progressLines` + `billingSnapshot`. A real scalability bug (a company with years of progress
  invoices). After the index: invoices list p95 20.9 ms, 44/44 budgets PASS. New test
  `tests/integration/perf/m07-d30-invoice-list-index.test.ts` (index used, no SORT stage).
- **User approval (2026-12-04): cleanup-only edits of 8 part-1 M07 specs** (`tests/api/m07/{b34-fixtures,
  b4-amendments,b5-billing,b5-schedule-cron,b6-completion-api,b6-public-completion}`, `tests/security/m07-b{5,6}-security`;
  +47/−9 lines, no assertion changed). **Why:** CI runs api + security + e2e + a11y against ONE server; quotes and
  projects left by M07 specs pushed the seeded `PRJ-2026-001` / `DEV-2026-001` off page 1 and broke M03/M04
  regression specs on CI (CI run 47252183109). M07 specs now delete their own quote after create-project and their own
  project at the end (`tests/api/m07/m07-cleanup.ts`; DELETE works for draft / cancelled projects even with issued
  invoices). The CI-identical single-server command is part of the gate (§4).

**Session 2 agent decisions accepted:**
- **A (F1 + F2):** opt-in `?include=settings` (progress summary) and `?include=contractPreview` (amendment GET /
  PATCH) instead of changing default shapes, because the API response schemas are strict; the uploader returns the
  created media ids (additive).
- **B (F3):** new read-only `GET|POST /api/invoices/[id]/credit-note/preview` (invoices:manage, D16 rules); the wizard
  Dialog is full-screen on phones; `billing-issue-confirm` = "Issue only", `billing-issue-send` = "Issue and send";
  reordering schedule steps swaps their dates; no edit / delete actions on project invoices, credit notes and credited
  invoices.
- **C (F4):** plain React state + the API's Zod schemas (no form library); one Save; a typed name is drawn onto the
  canvas (it becomes the signature image); no geolocation on site; focus returns to the opener after the dialogs.
- **Wave 3:** B made the progress history of a section / note answer 404 like POST; C added the typed-name
  alternative to the public amendment pad and raised the green count badge to emerald-700 (contrast); C's specs use
  their own records dated last year and delete their own quote (pollution fix).
- **Wave 4 (T7):** the batch work-item lookup may be served by `companyId_projectId_order` instead of a dedicated
  index — accepted because the scan is bounded by the project's items (`tests/integration/perf/m07-t7-indexes.test.ts`).

## 6. Plan files updated
- `docs/milestones/README.md` §5: M07 ✅ `m07-done`.
- `docs/milestones/00-GROUND-RULES.md` §5: "Built in M07", reusable M07 building blocks, traps learned in M07.
- `M08-global-construction-dashboard.md` §2.5, `M09-modules-plans-industry-templates.md` §2.3,
  `M10-release-hardening-and-demo.md` §2.2: "Built in M07".
- `docs/deployment/DEPLOYMENT.md` §5.2: the `x-forwarded-for` note for the public completion per-IP limit.
- Session 1 (part 1): PROGRESS.md, DEPLOYMENT.md §3–§5, `docs/milestones/notes/m07-accounting-notes.md`.

## 7. Known issues & tech debt
- **KI-003** unchanged (expense VAT-inclusive 1-cent drift, awaiting the client).
- **KI-004** (quote send occasionally > 10 s on a loaded runner): fixed for production by D15 (`PDF_RENDER_MODE=queue`,
  document-delivery worker); test servers and CI still render inline, so a loaded runner can still be slow; the stage
  timings (`[slow] POST /api/quotes/[id]/send …`) separate auth / load / pdf / email. Status unchanged since part 1.
- **D23:** removal after an advance shows R < 0; the Billing tab has no hint pointing to "credit note on the advance".
- **D24:** ±1 cent of R after a final invoice when credited quantities are fractional.
- **D26:** credit notes dated today → in the current period of the accountant lists / exports (margin).
- Amendment and completion PDFs still render inside their request (maxDuration 60), not on the queue.
- A final document-delivery failure is logged and kept in the failed-jobs list but not shown in the bell (needs an
  Activity enum value + labels).
- No `SecurityEvent` model: `recordSecurityEvent` writes a log line + AuditLog (B6).
- `/projects/[id]` first-load JS is still large (M03–M05 tabs not lazy; the M06 / M07 tabs are lazy).
- Client page Documents section: candidate for a later milestone (D25).
- Batch work-item lookup may use `companyId_projectId_order` (bounded, accepted; revisit if batches grow past 300).
- Follow-up: agent A's property test still excludes "advance after a credit note by amount" (comment near line 232
  of `tests/unit/construction/m07-t1-property-credits-amendments.test.ts`); it can be lifted now that D22 exists.
- The public completion per-IP limit trusts the first `x-forwarded-for` value: spoofable without a proxy that sets
  it (Vercel does; nginx needs `proxy_set_header X-Forwarded-For $remote_addr`). Deployment note added.

## 8. Manual QA result
Not run: `handoffs/TESTING-GUIDE-M07.md` (staging, iPhone + Android, three mailboxes; M00–M06 QA also pending).

## 9. What the next session must know
- **M08 reads M07 money through the engine, never its own formulas:** `computeProjectFinancials()`
  (`lib/construction/project-finance.ts`, pure, integer cents) fed by `loadProjectFinanceInputs()` and
  `getProjectFinancials()` (`db/repository/project-billing.ts`); `getBillingSummary()` is the per-project view.
  CT, A, W, ADV, WB, REC, I, PAID, INV_TTC, OUT, R, WNI are defined in M07 §5.
- **`invoiceKind`** ∈ standard (missing = standard) | advance | progress | final | credit_note. Credit notes are
  positive documents with a negative meaning: every aggregate uses `lib/invoices/kind.ts` (`invoiceSign`,
  `signedByInvoiceKind`, `NOT_CREDIT_NOTE_FILTER`, `STANDARD_KIND_FILTER`, `isCreditNote`). Project invoices, credit
  notes and credited invoices are immutable (409).
- **Seed:** `SeedCompany.m07` (part 1 §3): journey project = projects.inProgress, multi-VAT data + draft completion
  report on projects.completed, Beta amendment token. Never issue invoices or sign on seeded projects.
- **Perf:** `seedPerfM07` adds 360k progress entries and 1,500 project invoices to the Perf company; baseline in
  `tests/perf/baseline-m07.json`. One perf run per seed (the dispatcher one-shot consumes seeded reminders);
  `PERF_SEED=1` server alone.
- **E2E pollution lesson:** a spec that creates quotes / invoices in the current year pushes seeded rows off page 1
  of the lists other specs read (number desc, 10 per page). Create your own records, date them last year
  (`PAST_INVOICE_DAY` in `tests/e2e/m07/helpers.ts`) and delete your own quote after create-project.
- **Stop test servers by PID only.** Killing them by a command-line pattern also kills the parallel agents' servers
  (session 2 incident).
- **Public token pages:** a new one goes in `PUBLIC_TOKEN_PAGE_PREFIXES`; the company comes only from the token record.
- **Opt-in include params:** API response schemas are strict; a field one screen needs goes behind `?include=…`.
- **CI:** waits skipped in M07/M08 by the user's decision; full local re-runs on fresh servers are the proof. CI
  checks return in M09/M10.

## 10. Next
M08 (global construction dashboard, `M08-global-construction-dashboard.md`), branched from `main` after the Phase E
merge of PR #9.
