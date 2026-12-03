# M07 — shared rules for every agent (lead: the main session)

Repository: /Users/basirkhan/Documents/crm-roberto (ROBY HUB, Next 16 / React 19 / Mongoose 9 / Zod 4 / Vitest 4 / Playwright).
Milestone spec: docs/milestones/M07-progress-amendments-invoicing-completion.md (READ §2, §4, §5, §10 and YOUR step blocks
in §6–§8 completely). Ground rules: docs/milestones/00-GROUND-RULES.md (§2 route template, §3 tenant isolation, §4, §5
"Built in M03…M06" + traps, §6 money, §7 frontend, §8 i18n, §10 audit). Testing: docs/milestones/01-TESTING-STRATEGY.md
(§4.3 API, §4.4 security, §4.5 E2E, §4.6 a11y). Handoffs: docs/milestones/handoffs/HANDOFF-M06.md + HANDOFF-M06-part1.md
(the most recent patterns: routes, repositories, tests).

## 0. Worktree setup (FIRST commands, in this order)
1. `git merge --ff-only milestone/m07-progress-billing-completion` (the Agent tool creates your worktree from main;
   this brings you to the lead's tip). If it is not a fast-forward, STOP and report.
2. `cp -cR /Users/basirkhan/Documents/crm-roberto/node_modules .` (APFS clone; never symlink, never `npm install`).
3. `cp /Users/basirkhan/Documents/crm-roberto/.env.test.local .` and `cp /Users/basirkhan/Documents/crm-roberto/.env.local .`
   (needed by the test server; NEVER commit them, they are git-ignored).
4. Commit on your own branch (the worktree's branch). Small commits per step: `M07/B3: …`. NO Co-Authored-By, NO
   "Claude", NO "Generated with" lines in commit messages. Author is the repo's configured user.

## 1. Hard rules (no exceptions)
- Never read companyId from request input; never findById / findByIdAndUpdate / findByIdAndDelete on tenant data;
  every company route starts with authorizeCompanyRoute({ moduleKey, action, feature: "construction" })
  (lib/company-route-access.ts); project routes ALSO call assertProjectAccess (lib/projects/access.ts, M06-D6).
- Never change existing API response shapes, model field names or enum values (add only).
- Never modify issued invoices, signed quotes or signed completion reports / amendments.
- NEVER edit, delete, skip, weaken or `.fixme` an EXISTING test (any file that exists on the lead's branch tip), except
  APPENDING registration rows inside your own commented block in the shared registration files listed in §4. If an
  existing test fails because of your change, fix YOUR code. If you believe an existing test is wrong, STOP and report.
- Never touch production data, never deploy, never run a migration or seed against a non-local DB.
- Never commit secrets or .env files.
- Every user-facing string EN + FR (lib/i18n/m07-messages.ts, inside YOUR namespace block only); server messages are
  `createI18nKey("<ns>.<key>")`.
- Money is hidden server-side without projectFinancials:view (stripFinancials / canViewProjectFinancials /
  lib/projects/financial-mask.ts stripMoney). Hidden fields are not writable (dropped silently, M03-D66).
- Never claim a test passed without running it; paste the RAW summary lines in your report.
- If you are about to guess a file, function, field, env var or route: search the code first.

## 2. Project rules
- Queries: legacy models (Invoice, Quote, Payment, Client, …) use scopedFilter(auth.tenant, ownerField, extra) (build
  `extra` first). M03+ models (Project, WorkItem, Document, every M05/M06 model, every M07 model) filter `{ companyId }`
  directly, inside the repository. Public-token/cron flows use loadTenantScope(companyId) with the company resolved ONLY
  from the token / record.
- Public-token flows: reuse lib/chat/token.ts (generateExternalToken 32 bytes base64url, hashExternalToken SHA-256 hex,
  isExternalTokenShape); store only the hash (unique partial index already on the models); expiring; invalidated on
  cancel; one-time where the decision is final; rate limited (lib/rate-limit.ts; pattern lib/share/public.ts and
  lib/chat/http.ts externalGuard); 404 when unknown, when the company is suspended or the construction feature is off
  (M03-D37/D38); response codes mirror app/api/sign/[token] (404 unknown, 410 expired/cancelled, 409 already decided,
  400 invalid signature). Signature images: validate with lib/signing/signature-image.ts (lead, see §6).
- Route files export ONLY HTTP handlers (+ maxDuration / dynamic / runtime); page files only the page. Helpers go in
  lib/, hooks/ or components/ — otherwise `next build` fails.
- Nothing may read a secret at import time (next build imports every route). Use `||` (not `??`) for env fallbacks.
- Notifications: lib/notifications/notify.ts notifyUsers({…, push: true}); the M07 types and entity types
  ("progress" | "amendment" | "invoiceSchedule" | "completionReport", metadata.projectId REQUIRED) are already
  registered by the lead (B1), and the bell paths too.
- Crons: route class `cron`, CRON_SECRET, add to cron/reminders-scheduler.js with a CRON_SCHEDULER_JOBS name; never a
  sub-daily cron in vercel.json (a unit test guards it); document in docs/deployment/DEPLOYMENT.md §3.
- Files: keys from lib/construction/keys.ts (amendments / completion areas) or the existing helpers; downloads via 302
  to a presigned URL ≤ 300 s; responses never contain storage keys.
- Days "YYYY-MM-DD" at 00:00 UTC of the Luxembourg date (lib/calendar/view.ts businessToday/addDays).
- MONEY (most important):
  - All M07 money is INTEGER CENTS (M07-D1), like quotes, invoices, payments and work items.
  - EVERY billing / progress / amendment amount comes from lib/construction/project-finance.ts (the single source of
    truth, 100 % branch coverage). Never re-implement rounding or the §5 maths; never trust client numbers; `issue`
    recomputes everything. Map FinanceError with lib/construction/finance-http.ts (status + i18n key).
  - Invoice numbers: the existing per-company Counter (lib/invoice-number.ts createInvoiceWithUniqueNumber); credit
    notes and amendments: lib/construction/numbering.ts allocateConstructionNumber (pass `session` inside a
    transaction). Never max+1.
  - Credit notes: invoiceKind "credit_note", POSITIVE amounts, status "paid", no paymentToken, no
    invoiceNumberYear/Sequence (M07-D6, enforced by the Invoice validate hook).
- Aggregations: first $match has companyId; money summed in Mongo uses roundedCentsExpression() (lib/money.ts).
- Seed: OWNED BY THE LEAD. Read SeedCompany.m07 in scripts/seed-test.ts and tests/.seed-ids.json. NEVER issue invoices
  or sign anything on the seeded projects (projects.inProgress / projects.completed): create your own records (create
  projects as draft so they can be deleted; integration tests use tests/setup/factories.ts makeWorkItem,
  makeProjectInvoice, makeAmendment, makeInvoiceSchedule, makeProgressEntry, makeCompletionReport). Never break
  M03–M06 seeded records (DEV-2026-005: never create-project on it; planning.technicianToday; checklists.today;
  absences.pending; the technician's cost rate 45; the ACTIVE external participant; the seeded POs; Alpha's quotas).
  Beta's m07.sentAmendmentToken is shared: never accept/refuse it (Beta has construction OFF → expect 404).
- API specs: tests/api/helpers.ts; expectStatus(response, status, message?) where message is the EXPECTED i18n message
  (createI18nKey). Restore anything you change. Integration tests call real route handlers via
  vi.mock("@/utils/middlewares/useMe") (see tests/integration/**/t2-*.test.ts and HANDOFF-M06-part1).
- expectIndexUsed on every hot query (no SORT/COLLSCAN; list indexes end with _id: -1; pin with hint() when two
  indexes can serve it). Fake timers: vi.useFakeTimers({ toFake: ["Date"] }). Mongoose 9 pipeline updates need
  { updatePipeline: true }. Never $set "a.b" into a field whose default is null. Concurrency tests use barriers, not
  timing. Tests touching process.env restore only their own keys.
- Lint rules that bite: react-hooks/set-state-in-effect, react-hooks/refs, react-hooks/preserve-manual-memoization,
  react-hooks/static-components.

## 3. Test servers and runs
- Your port: given in your brief (TEST_PORT=3101 / 3102 / 3103). At most 2 Playwright test servers on this machine at
  once: before starting one, `lsof -iTCP -sTCP:LISTEN -P | grep -E ':31(01|02|03)'`; if two are listening, wait.
- `uptime` before heavy runs. The machine is shared (load 15–50 happens). A failure under load: re-run that spec alone
  with `--workers=1` before concluding anything; report it as a flake candidate, never "fix" it by weakening a test.
- Order: `npx tsc --noEmit` → `npx vitest run <your files>` → `npm run test:unit` → `npm run test:int` →
  Playwright (`TEST_PORT=<p> npm run test:api -- <your specs>`, then full `TEST_PORT=<p> npm run test:api` and
  `TEST_PORT=<p> npm run test:security`). Playwright builds and seeds its own server (in-memory Mongo, own
  tests/.seed-ids.json and tests/.auth/* in YOUR worktree). Restart the server after seed/env changes (the security
  suite's "invoice from Alpha's quote" control is one-shot per seed).
- Never edit sources while `next build` runs. Delete playwright-report/, test-results/, coverage/ after a failed or
  coverage run before `npm run lint`. Never run a worker without `VALKEY_URL=` (empty).
- STOP every server you started before reporting (`lsof -iTCP -sTCP:LISTEN -P | grep 31`).

## 4. Shared files (append-only, inside YOUR block)
Each agent appends rows ONLY inside a block delimited by `// M07/B<n> (agent X)` … `// end M07/B<n>` in:
tests/security/route-classification.ts (every new route), tests/security/id-params.ts (every new [param]),
tests/security/tenant-isolation.spec.ts ID_BODIES (body-validated mutating id routes), tests/api/m02-feature-flags.spec.ts
CONSTRUCTION_CALLS (every new construction route, Beta ids), lib/i18n/m07-messages.ts (your namespace blocks, EN + FR),
lib/email.ts (append your new function(s) at the END of the file inside your block; do not edit other functions unless
your step says so — B5 extends sendInvoice), app/api/cron/reminders/route.ts / lib/cron/* (only where your step says).
findbyid-allowlist.json only shrinks. The lead resolves merge conflicts.
Do NOT edit: scripts/seed-test.ts, tests/integration/seed.test.ts, tests/setup/factories.ts (ask the lead for a new
factory in your report), docs/milestones/PROGRESS.md, handoff files, lib/construction/project-finance.ts (report a
needed change instead; the lead owns it), db/models/* (B1 models are done; if you need an additive field, add it
in your own commit with a comment `// M07/B<n>` and list it in your report).

## 5. Report format (your final message; it is NOT proof — the lead re-runs everything)
1. Branch name + commit list (hash + subject).
2. Files grouped: tests / app code (file:line + why) / other. App-code fixes for bugs your tests exposed: list each.
3. Coverage per M07 §8 row you touched (T1…T4): which test file covers which requirement.
4. RAW summary lines of every FINAL run (tsc, lint, unit, int, api, security; counts passed/failed/skipped).
5. Flakes seen (spec, symptom, re-run result).
6. Decisions taken (as "Decision: … Why: …") + open questions for the lead.
7. Servers stopped (paste the empty lsof check).

## 6. Lead decisions so far (bind every agent)
- M07-D1: money integer cents; lineValue = round(qty × unit price cents) once per line.
- M07-D2: WorkItem.status keeps the M04 enum not_started|in_progress|done|removed; "active" = status ≠ "removed".
- M07-D3: amendment-born work items use the existing WorkItem.sourceAmendmentId (no new amendmentId field).
- M07-D4: WorkItem.originalContractQuantity is null on pre-M07 items until the migration fills it; readers use
  originalQuantityOf() from project-finance.ts. New items: set originalContractQuantity (quote: = contract; amendment: 0)
  and source ("quote" | "amendment").
- M07-D5: amendment / credit-note numbering: CompanySettings.numbering.{amendment,creditNote} (defaults AVN-{YYYY}-{SEQ:3},
  AV-{YYYY}-{SEQ:3}), Counter "amendment:<Luxembourg year>" / "creditNote:<year>" via allocateConstructionNumber.
- M07-D6: credit notes carry no invoiceNumberYear/Sequence (own series).
- M07-D7: storage keys companies/<cid>/{amendments|completion}/<projectId>/<recordId>/<file> (lib/construction/keys.ts).
- M07-D8: billable quantity = min(completed, contract); overrun needs an amendment before it is billed.
- M07-D9: amendment remove/modify lines use the work item's own price + VAT; total = lineValue(new) − lineValue(old)
  (applyAmendment does it; the route never trusts a client price for those lines).
- M07-D10: a credit note by quantities (progress/final invoices) reduces WorkItem.invoicedQuantity; by amount it does not.
- M07-D11: advance recovery floor — an invoice recovers at least what the remaining work could not absorb; the advance
  guard is (ADV − REC) + new ≤ CT − WB.
- M07-D12: the M07 seed lives on existing projects (SeedCompany.m07); create your own projects/records in tests.
- Signature images: lib/signing/signature-image.ts `parseSignatureDataUrl(dataUrl)` → { ok: true, png: Buffer } |
  { ok: false, error: "invalid_signature" } (PNG data URL, ≤ 300 KB decoded, real PNG, not blank).
- FinanceError → HTTP: lib/construction/finance-http.ts financeErrorHttp(code, context).
- Billing settings: lib/construction/settings.ts getBillingSettings(companyId).
- M07-D13: tests/setup/factories.ts makeUser default email is unique per process (fixes an intermittent E11000).
- M07-D14: no new vercel.json cron. The daily passes (amendment expiry — agent A; invoice-schedule proposals — agent B)
  are CALLED from app/api/cron/reminders/route.ts (daily on Vercel) AND have their own cron-class route
  (/api/cron/invoice-schedule for B; A may reuse /api/cron/reminders only) + a CRON_SCHEDULER_JOBS job in
  cron/reminders-scheduler.js (B: job name "invoice-schedule"). Each pass is idempotent (Redis optional lock +
  atomic conditional updates). Document in DEPLOYMENT.md §3 (B writes the table rows for both passes).
- Branch tip for `git merge --ff-only`: milestone/m07-progress-billing-completion (commit c4f7dd1 or later).
- PDFs of amendments (A) and completion reports (C) render in their request (maxDuration 60) in Wave 1; B owns the
  KI-004 mechanism for quote/invoice PDFs; the lead decides in B7 whether the others move to it.
- Signed / archived PDFs are written once, sha256 stored, never regenerated; archived Documents get immutable: true.
- USER DECISION (2026-12-05): no waiting on GitHub CI in M07. Local runs are the proof; be thorough.
