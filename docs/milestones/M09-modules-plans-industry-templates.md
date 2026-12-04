# M09: Modules, Plans, Licences & Industry Templates

| | |
|---|---|
| Client day | Days 5–6 ("Modules and subscriptions, industry templates") |
| Addendum | §13 multi-industry configuration, §14 modular commercial architecture; proposal Days 5–7 |
| Depends on | M08 (all modules exist so they can be catalogued); M02 (custom fields, workflows, numbering) for templates |
| Effort | ~7–8 h |
| Branch | `milestone/m09-modules-plans-templates` |
| Prepares | M11 Stripe subscriptions (no Stripe code here) |

## 1. Goal (what the client gets)

- **Every module** can be switched on or off per company (today only six can).
- **Plans** (e.g. Starter, Pro, Business) set the included modules, max users and storage. Monthly and yearly prices and trial days are stored now and used for billing in M11.
- **Super Admin** can assign plans, add users or modules (add-ons), set trial periods and renewal dates, suspend a company when its licence ends, and see one overview of all companies and licences.
- Three clearly different states:
  - **Hidden:** the company chose to hide it from its own menus. Data and API are untouched.
  - **Disabled:** no entitlement. API 403, data preserved, read-only export still possible.
  - **Cancelled:** licence ended. Grace period, then disabled. Data preserved.
- Module **visibility** for the catalogue: `public`, `private` (Super Admin only), or `company_specific` (only the listed companies).
- **Industry templates** managed in Super Admin, each bundling custom fields, terminology (e.g. "Job site" instead of "Project"), workflows, product units, dashboard widgets and suggested modules. New companies pick their industry at workspace setup; existing companies can apply a template later with preview and a non-destructive merge. Six ready-made templates: construction, retail, graphic design, IT, cleaning, professional services. New industries are added from Super Admin, without a developer.
- Construction & Field Service is an **independently activated paid module** (§14).

## 2. Current reality (verified in code)

- `db/models/Company.ts`: `featureFlags` sub-document with 6 booleans (`expenses, tickets, financialDashboard, accountantPortal, exports, advancedRoles`), `status: active|suspended`, `suspendedAt`, `deletedAt`, `ownerUserId`, `slug`.
- `lib/company-features.ts`: `COMPANY_FEATURE_KEYS`, `DEFAULT_COMPANY_FEATURE_FLAGS`, `normalizeCompanyFeatureFlags`, `getCompanyFeatureFlags(companyId)`, `requireCompanyFeature(companyId, feature)`. Earlier milestones added more keys (`customFields, workflows, businessCenter, construction, voiceMessages, videoMessages, aiTranscription, aiTenderImport`). Check the file for what is really there.
- `utils/middlewares/checkMe.ts` (line ~132) loads `getCompanyFeatureFlags` and returns `user.featureFlags`. `lib/route-access.ts` `canAccessCrmPath(...)` and `components/app-sidebar.tsx` gate menus with `featureFlags`. **These consumers must keep working unchanged.** The new resolver returns a featureFlags-compatible map.
- Super Admin: pages `app/admin/page.tsx`, `app/admin/companies/page.tsx`, `app/admin/companies/[id]/page.tsx` (feature toggles with `Switch`, local `t` translation objects inside the page), `app/admin/logs`. APIs `app/api/admin/{companies,companies/[id],stats,users,audit-logs,connection-logs,…}` with shared auth in `app/api/admin/_shared.ts`. Repository `db/repository/super-admin.ts`: `getPlatformStats`, `listCompanies`, `getCompanyDetail`, `createCompany`, `updateCompanyStatus`, `updateCompanyFeatureFlags` (writes `recordAuditLog`).
- Workspace setup: `app/(auth)/workspace-setup/page.tsx` → `POST /api/workspace-setup` (`app/api/(auth)/workspace-setup/route.ts`), validated by `createWorkspaceSchema` (`validators/auth.schema.ts`: companyName, name, email, password, confirmPassword, bootstrapCode), and creates via `createCompanyOwnerAccount` (`db/repository/company.ts`). It is protected by `COMPANY_BOOTSTRAP_CODE` in production. **Public sign-up stays closed until M11.** `/api/signup` returns 403 "invitation only".
- Role matrix: `db/repository/role-matrix.ts` (`ROLE_MATRIX_MODULES`), `lib/permissions.ts`, settings UI `app/settings/roles/page.tsx`.
- Settings area: `app/settings/{layout.tsx,page.tsx,users,roles,expenses,reminders,stripe}` (+ M02 pages `custom-fields`, `numbering`, `workflows`, `company-defaults`).
- M02 created `CustomFieldDefinition`, `WorkflowDefinition`, `CompanySettings`. Templates **write into those**, never into a parallel system.

### 2.1 Built in M03 that this milestone uses (verified at tag `m03-done`; see `handoffs/HANDOFF-M03.md`)

- **Business Center modules and feature:** module keys `projects`, `tasks`, `calendar`, `documents`, `projectFinancials` and the company feature `businessCenter` (default on) exist (`lib/permissions.ts`, `lib/company-features.ts`).
- **Sidebar labels:** the Business Center sidebar entries come from `lib/business-center/nav.ts` (`BUSINESS_CENTER_NAV`) and `GET /api/sidebar` (company-self).
  - Their labels are `projects.entityNamePlural`, `tasks.entityNamePlural`, `calendar.title` and `documents.entityNamePlural`.
  - The terminology hook must wrap these keys (Projects → "Chantiers", …).
- **Page access:** `lib/route-access.ts` `businessCenterModuleForPath()` / `canAccessCrmPath` and the `proxy.ts` prefixes (M03-D54) gate the pages. A module switched off must keep answering 403 on the API and hide the entry.

### 2.2 Built in M06 that this milestone uses (verified at tag `m06-done`; see `handoffs/HANDOFF-M06.md` + part 1)

- **Paid chat options + quotas:** feature keys `voiceMessages`, `videoMessages`, `aiTranscription` (default false) in `COMPANY_FEATURE_KEYS`; `Company.quotas {storageGb (10), voiceMinutesPerMonth, videoGbPerMonth, transcriptionMinutesPerMonth (0)}`; usage per Luxembourg month in `CompanyUsage {companyId, period}` (storage carried forward). `lib/usage/quotas.ts` `getCompanyQuotas()` is the single place to replace with the M09 entitlements (Plan + overrides); `consumeQuota()` is atomic and answers 402 `{message usage.quotaExceeded, metric, quota, used}`.
- **Super Admin UI/API:** `GET/PATCH /api/admin/companies/[id]/quotas` (strict body, audited) and the "Options & quotas" card (`components/usage/company-quotas-card.tsx`) on `/admin/companies/[id]`; companies see `GET /api/settings/usage` (card on `/settings`). M09's module catalogue must keep these key strings.
- **Module keys:** `materials, purchaseOrders, projectMedia, projectChat` (role matrix, `construction` feature).

### 2.3 Built in M07 that this milestone uses (verified at tag `m07-done`; see `handoffs/HANDOFF-M07.md` + part 1)

- **Module keys:** `progress`, `amendments`, `completion` (role matrix, `construction` feature); the project Billing
  tab and every money field follow `projectFinancials`. Credit notes stay under `invoices` (invoices:manage; the
  construction feature is required only for project invoices, M07-D16). The M09 module catalogue must keep these key
  strings and gate the four project tabs (Progress, Amendments, Billing, Completion) the same way.
- **Terminology:** amendments are generic (`Amendment.parentType`, default `project`); every word comes from the
  `progress`, `amendments`, `billing`, `creditNotes`, `completion` namespaces of `lib/i18n/m07-messages.ts` (EN + FR:
  Avancement, Avenant, Situation de travaux, Facture d'acompte, Facture de solde, Avoir, Procès-verbal de réception,
  Réserves). Server-rendered amendment / completion / project-invoice PDFs and their emails translate on the server
  (`lib/pdf/{AmendmentPdfTemplate,CompletionReportPdfTemplate}.tsx`, `lib/pdf/project-billing-pdf.ts`, `lib/email.ts`):
  M09/B7 terminology must reach them too.
- **Company settings not yet in a UI:** `CompanySettings.billing` (`advanceRecoveryMode`, `allowProgressOverrun`,
  `amendmentValidityDays`, …) and `CompanySettings.numbering.{amendment,creditNote}` (AVN / AV patterns, M07-D5) are
  stored but have no settings page; an industry template may set them.

### 2.4 Built in M08 that this milestone uses (verified at tag `m08-done`; see `handoffs/HANDOFF-M08.md`)

- **Module key:** `constructionDashboard` (role matrix, view only; defaults M08-D1: administrator, manager,
  standard_user, technician, read_only; none for secretary / external_accountant), gated by the `construction`
  feature in `lib/route-access.ts` (`/construction`) and by `authorizeCompanyRoute({ moduleKey: "constructionDashboard",
  action: "view", feature: "construction" })` on `GET /api/construction/dashboard`. The M09 module catalogue must list
  it under the construction module, keep the key string, and hide the sidebar entry (`nav-construction`, right after
  Dashboard) when the module is off. The money half follows `projectFinancials`.
- **Terminology:** every dashboard word comes from the `construction` namespace of `lib/i18n/m08-messages.ts` (EN +
  FR: "Tableau de bord chantiers", "Chantiers", Conducteur de travaux, HT / TTC on every money label). The sidebar
  label is `construction.nav`. M09/B7 terminology must reach these keys too.
- **Settings without a UI:** the dashboard horizons are query params with defaults in `DASHBOARD_DEFAULTS`
  (`lib/construction/dashboard-types.ts`: upcomingDays 30, behindThresholdPts 10); an industry template has nothing
  to store for M08.
- **Test data:** the golden company **Delta Chantiers** (`scripts/seed-m08-golden.ts`, construction on, logins
  `<key>@delta.test`) is seeded on every test server; a plan / module change in M09 must keep construction ON for
  Delta, or the M08 golden specs fail.

## 3. Read before coding

`00-GROUND-RULES.md` §4 (both gates, feature keys), §5, §8 (terminology / `useTerm`), §9 (migrations), §10; `01-TESTING-STRATEGY.md`; `db/models/Company.ts`; `lib/company-features.ts`; `lib/company-route-access.ts` (M01 version); `lib/route-access.ts`; `components/app-sidebar.tsx`; `utils/middlewares/checkMe.ts`; `app/api/admin/_shared.ts`; `db/repository/super-admin.ts`; `app/admin/companies/[id]/page.tsx`; `app/admin/companies/page.tsx`; `components/admin-sidebar.tsx`; `app/(auth)/workspace-setup/page.tsx`; `app/api/(auth)/workspace-setup/route.ts`; `validators/auth.schema.ts`; `db/repository/company.ts`; `db/models/{CustomFieldDefinition,WorkflowDefinition,CompanySettings,User}.ts` and their repositories (M02); `db/repository/role-matrix.ts`; `lib/permissions.ts`; `lib/i18n/messages.ts`; `lib/storage/*` (storage usage for quotas); `db/models/CompanyUsage.ts` (M06).

## 4. Data model

### 4.1 `ModuleDefinition` (platform-level, **no companyId**; admin-only collection)

```ts
{
  key: String, unique, required,             // == a feature key from 00-GROUND-RULES §4.2 (e.g. "construction")
  name: { en: String, fr: String },
  description: { en: String, fr: String },
  category: enum["core","addon","premium"],  // core = always on in every plan (clients, quotes, invoices…)
  moduleKeys: [String],                       // role-matrix moduleKeys covered (from §4.2 table)
  dependsOn: [String],                        // other module keys required (e.g. "construction" dependsOn ["businessCenter"])
  visibility: enum["public","private","company_specific"], default "public",
  allowedCompanyIds: [ObjectId],              // used when company_specific
  isActive: Boolean, default true,            // retired modules stay for history
  sortOrder: Number,
  // pricing (display + M11 billing). Integer cents.
  prices: { monthlyCents: Number|null, yearlyCents: Number|null, currency: { type: String, default: "EUR" } },
  trialDays: Number, default 0,
  quota: { storageGb: Number|null, voiceMinutes: Number|null, videoMinutes: Number|null, aiTranscriptionMinutes: Number|null },
  // M11 placeholders (do not use yet)
  stripeProductId: { type: String, default: null },
  stripePriceIds: { monthly: { type: String, default: null }, yearly: { type: String, default: null } },
  priceHistory: [{ monthlyCents, yearlyCents, changedAt: Date, changedBy: ObjectId }],
  metadata: { type: Map, of: String }
}
```

### 4.2 `Plan` (platform-level)

```ts
{
  key: String, unique, required,              // "starter" | "pro" | "business" | custom
  name: { en, fr }, description: { en, fr },
  includedModuleKeys: [String],               // ModuleDefinition keys (core ones are implied)
  limits: { maxUsers: Number|null /* null = unlimited */, storageGb: Number|null },
  prices: { monthlyCents: Number|null, yearlyCents: Number|null, currency: "EUR" },
  trialDays: Number, default 14,
  visibility: enum["public","private","company_specific"], allowedCompanyIds: [ObjectId],
  isActive: Boolean, sortOrder: Number, highlight: Boolean,
  stripeProductId: null, stripePriceIds: { monthly: null, yearly: null },   // M11
  priceHistory: [...], metadata: Map
}
```

### 4.3 `CompanySubscription` (tenant: `companyId` required, **unique** per company)

```ts
{
  companyId: ObjectId, required, unique, index,
  planKey: String|null,
  billingCycle: enum["monthly","yearly","custom"], default "custom",
  status: enum["trialing","active","past_due","grace","cancelled","suspended"], default "active",
  source: enum["manual","stripe"], default "manual",          // M11 sets "stripe"
  addons: [{ moduleKey: String, quantity: { type: Number, default: 1 }, addedAt: Date, addedBy: ObjectId, source: "manual"|"stripe" }],
  extraUsers: Number, default 0,
  extraStorageGb: Number, default 0,
  overrides: [{ moduleKey: String, enabled: Boolean, reason: String, setBy: ObjectId, setAt: Date }],   // Super Admin force on/off
  hiddenModuleKeys: [String],                                  // company admin UI preference ("hidden" state)
  trialEndsAt: Date|null, currentPeriodStart: Date|null, currentPeriodEnd: Date|null, renewalDate: Date|null,
  graceDays: Number, default 14,
  cancelAt: Date|null, cancelledAt: Date|null, cancellationReason: String|null,
  suspendedAt: Date|null,
  // M11 placeholders
  stripeCustomerId: null, stripeSubscriptionId: null, stripeItemIds: { type: Map, of: String },
  // promotion-ready (do not implement logic now)
  appliedPromotions: [{ code: String, kind: "percent"|"amount"|"free_months", value: Number, appliedAt: Date, expiresAt: Date|null, source: "manual"|"stripe" }],
  referral: { referredByCompanyId: ObjectId|null, referralCode: String|null },
  history: [{ at: Date, by: ObjectId|null, action: String, from: Mixed, to: Mixed }]   // append-only
}
indexes: { status:1, currentPeriodEnd:1 }, { planKey:1 }, { trialEndsAt:1 }
```

### 4.4 `IndustryTemplate` (platform-level)

```ts
{
  key: String, unique,                        // "construction", "retail", "graphic_design", "it_services", "cleaning", "professional_services", …
  name: { en, fr }, description: { en, fr }, icon: String /* lucide name */,
  version: Number, default 1, isPublished: Boolean, default false, sortOrder: Number,
  suggestedPlanKey: String|null,
  moduleKeys: [String],                       // suggested modules to enable
  terminology: { type: Map, of: { en: String, fr: String } },   // termKey -> labels, e.g. "project": { en: "Job site", fr: "Chantier" }
  customFields: [ { entity, key, label: { en, fr }, type, options, unit, required, showInList, showInPdf, showInExport, order } ],  // same shape as CustomFieldDefinition (M02) minus companyId
  workflows: [ { entity, name, steps: [...], transitions: [...], automations: [...] } ],      // same shape as WorkflowDefinition (M02)
  productUnits: [ { code: "m2", label: { en: "m²", fr: "m²" } } ],
  dashboardWidgets: [ { key: String, order: Number } ],         // e.g. "construction.kpis", "financial.overview"
  defaults: { paymentTermsDays: Number|null, defaultVatRate: Number|null, legalMentions: { en, fr } | null },
  createdBy: ObjectId, updatedBy: ObjectId
}
```

`Company` gets: `industryKey: String|null`, `appliedTemplates: [{ key, version, appliedAt, appliedBy, summary: Mixed }]`. Terminology overrides per company live in `CompanySettings.terminology` (Map, same shape) so a company can rename further without touching the template.

### 4.5 Entitlement resolution (single source of truth)

```
getCompanyEntitlements(companyId) →
  company deleted → none
  company.status === "suspended" OR subscription.status === "suspended" → { suspended: true, modules: {} }   (authorizer returns 403 "Company suspended")
  base   = core modules (category "core") ∪ plan.includedModuleKeys
  + addons[].moduleKey
  + overrides where enabled = true
  − overrides where enabled = false
  − modules whose ModuleDefinition.isActive = false (except existing data stays readable via export)
  − modules not visible to this company (visibility private / company_specific not in allowedCompanyIds) UNLESS forced by an override
  apply dependsOn: a module whose dependency is not entitled is NOT entitled (reason "dependency")
  status rules:
    trialing: as active until trialEndsAt; after → "past_due" handling below
    past_due / grace: entitled until currentPeriodEnd + graceDays, flag "readOnlyWarning"
    cancelled: entitled until cancelAt/currentPeriodEnd, then only core modules
  limits: maxUsers = plan.limits.maxUsers + extraUsers; storageGb = plan.limits.storageGb + extraStorageGb + Σ addon quotas
Returns { modules: Record<moduleKey, { entitled: boolean, hidden: boolean, reason: "plan"|"addon"|"override"|"core"|"dependency"|"not_visible"|"retired"|"expired", readOnly: boolean }>,
          featureFlags: Record<featureKey, boolean>   // backward-compatible map = entitled && !expired (hidden does NOT turn it off)
          limits: { maxUsers, storageGb }, status, trialEndsAt, renewalDate, planKey }
Cache: Redis key ent:<companyId>:<subscriptionVersion> TTL 300 s + in-process memo per request; invalidate on any CompanySubscription/Plan/ModuleDefinition change (bump version).
```

**Hidden vs disabled vs cancelled (contract):**
| State | Menu | API | Data | Export |
|---|---|---|---|---|
| hidden (company choice) | hidden for everyone in that company | **allowed** | untouched | allowed |
| disabled (not entitled) | hidden | **403 "Feature disabled"** | untouched | read-only export through `/api/exports` and Super Admin export still allowed |
| cancelled, in grace | visible with a banner "Licence ends on …" | allowed | untouched | allowed |
| cancelled, after grace | hidden | 403 | untouched (never deleted) | allowed |

## 5. Backend steps

### B1: Models + seed catalogue

```
Implement M09/B1.
1. Create db/models/ModuleDefinition.ts, Plan.ts, CompanySubscription.ts, IndustryTemplate.ts exactly as M09 §4 (Mongoose schemas with timestamps, indexes, enums). Add industryKey + appliedTemplates to db/models/Company.ts and terminology (Map) to CompanySettings (M02 model). Only ADD fields.
2. Create lib/modules/catalogue.ts with the canonical module list as code constants (key, category, moduleKeys, dependsOn, name EN/FR):
   core: clients, suppliers, catalogue, quotes, invoices, notes, users, settings (category "core", always entitled)
   addon: expenses, tickets, financialDashboard, accountantPortal, exports, advancedRoles, customFields, workflows, businessCenter
   premium: construction (dependsOn businessCenter), voiceMessages (dependsOn construction), videoMessages (dependsOn construction), aiTranscription (dependsOn voiceMessages), aiTenderImport (dependsOn construction)
   Keys MUST equal COMPANY_FEATURE_KEYS / 00-GROUND-RULES §4.2. Add a unit test that fails if any COMPANY_FEATURE_KEYS entry is missing from the catalogue or vice versa.
3. scripts/seed-modules-and-plans.ts (idempotent upsert by key; never overwrites prices or settings a Super Admin already edited, uses $setOnInsert for those): all ModuleDefinitions; plans:
   starter: core + expenses + tickets + exports, maxUsers 3, storage 5 GB
   pro: starter + financialDashboard + accountantPortal + customFields + workflows + businessCenter + advancedRoles, maxUsers 10, storage 25 GB
   business: pro + construction + aiTenderImport, maxUsers 30, storage 100 GB
   Prices are left null (Super Admin sets them; M11 uses them). trialDays 14.
   npm script "seed:catalogue".
Tests: tests/integration/modules/seed-catalogue.test.ts (idempotent; second run changes nothing; an edited price survives a re-run); tests/unit/modules/catalogue.test.ts (key parity, dependsOn targets exist, no cycles).
Run: npm run test:unit && npm run test:int.
```

### B2: Entitlement resolver + backward compatibility

```
Implement M09/B2. Create lib/modules/entitlements.ts with:
- resolveEntitlements(input: { company, subscription, plan, moduleDefinitions, now }) → result of M09 §4.5. PURE function (no DB).
- getCompanyEntitlements(companyId) → loads company + subscription + plan + module definitions (lean, projections) and calls resolveEntitlements; Redis cache (utils/otp/connectRedis.ts) with version key ent:ver:<companyId> + global ent:ver:catalogue; falls back to no cache if Redis is down.
- invalidateEntitlements(companyId?) (no arg = bump catalogue version → affects all companies).
Then, WITHOUT changing external behaviour:
- lib/company-features.ts: getCompanyFeatureFlags and requireCompanyFeature now delegate to getCompanyEntitlements (featureFlags map + status). Company.featureFlags stays in the schema as legacy (read only by the migration in B3).
- lib/company-route-access.ts authorizeCompanyRoute: the feature check uses entitlements (403 "Feature disabled"; 403 "Company suspended"). Add to the returned auth object: entitlements (modules map + limits) so routes can read limits.
- utils/middlewares/checkMe.ts keeps returning user.featureFlags (now from entitlements) and adds user.hiddenModules (string[]) and user.licence { status, trialEndsAt, renewalDate, planKey, readOnlyWarning }.
- lib/route-access.ts / components/app-sidebar.tsx: a module is shown when featureFlags[key] && !hiddenModules.includes(key) && role permission (hidden affects menus only).
- Enforce limits: inviting/activating a user beyond limits.maxUsers → 409 "User limit reached for your plan" (in the existing invitation + accept routes and the admin users route); uploads beyond storage limit (CompanyUsage from M06) → 409 "Storage quota reached".
Tests:
- tests/unit/modules/entitlements.test.ts: table-driven over every rule in §4.5 (core always on; plan; addon; override on/off; dependency removal; visibility private/company_specific; retired module; trialing before/after trialEndsAt; past_due within/after grace; cancelled before/after cancelAt; suspended; limits arithmetic; hidden does not change featureFlags). 100% branches.
- tests/integration/modules/entitlements-cache.test.ts: second call served from cache; invalidate → recomputed; Redis down → still correct.
- Regression: npm run test:e2e -- tests/e2e/regression must stay green (existing six flags behave the same for seeded companies).
Run: npm run test:unit && npm run test:int && npm run test:e2e -- tests/e2e/regression.
```

### B3: Migration: legacy featureFlags → subscriptions (idempotent, with rollback)

```
Implement M09/B3 following 00-GROUND-RULES §9 and the M01 migration style.
scripts/migrations/20261205-feature-flags-to-subscriptions.ts:
- For every company without a CompanySubscription: create one with source "manual", status mirroring company.status (suspended → "suspended"), planKey null, billingCycle "custom", and overrides = one entry per feature key whose legacy featureFlags value is TRUE (enabled: true, reason "migrated from featureFlags") so that the resolved featureFlags are IDENTICAL to today. Also add explicit enabled:false overrides for legacy keys that are false.
- Pilot companies (APPLUX, ZENITH, Faya Meubles Marques, AC Création, matched by --pilot-slugs a,b,c,d) additionally get the construction module override enabled.
- Verification phase (always runs, also in dry run): for every company compare normalizeCompanyFeatureFlags(company.featureFlags) with resolveEntitlements(...).featureFlags for the legacy six keys; any difference → report "mismatches" and exit 2 without writing.
- Report to exports/migrations/feature-flags-to-subscriptions-<ts>.json with created subscription ids; --rollback <report> deletes exactly those subscriptions. Requires --backup-path on --apply. npm script "migrate:subscriptions".
Integration test tests/integration/migrations/feature-flags-to-subscriptions.test.ts: companies with varied flags (+ one suspended) → dry run writes nothing → apply → every company's resolved featureFlags equals the legacy flags → second apply creates 0 → pilot gets construction → rollback restores 0 subscriptions and identical resolution (falls back to legacy flags when no subscription exists: implement that fallback in getCompanyEntitlements so the code works before and after the migration).
Run: npm run test:int.
```

### B4: Super Admin APIs: modules, plans, subscriptions, overview

```
Implement M09/B4. All routes under app/api/admin/* using the existing admin guard in app/api/admin/_shared.ts; every mutation writes recordAuditLog (old → new) and appends to CompanySubscription.history where relevant; every mutation calls invalidateEntitlements.
Validators in validators/admin-commercial.schema.ts (Zod, .strict(), cents as non-negative integers ≤ 10_000_000, trialDays 0–365, graceDays 0–90, maxUsers 1–10_000 or null, storageGb 1–10_000 or null, visibility enum, allowedCompanyIds ObjectId array required when company_specific, keys /^[a-z][a-zA-Z0-9_]{1,40}$/).
Routes:
- GET/POST /api/admin/modules; GET/PATCH /api/admin/modules/[key] (cannot change key; cannot deactivate a "core" module; price changes push to priceHistory; dependsOn must exist and not create a cycle).
- GET/POST /api/admin/plans; GET/PATCH/DELETE /api/admin/plans/[key] (DELETE = isActive false only if no company uses it; otherwise 409 with the count).
- GET /api/admin/subscriptions?status&planKey&search&expiringWithinDays&page&limit → overview rows: company (name, slug, status, industryKey), plan, status, billingCycle, users used/limit, storage used/limit (CompanyUsage), addons, trialEndsAt, renewalDate, currentPeriodEnd, entitled module count. Sortable. CSV export via ?format=csv (reuse the existing export pattern).
- GET/PATCH /api/admin/subscriptions/[companyId]: assign/change plan, billingCycle, status (state machine: trialing→active|past_due|cancelled; active→past_due|cancelled|suspended; past_due→active|grace|suspended; grace→active|suspended|cancelled; suspended→active; cancelled→active (reactivate)); set trialEndsAt, currentPeriodStart/End, renewalDate, graceDays, extraUsers, extraStorageGb; add/remove addons; set/remove overrides with a reason; cancel (cancelAt, reason). Changing status to "suspended" also sets Company.status = "suspended" via the existing updateCompanyStatus (single source of status for checkMe), and "active" reactivates it.
- POST /api/admin/subscriptions/[companyId]/preview: given a proposed change, returns the resolved entitlements diff (modules gained/lost, limits) WITHOUT saving (used by the UI confirm dialog).
Daily job: app/api/cron/licences/route.ts (CRON_SECRET guard like app/api/cron/reminders) + vercel.json entry "0 6 * * *": trial ended → past_due (notify company admins by email + in-app Notification); past_due beyond currentPeriodEnd → grace; grace beyond graceDays → suspended (Company.status suspended); cancelled beyond cancelAt → core-only; renewal reminders 7 days before renewalDate for manual subscriptions. Uses redis-lock (lib/cron/redis-lock.ts) so it runs once. Writes history entries. Idempotent.
Register all new routes in tests/security/route-classification.ts (admin / cron) and their params ([key], [companyId]) in tests/security/id-params.ts.
API tests tests/api/admin/commercial.spec.ts: CRM user cookie → 401/403 on every admin route; validation 400 cases; plan CRUD; module price change recorded in priceHistory; cannot deactivate core; plan delete in use → 409; subscription status machine (valid + invalid transitions → 409); suspend → company user gets 403 on /api/clients; reactivate → 200; override construction off for Alpha → /api/projects 403 (feature disabled) while data still in DB; preview returns diff without saving.
Integration test tests/integration/modules/licence-cron.test.ts with fake timers: trial end → past_due → grace → suspended chain; emails in outbox; running twice the same day changes nothing.
Run: npm run test:int && npm run test:api -- tests/api/admin && npm run test:security.
```

### B5: Company-side module settings (hide/show) and licence info

```
Implement M09/B5.
- GET /api/settings/modules (authorizeCompanyRoute moduleKey "settings", action "view"): list of public + entitled modules with { key, name, description, category, entitled, hidden, reason, readOnly, includedInPlan, isAddon } + licence { planKey, planName, status, trialEndsAt, renewalDate, limits, usage { users, storageGb } }. Never returns private modules the company can't see, never returns prices of other plans unless the plan is public.
- PATCH /api/settings/modules (action "manage", administrator only): { hiddenModuleKeys: string[] }. Can hide only entitled non-core modules. Writes audit + invalidates entitlements.
- Module discovery (§14 "companies discover, test, activate and manage modules in self-service"): GET /api/settings/modules/catalogue returns public, active modules not yet entitled, with name/description/price display. POST /api/settings/modules/request { moduleKey, message? } creates a Notification for Super Admins + an AuditLog entry ("module requested"). Self-service PAYMENT activation is M11, so document in code that this endpoint becomes the Stripe add-on checkout in M11.
Register routes (company) in route-classification. API tests: standard_user cannot PATCH; hiding a core module → 400; hiding construction → GET /api/projects still 200 (hidden ≠ disabled) but /api/sidebar no longer lists it; request creates a notification visible in the admin API.
Run: npm run test:api && npm run test:security.
```

### B6: Industry template engine (apply with preview, non-destructive merge)

```
Implement M09/B6. Create lib/templates/apply-template.ts:
- planTemplateApplication({ companyId, template, mode: "merge" }) → a PLAN (no writes): for each template custom field: "create" if no CustomFieldDefinition with same (entity,key) exists for the company, "skip-existing" if it exists (never modify or delete company data), "conflict" if same key exists with a different type (skip + report); same for workflows (match by entity+name; existing workflows are never changed; template workflow is added only if the entity has no active workflow, else "skip-existing"); terminology: add keys not set in CompanySettings.terminology (never overwrite); product units: add missing; dashboard widgets: set only if the company has none; modules: list suggestions (NOT entitlements; enabling needs Super Admin or M11 purchase); defaults (payment terms, VAT, legal mentions): only fill empty CompanySettings values.
- applyTemplatePlan(plan, actor) → executes in a MongoDB transaction (replica set) and records Company.appliedTemplates entry with the summary + AuditLog. Idempotent: applying the same template version twice creates nothing new.
- Template validation: lib/templates/validate-template.ts reuses the M02 Zod schemas for custom field definitions and workflow definitions, so a template can never contain something the app can't render.
APIs:
- Admin: GET/POST /api/admin/templates, GET/PATCH /api/admin/templates/[key] (publish/unpublish, bump version on publish), POST /api/admin/templates/[key]/duplicate (create a new industry from an existing one, the "no developer" path), POST /api/admin/templates/import (JSON body validated) and GET /api/admin/templates/[key]/export (JSON download). POST /api/admin/companies/[id]/apply-template { key, dryRun } for Super Admin-driven application.
- Company: GET /api/settings/templates (published only), POST /api/settings/templates/preview { key } → plan, POST /api/settings/templates/apply { key, planHash } (administrator only; planHash must match the preview so the user confirms exactly what is applied; else 409 "Template changed, preview again").
- Workspace setup: extend createWorkspaceSchema with optional industryKey (must be a published template key); app/api/(auth)/workspace-setup/route.ts stores Company.industryKey and applies the template right after createCompanyOwnerAccount (failure to apply must NOT fail account creation; log + AuditLog "template apply failed"). Do NOT open public sign-up (bootstrap code rule unchanged; M11 does public sign-up).
Seed script scripts/seed-industry-templates.ts (idempotent, $setOnInsert so admin edits survive) with 6 published templates. Content (EN/FR):
 1. construction (pilot APPLUX + waterproofing prospect): terminology project→"Job site"/"Chantier", task→"Work order"/"Ordre de travail", client→"Client"/"Maître d'ouvrage"; units m, m², m³, kg, t, h, day/jour, forfait/lump sum, u; custom fields: project.siteAccessInfo (text), project.permitNumber (text), project.waterproofingSystem (list: bitumen, EPDM, PVC, liquid), quote.validityDays (number), workItem.lotCode (text); workflow on project: Prospect → Signed → Preparation → In progress → Acceptance → Closed; modules: businessCenter, construction, aiTenderImport; widgets construction.kpis, construction.alerts.
 2. retail (ZENITH or Faya Meubles Marques: use the pilot examples the client sends; until then sensible defaults): terminology client→"Customer"/"Client"; units u, box/carton, set/lot; fields product.brand, product.collection, product.supplierRef, quote.deliveryDate; workflow on quote: Draft → Sent → Accepted → Ordered → Delivered; modules expenses, tickets, financialDashboard.
 3. graphic_design (AC Création): terminology project→"Creative project"/"Projet créatif"; units h, day, forfait, revision round; fields project.brandGuideUrl, project.deliverables (list), task.revisionNumber (number); workflow: Brief → Concept → Revisions → Approved → Delivered; modules businessCenter.
 4. it_services: units h, day, licence/month, user/month; fields client.slaLevel (list Bronze/Silver/Gold), project.environment (list), ticket.severity (list); workflow on ticket-like tasks: New → Triaged → In progress → Waiting customer → Resolved; modules businessCenter, tickets.
 5. cleaning: terminology project→"Site"/"Site", task→"Intervention"/"Intervention"; units m², h, visit/passage; fields project.surfaceM2 (amount m²), project.frequency (list weekly/biweekly/monthly), project.accessCode (text); workflow: Planned → Done → Checked; modules businessCenter.
 6. professional_services: units h, day, forfait; fields client.sector (list), project.engagementType (list); workflow on quote: Draft → Review → Sent → Accepted; modules businessCenter, financialDashboard.
 Also note in the seed file header: renovation, electricians, plumbers, painters, garages, carpentry, gardening, maintenance are created from Super Admin with "Duplicate" (e.g. duplicate construction → renovation) without code.
Tests:
- tests/unit/templates/apply-template.test.ts: plan for an empty company (all create); company with an existing field of same key/type (skip-existing), different type (conflict), existing workflow (skip), terminology never overwritten, defaults only filled when empty; planHash stable for the same inputs.
- tests/integration/templates/apply.test.ts: apply twice → second run creates 0; transaction rollback on a forced error mid-way leaves no partial data; workspace setup with industryKey "construction" creates the fields/workflow/terminology; template apply failure does not block account creation.
- tests/integration/templates/seed-templates.test.ts: all six validate against M02 schemas; idempotent.
Run: npm run test:unit && npm run test:int && npm run test:api && npm run test:security.
```

### B7: Terminology on the server (PDFs, emails)

```
Implement M09/B7. lib/terminology.ts: resolveTerm(companyId|terminologyMap, termKey, locale) with precedence CompanySettings.terminology → applied template terminology → default i18n key (e.g. projects.entityName). Use it in server-rendered PDFs/emails that print entity names introduced by M03–M07 (project/job site, work order, amendment). Default term keys: project, projects, task, tasks, client, clients, workItem, workItems, site. Unit tests for precedence and FR/EN fallback.
```

## 6. Frontend steps

### F1: `useTerm()` and module-aware navigation

```
Implement M09/F1.
- hooks/useTerm.ts: reads terminology from /api/me (extend the me payload with terminology map for the company, cached via SWR with the existing useAuthMe hook in hooks/useAuthMe.ts) and returns term(key, { plural?, capitalize? }) falling back to the i18n default. Replace the entity-name labels introduced by M03–M08 (projects.entityName etc., per 00-GROUND-RULES §8) with term(): sidebar labels, page titles, breadcrumbs, empty states, create buttons.
- components/app-sidebar.tsx + lib/route-access.ts: respect hiddenModules (menus only).
- Licence banner: components/licence-banner.tsx shown in the CRM shell (components/crm-shell.tsx) when user.licence.status is trialing (≤ 7 days left: "Trial ends in N days"), past_due/grace ("Payment overdue, access ends on …") or cancelled-in-grace. Dismissible per day (localStorage, try/catch). Admins see "Contact us" (M11 turns it into "Manage billing"). data-testid licence-banner.
Tests: unit test useTerm precedence; E2E construction company shows "Chantiers"/"Job sites" in the sidebar, retail company shows "Projects".
```

### F2: Company settings → Modules page

```
Implement M09/F2. app/settings/modules/page.tsx (+ add to the settings nav in app/settings/layout.tsx, visible to administrator).
Sections: (1) "Your plan": plan name, status badge, trial/renewal dates, usage bars users x/y and storage x/y GB (red at ≥ 90%). (2) "Active modules": cards with name, description, source badge (Included in plan / Add-on / Enabled by ROBY), a Switch "Show in menu" (hide/unhide; core modules have no switch), tooltip explaining "Hiding only removes it from menus; your data stays." (3) "Discover more modules": cards of public modules not entitled, with price display if set ("from €X/month"), a "Request this module" button → dialog with optional message → POST request → success toast. data-testids: modules-plan, module-card-<key>, module-hide-<key>, module-request-<key>.
Mobile: single column, switches ≥ 44 px targets. EN/FR keys under settings.modules.*.
```

### F3: Super Admin: modules & plans

```
Implement M09/F3. Follow the existing admin page style (app/admin/companies/[id]/page.tsx: local translation object t for EN/FR, Card, Switch, Button; keep that pattern for consistency) and add entries to components/admin-sidebar.tsx.
- app/admin/modules/page.tsx: table of ModuleDefinitions (key, name, category, visibility, monthly/yearly price (formatted from cents), trial days, active, companies using it). Edit drawer (Sheet): names/descriptions EN+FR, category (core locked), dependsOn multi-select, visibility + company picker for company_specific (search companies), prices (euro inputs converted to cents, never floats in payloads), trial days, quotas, active toggle. Save → toast; validation errors inline.
- app/admin/plans/page.tsx: plan cards (name, prices, limits, included modules as chips, # companies). Editor drawer: modules checklist grouped by category with dependency auto-check (checking construction auto-checks businessCenter and shows why), limits, prices, trial days, visibility, highlight, active. Duplicate plan action.
data-testids: admin-modules-table, admin-module-edit-<key>, admin-plan-card-<key>, admin-plan-save.
```

### F4: Super Admin: subscriptions overview & company licence editor

```
Implement M09/F4.
- app/admin/subscriptions/page.tsx: overview table with filters (status, plan, expiring in 7/30 days, search), columns from B4, status badges, usage bars, CSV export button, KPIs at the top (companies by status, trials ending ≤ 7 days, past_due count, MRR-ready placeholder computed from manual prices, labelled "estimated"). Row → company page.
- app/admin/companies/[id]/page.tsx: add a "Licence" card ABOVE the existing feature toggles: plan select, billing cycle, status select (only valid transitions enabled), dates (trial end, period start/end, renewal), grace days, extra users/storage, add-ons (add/remove module), and overrides (per module tri-state: Default / Force on / Force off + reason required). "Save" first calls /preview and opens a confirm dialog listing modules gained/lost and limit changes, then PATCH. Replace the old six-switch feature toggle card with a read-only "Effective modules" list (resolved entitlements with reason chips); keep the old card behind a collapsed "Legacy flags (read only)" section so nothing is lost visually.
- "Apply industry template" action on the company page: select template → dry run plan shown (create / skip / conflict lists) → confirm.
data-testids: admin-subscriptions-table, licence-card, licence-save, licence-confirm, licence-override-<key>, apply-template-confirm.
```

### F5: Super Admin: template builder

```
Implement M09/F5. app/admin/templates/page.tsx (list: name, key, version, published, # companies using it; actions Edit / Duplicate / Export JSON / Import JSON) and app/admin/templates/[key]/page.tsx (editor with tabs):
- General: names, description, icon, suggested plan, published toggle.
- Terminology: table of term keys (project, task, client, workItem, site…) with EN/FR inputs and live preview of the sidebar labels.
- Custom fields: reuse the M02 custom field editor component (components/settings/custom-fields/* or wherever M02 put it) in "template mode" (no companyId, saves into the template).
- Workflows: reuse the M02 workflow editor component in template mode.
- Units: editable list (code, EN, FR).
- Dashboard widgets: ordered checklist (dnd-kit sortable).
- Modules: suggested modules checklist.
Publishing bumps version and shows "Companies already using v1 are not changed; they can re-apply to get additions."
data-testids: template-editor, template-publish, template-duplicate, template-tab-<name>.
```

### F6: Workspace setup: choose industry

```
Implement M09/F6. In app/(auth)/workspace-setup/page.tsx add a first step "Your business": a grid of published templates (icon, name, short description) fetched from a new public, rate-limited GET /api/public/templates (published templates: key, name, description, icon only; classify as "public" in route-classification) + "Other / skip". The chosen key is sent as industryKey. Keyboard accessible radio-card group (role="radiogroup"), works at 360 px (2 columns). EN/FR. Then also in app/settings/modules (or settings/company-defaults) an "Industry template" section: current industry, "Preview and apply another template" → preview dialog listing what will be added/skipped/conflicting → apply (sends planHash).
data-testids: industry-option-<key>, industry-skip, template-preview, template-apply.
```

## 7. Test steps

| ID | Layer | What |
|---|---|---|
| T1 | Unit | catalogue parity, entitlement resolver (every rule, 100% branches), status state machine, template plan/merge, planHash, terminology precedence, useTerm, cents validation |
| T2 | Integration | seed catalogue/templates idempotent; entitlement cache + invalidation; **migration featureFlags → subscriptions (dry run, apply, verify equality, idempotent, rollback)**; licence cron chain with fake timers; template apply transaction rollback; workspace setup with industry |
| T3 | API | admin commercial routes (B4), company module routes (B5), template routes (B6), public templates; user/storage limit 409s; hidden ≠ disabled behaviour; disabled module → 403 on its APIs but `/api/exports` still returns historical data |
| T4 | Security | every new route classified (admin / company / public / cron); params registered; CRM cookie rejected on all `/api/admin/*`; company admin cannot PATCH another company's subscription (no such route) nor apply a template to another company; `/api/settings/modules` never leaks private or company-specific modules of other companies (Beta can't see a module restricted to Alpha); `/api/public/templates` returns only published fields (no customField internals beyond names) and is rate limited (429); suspended company → 403 everywhere; cron route without `CRON_SECRET` → 401 |
| T5 | E2E (desktop, Pixel 7, iPhone 14) | (1) Super Admin creates plan "Pro test" with modules, assigns it to Beta, Beta admin sees the new modules in the menu after reload; (2) Super Admin force-off construction for Alpha → Alpha manager loses the Construction menu and /construction shows the "not available" state; force back on; (3) Alpha admin hides "Expenses" in /settings/modules → menu entry gone, direct URL /expenses still works for API data (page shows), unhide; (4) Super Admin sets Beta trial end to yesterday and runs the licence cron (test endpoint) → banner "payment overdue" visible to Beta admin; (5) suspend Beta → Beta user logged out/blocked with the suspended message; reactivate; (6) workspace setup (with bootstrap code in test env) choosing "construction" → sidebar shows "Chantiers" (FR) and the construction custom fields exist; (7) template duplicate "construction" → "renovation", edit terminology, publish, apply to Beta via preview/confirm; (8) module request → appears for Super Admin |
| T6 | A11y | axe on /settings/modules, /admin/modules, /admin/plans, /admin/subscriptions, /admin/templates/[key], workspace setup industry step: 0 serious/critical; radio-card group keyboard navigation |
| T7 | Perf | budgets: `getCompanyEntitlements` cached ≤ 5 ms in-process / ≤ 20 ms Redis (micro-benchmark in an integration test), uncached ≤ 50 ms; `GET /api/admin/subscriptions` (1,000 companies) p95 ≤ 400 ms; `authorizeCompanyRoute` overhead on `/api/clients` must not increase p95 by more than 10% vs M08 results |

Seed extension (`scripts/seed-test.ts`): run `seed:catalogue` + `seed-industry-templates`; Alpha = plan business (construction on, industryKey construction); Beta = plan starter (construction off); Gamma suspended subscription; record plan keys in `SEED_IDS`.

## 8. Manual QA checklist (staging)

- [ ] Backup, then `npm run migrate:subscriptions` (dry run): 0 mismatches. Apply with `--pilot-slugs` for the four pilots. Every existing company still sees exactly the same menus as before.
- [ ] In Super Admin set real prices for Starter/Pro/Business (monthly + yearly) and trial 14 days. Prices display correctly in EN/FR (€, comma decimal in FR).
- [ ] Assign "Business" to APPLUX, and the construction module appears for its users.
- [ ] Add 2 extra users to a Starter company, then invite users until the limit → the next invite is refused with a clear message.
- [ ] Hide a module as a company admin, then unhide it. Data is unchanged.
- [ ] Disable a module via override, then export historical data from it. Export still works; screens say "not available".
- [ ] Set a trial end date to yesterday, run the licence cron → past_due, banner shown, email received.
- [ ] Duplicate the construction template as "Renovation", change "Chantier" to "Rénovation", publish, apply to a test company: preview lists the additions; nothing existing is changed.
- [ ] Workspace setup with industry selection works on a phone.

## 9. Pitfalls

- **`featureFlags` must stay a backward-compatible output.** Sidebar, route-access, checkMe and many routes read it. Hidden modules must NOT flip featureFlags to false (hidden ≠ disabled).
- Prices are **integer cents**; never send floats from the UI. Price changes go to `priceHistory` (M11 needs history because Stripe prices are immutable).
- Don't implement Stripe, checkout, coupons or referrals. Only the placeholder fields.
- Applying a template must **never** modify or delete existing company data, fields, workflows or terminology. Additions only.
- Template custom fields/workflows must pass the **same** validation as M02, or the app will render broken forms.
- `Company.status` stays the single field `checkMe` uses for suspension. Keep it in sync with the subscription status in one repository function.
- Entitlement cache must be invalidated on **every** change (subscription, plan, module definition); a stale cache = paid modules visible after cancellation.
- The licence cron must be idempotent and locked (multiple instances).
- Public sign-up remains closed in M09 (`/api/signup` 403, workspace setup needs bootstrap code). M11 opens it.
- Don't delete `Company.featureFlags`. It's the rollback path.

## 10. Gate

01-TESTING-STRATEGY.md §8, all green, plus: the migration verification shows **0 mismatches** on a copy of production data before staging sign-off. Tag `m09-done`.
