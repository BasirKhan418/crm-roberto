# M11: Stripe Subscriptions & Self-Service Sign-Up on roby.lu (LAST)

| | |
|---|---|
| Client day | After the 7 Dec demo (+$180, approved by the client, 2–3 days) |
| Addendum | §14 modular commercial architecture; client message 5 (Stripe subscriptions) and the approval message |
| Depends on | M10 (`v1.0.0` released); uses M09 models `ModuleDefinition`, `Plan`, `CompanySubscription`, `IndustryTemplate` |
| Effort | ~2–3 days |
| Branch | `milestone/m11-stripe-billing` |

## 1. Goal (what the client gets)

Client requirement (verbatim): *"Customers must be able to register on roby.lu, select their package and additional modules, pay through Stripe, and have their licences automatically activated and renewed. All commercial settings must be configurable from the Super Admin without requiring developer intervention."*

As Super Admin, full control (no developer) over:
1. Subscription plans and packages.
2. Individual module prices.
3. Modules included in each package.
4. Monthly and annual subscription prices.
5. Free trial periods.
6. Public, private and company-specific module availability.

Plus: architecture **ready** for promotional offers, discount codes and referral programmes. **Do not implement them now.**

## 2. Current reality (verified in code)

- `lib/stripe.ts` exports one `stripe` client (`apiVersion: '2026-03-25.dahlia'`) built from `STRIPE_SECRET_KEY`, and **throws at import** if the key is missing (tests must set it).
- Existing Stripe usage is **Stripe Connect for companies' own customers**:
  - `app/api/stripe/connect/*` creates Express/Standard connected accounts (`stripe.accounts.create`, `accountLinks`), stored in `db/models/StripeConnect.ts`.
  - `app/api/stripe/checkout/route.ts` creates one-off Checkout Sessions to pay a company's **invoice** (`stripe.checkout.sessions.create` with `metadata`); `deposit`, `checkoutDone` finalize via `lib/payments/finalizeStripeInvoiceCheckoutSession.ts`; records in `db/models/Payment.ts`.
  - `app/api/stripe/webhook/route.ts` verifies with `STRIPE_WEBHOOK_SECRET` and only handles `checkout.session.completed` / `checkout.session.async_payment_succeeded` for invoice payments.
- **Nothing** handles platform subscriptions: no Products/Prices, no `customer.subscription.*`, no billing portal.
- Sign-up: `app/api/(auth)/signup/route.ts` always returns 403 `auth.signupInvitationOnly`. Company creation happens via `app/api/(auth)/workspace-setup/route.ts` guarded by `COMPANY_BOOTSTRAP_CODE`, calling `createCompanyOwnerAccount({ companyName, ownerName, email, passwordHash, locale })` in `db/repository/company.ts`. Invitations: `app/api/invitations/{lookup,accept}`, `INVITATION_TOKEN_SECRET`.
- Super Admin: `app/admin/*`, `app/api/admin/*`, `db/repository/super-admin.ts` (`createCompany`, `updateCompanyStatus`, `updateCompanyFeatureFlags`…). M09 added `/admin/modules`, `/admin/plans`, `/admin/templates`, `/admin/subscriptions` and `getCompanyEntitlements(companyId)`.
- `proxy.ts` `publicRoutes = ['/', '/login', '/signup', '/workspace-setup', '/forgot-password']`. `/register` must be added.

**Critical rule (00-GROUND-RULES §12):** never mix Stripe Connect (company → its customers) with Stripe Billing (platform → companies). M11 uses the **platform account only**, a **separate** webhook route and secret, and **never** passes `stripeAccount` headers.

## 3. Read before coding

`00-GROUND-RULES.md` (§2, §3, §4.2, §5, §9, §12); `01-TESTING-STRATEGY.md`; `M09-modules-plans-industry-templates.md` (all models and the entitlement resolver); `lib/stripe.ts`; `app/api/stripe/**`; `db/models/{StripeConnect,Payment,Company,User,Plan,ModuleDefinition,CompanySubscription,IndustryTemplate}.ts`; `lib/company-features.ts` + the M09 entitlement resolver; `app/api/(auth)/{signup,workspace-setup}/route.ts`; `app/(auth)/{signup,workspace-setup}/page.tsx`; `db/repository/{auth,company,super-admin}.ts`; `app/api/invitations/**`; `lib/email.ts`, `emails/*`; `validators/auth.schema.ts`; `proxy.ts`; `lib/route-access.ts`; `app/settings/stripe/*` (to see the existing Connect settings UI and NOT reuse it for billing); `lib/testing/stripe-fixtures.ts` (M00); `lib/cron/redis-lock.ts`; `.env.example`; `vercel.json`.

Stripe docs to follow (the agent should read them if it has web access; otherwise follow the API shapes in this file): Checkout `mode: "subscription"`, `subscription_data.trial_period_days`, `automatic_tax`, `tax_id_collection`, Customer Portal (`billingPortal.sessions.create`), Prices `lookup_key` + `transfer_lookup_key`, webhook signature verification, subscription lifecycle events.

## 4. Data model

### 4.1 Changes to M09 models (add fields only)

`Plan`:
```ts
stripeProductId: String|null,
stripePrices: { monthly: { priceId: String|null, amountCents: Number, active: Boolean }, yearly: { priceId: String|null, amountCents: Number, active: Boolean } },
priceHistory: [{ interval: "month"|"year", priceId, amountCents, activeFrom: Date, archivedAt: Date|null }],
trialDays: Number (0–90),                    // already in M09 if present: reuse, don't duplicate
visibility: "public"|"private"|"company_specific", allowedCompanyIds: [ObjectId],   // reuse M09 fields if present
isPurchasable: Boolean (default false),      // only purchasable plans appear on /register
sortOrder: Number, highlight: Boolean,
allowPromotionCodes: Boolean (default false), // promo-ready, NOT exposed in UI yet
stripeSyncStatus: "pending"|"synced"|"error", stripeSyncError: String|null, stripeSyncedAt: Date|null
```

`ModuleDefinition` (add-on pricing):
```ts
addonPricing: { monthlyCents: Number|null, yearlyCents: Number|null },   // null = not sold as add-on
stripeProductId, stripePrices: { monthly: {...}, yearly: {...} }, priceHistory: [...],
stripeSyncStatus, stripeSyncError, stripeSyncedAt
// visibility/allowedCompanyIds from M09 are reused for public/private/company-specific availability
```

`CompanySubscription` (licence) (reuse M09 fields; add):
```ts
source: "manual"|"stripe"|"comp",            // comp = free licence granted by Super Admin
status: "trialing"|"active"|"past_due"|"suspended"|"cancelled",
billingInterval: "month"|"year",
planKey: String, addonModuleKeys: [String],
stripeCustomerId: String|null, stripeSubscriptionId: String|null (unique sparse),
stripeItems: [{ kind: "plan"|"addon", key: String, priceId: String, subscriptionItemId: String, quantity: Number }],
trialEndsAt: Date|null, currentPeriodStart: Date|null, currentPeriodEnd: Date|null,
cancelAtPeriodEnd: Boolean, cancelledAt: Date|null,
pastDueSince: Date|null, graceEndsAt: Date|null, suspendedAt: Date|null,
lastStripeEventAt: Date|null,                // out-of-order protection
couponId: String|null, promotionCodeId: String|null,   // promo-ready placeholders (unused)
statusHistory: [{ from, to, at, reason, eventId|null, actor: "stripe"|"admin"|"system" }]
```

`Company`: add `referralCode: String|null` (unique sparse, **unused** placeholder), `referredByCode: String|null` (unused), `billingEmail: String|null`, `signupSource: "invitation"|"bootstrap"|"self_service"|"admin"`.

### 4.2 New models

`db/models/BillingSettings.ts` (singleton, Super Admin editable):
```ts
{ key: "default" (unique), gracePeriodDays: Number (default 7, 0–30), trialRequiresPaymentMethod: Boolean (default true),
  defaultCurrency: "eur", taxBehavior: "exclusive"|"inclusive" (default "exclusive"),
  automaticTax: Boolean (default true), collectTaxId: Boolean (default true),
  allowSelfServiceSignup: Boolean (default false → switched on at go-live),
  updatedByAdminId, updatedAt }
```

`db/models/BillingCustomer.ts`: `{ companyId (unique, index), stripeCustomerId (unique), email, name, taxIds: [{ type, value }], createdAt }`.

`db/models/StripeEvent.ts`: `{ eventId (unique), type, livemode, apiVersion, createdAtStripe: Date, receivedAt, processedAt: Date|null, status: "received"|"processed"|"ignored"|"failed", attempts: Number, error: String|null, relatedCompanyId: ObjectId|null, relatedSubscriptionId: String|null }`, indexes `{ status: 1, receivedAt: -1 }`, TTL on `receivedAt` 180 days for `processed|ignored`.

`db/models/SignupIntent.ts`: `{ tokenHash (unique), status: "draft"|"checkout_started"|"completed"|"expired"|"failed", planKey, addonModuleKeys, billingInterval, industryTemplateKey, companyName, ownerName, ownerEmail (lowercase), locale, country, vatNumber|null, checkoutSessionId|null (unique sparse), companyId|null, userId|null, ipHash, userAgent, startedAt, expiresAt (TTL index, +24h), error|null }`. No password stored, ever.

### 4.3 Pricing adapter (promo-ready)

`lib/billing/pricing.ts`:
```ts
export interface PricingContext { planKey: string; addonModuleKeys: string[]; interval: "month"|"year"; companyId?: string; promotionCode?: string; referralCode?: string }
export interface PricingQuote { lines: { kind: "plan"|"addon"; key: string; priceId: string; unitAmountCents: number; interval }[]; subtotalCents: number; discounts: never[] /* reserved */; trialDays: number }
export interface PricingAdapter { quote(ctx: PricingContext): Promise<PricingQuote> }
export const defaultPricingAdapter: PricingAdapter  // ignores promotionCode/referralCode for now
```
All checkout code goes through `defaultPricingAdapter`. A future promo/referral adapter can replace it without touching routes.

## 5. Backend steps

### B1: Billing models, settings, entitlement bridge

```
Implement M11/B1.
1. Add the fields in M11 §4.1 to Plan, ModuleDefinition, CompanySubscription, Company (read M09 first and reuse existing fields with the same meaning; never duplicate or rename).
2. Create BillingSettings, BillingCustomer, StripeEvent, SignupIntent models exactly as M11 §4.2.
3. lib/billing/licence-state.ts: a pure state machine.
   transition(current, event) where event ∈ { trial_started, payment_succeeded, payment_failed, grace_expired, subscription_cancelled, cancel_at_period_end_reached, admin_suspend, admin_reactivate, admin_comp }.
   Allowed transitions: trialing→active|past_due|cancelled; active→past_due|cancelled; past_due→active|suspended|cancelled; suspended→active|cancelled; cancelled→(none, a new subscription creates a new licence period); any→active via admin_comp (source "comp").
   Illegal transitions throw a typed error.
4. Update the M09 entitlement resolver (getCompanyEntitlements):
   - status trialing|active|past_due → plan modules + addonModuleKeys enabled;
   - suspended → company treated as suspended for CRM routes (authorizeCompanyRoute returns 403 "Subscription suspended"), but /settings/billing and billing APIs remain reachable by the company administrator so they can pay;
   - cancelled → modules disabled, data preserved (never deleted), read-only access to past data is OUT OF SCOPE (show a clear "subscription ended" page).
   - source manual|comp licences keep working exactly as in M09 (pilots must not be affected).
5. lib/billing/pricing.ts as in M11 §4.3.
Tests:
- tests/unit/billing/licence-state.test.ts: every allowed and every illegal transition (table-driven, 100% branches).
- tests/unit/billing/pricing.test.ts: plan + 2 addons monthly vs yearly; inactive price excluded; private module not quotable for a non-allowed company; company_specific allowed for listed company; promotionCode ignored.
- tests/integration/billing/entitlements.test.ts: entitlements per status; suspended blocks CRM route but allows billing route; manual/comp unaffected.
Run: npm run test:unit && npm run test:int.
```

### B2: Stripe catalogue sync (Products & Prices, immutable price changes)

```
Implement M11/B2. Create lib/billing/stripe-catalog-sync.ts using the platform `stripe` client from lib/stripe.ts (NO stripeAccount option anywhere).
1. syncPlan(planKey) and syncModule(moduleKey):
   - Product: find by metadata roby_kind ("plan"|"addon") + roby_key, else create; update name/description/active. Store stripeProductId.
   - Prices: for interval month/year with amountCents set: lookup_key = `roby_<kind>_<key>_<interval>_v<n>`. If the active price's unit_amount/currency/interval differ from the desired values → create a NEW price (currency eur, recurring interval, tax_behavior from BillingSettings, metadata { roby_kind, roby_key, interval }) and set the old one active:false; push to priceHistory. If nothing changed → no API call (idempotent).
   - Use Stripe idempotency keys: `sync-<kind>-<key>-<interval>-<amountCents>-<version>`.
   - Set stripeSyncStatus/Error/SyncedAt.
2. Existing subscribers KEEP their old price (Stripe does this naturally). Add migrateSubscribersToCurrentPrice({ kind, key, interval, dryRun }) that lists active CompanySubscriptions on old priceIds and, when not dryRun, updates their subscription items to the new price with proration_behavior "none" effective at the next period (use subscription schedules or update with billing_cycle_anchor unchanged; document the choice). Only Super Admin triggers this, with a dry-run preview first.
3. syncAll(): plans + modules, sequential, with a Redis lock (lib/cron/redis-lock.ts) "stripe-catalog-sync" to prevent concurrent runs.
4. Admin API (classified "admin"):
   - POST /api/admin/billing/sync → runs syncAll, returns per-item result.
   - POST /api/admin/billing/migrate-prices { kind, key, interval, dryRun } → preview or apply.
   - Saving a plan/module in the M09 admin APIs (/api/admin/plans, /api/admin/modules) triggers syncPlan/syncModule after DB save; if Stripe fails, the DB save stays and stripeSyncStatus = "error" (shown in UI), never a half state.
Tests (Stripe calls mocked with a typed in-memory fake in tests/setup/stripe-fake.ts that records calls and returns realistic objects; also used by B3–B6):
- tests/integration/billing/catalog-sync.test.ts: first sync creates product + 2 prices; second sync makes 0 create calls; price change creates new price, archives old, history appended; module with null addon pricing creates no prices; Stripe error → status error, DB values kept; lock prevents concurrent run.
- tests/api/admin/billing-sync.spec.ts: CRM cookie 401/403; admin 200.
Run: npm run test:int && npm run test:api.
```

### B3: Public plans API + self-service sign-up intent

```
Implement M11/B3.
1. GET /api/public/plans (classified "public"): returns purchasable public plans and public add-on modules with display data (name/description EN+FR, monthly/yearly amounts in cents, currency, trialDays, included module keys + names, highlight, sortOrder) and the list of industry templates (key, name EN/FR) from M09. Never return private/company_specific items, Stripe ids or internal fields. Cache-Control: public, s-maxage=300. 404s nothing: returns { success: true, plans: [], addons: [], industries: [] } when self-service is disabled? No: when BillingSettings.allowSelfServiceSignup is false, return { success: true, signupOpen: false, plans: [...] } so the pricing page can still show prices but the CTA says "Contact us".
2. POST /api/public/signup/intent (classified "public"):
   - Zod schema validators/billing.schema.ts signupIntentSchema: planKey, addonModuleKeys (max 20, unique), billingInterval month|year, industryTemplateKey, companyName (2–140), ownerName (2–100), ownerEmail (email, lowercased), locale en|fr, country (ISO-2, default "LU"), vatNumber optional (trimmed, max 20), acceptTerms literal true, website (honeypot: must be empty), formStartedAt (number ms epoch).
   - Bot protection: honeypot non-empty → respond 200 with a fake success (don't reveal) and create nothing; formStartedAt less than 4 s ago or older than 2 h → 400.
   - Rate limit with Redis: 5 intents per IP per hour, 3 per email per day → 429 with Retry-After.
   - BillingSettings.allowSelfServiceSignup false → 403 "billing.signupClosed".
   - Email already belongs to a user → 409 "billing.emailExists" with a hint to log in (don't reveal company names).
   - Validate plan purchasable+public, addons public and sellable, template exists, via defaultPricingAdapter.quote().
   - Create SignupIntent (status checkout_started), random 32-byte token (stored as SHA-256 hash), ipHash = sha256(ip + JWT_SECRET).
   - Create Stripe Checkout Session (platform): mode "subscription"; line_items from the pricing quote (one per priceId); customer_email ownerEmail; subscription_data: { trial_period_days: plan.trialDays || undefined, metadata: { roby_signup_intent: intentId } }; payment_method_collection: BillingSettings.trialRequiresPaymentMethod ? "always" : "if_required"; automatic_tax: { enabled: BillingSettings.automaticTax }; tax_id_collection: { enabled: BillingSettings.collectTaxId }; billing_address_collection "required"; allow_promotion_codes: plan.allowPromotionCodes (false); locale ownerLocale; success_url `${NEXT_PUBLIC_APP_URL}/register/success?intent=<token>`; cancel_url `${NEXT_PUBLIC_APP_URL}/register?cancelled=1`; metadata { roby_signup_intent: intentId }; idempotency key `signup-intent-<intentId>`.
   - Store checkoutSessionId; return 201 { checkoutUrl }.
3. GET /api/public/signup/status?intent=<token> (classified "public-token"): returns { status: "pending"|"completed"|"failed"|"expired", email (masked) } for the success page to poll. Never returns ids.
4. Keep app/api/(auth)/signup unchanged (still invitation-only). Add "/register" and "/register/success" to proxy.ts publicRoutes.
Tests:
- tests/unit/billing/signup-schema.test.ts (valid/invalid matrix, honeypot, timing).
- tests/integration/billing/signup-intent.test.ts (stripe fake): session params exactly as specified (snapshot the create() call), trial days from plan, automatic_tax and tax_id_collection flags from settings, private addon rejected, existing email 409, closed signup 403.
- tests/api/public/signup.spec.ts: rate limit 429 on the 6th call from one IP; honeypot returns 200 and creates no SignupIntent (DB check); response never contains Stripe secret-like values.
Run: npm run test:unit && npm run test:int && npm run test:api.
```

### B4: Billing webhook: verification, idempotency, ordering, provisioning

```
Implement M11/B4. Create app/api/stripe/billing-webhook/route.ts (classified "webhook"). It is SEPARATE from app/api/stripe/webhook/route.ts, which you must not modify.
1. Read raw body (await req.text()), verify with stripe.webhooks.constructEvent(body, signature, process.env.STRIPE_BILLING_WEBHOOK_SECRET). Missing secret → 500 logged; bad signature → 400.
2. Idempotency: insert StripeEvent { eventId } (unique). Duplicate key → return 200 { received: true, duplicate: true } immediately. Process inside try/catch; on failure set status failed, attempts++, error, and return 500 so Stripe retries. On success status processed.
3. Ordering: for any subscription-related event, DO NOT trust the payload's state. Re-fetch the subscription with stripe.subscriptions.retrieve(id, { expand: ["items.data.price", "latest_invoice"] }) and apply it if event.created >= licence.lastStripeEventAt (otherwise mark the event "ignored": stale). Update lastStripeEventAt.
4. Handlers in lib/billing/webhook-handlers.ts (each unit-testable, pure where possible, writing through repositories):
   - checkout.session.completed (mode subscription): load SignupIntent by metadata.roby_signup_intent; if already completed → no-op. Else, in a Mongo transaction: create Company (signupSource "self_service", billingEmail, locale), apply the industry template (M09 service), create the owner User WITHOUT password, role administrator, isEmailVerified false (reuse createCompanyOwnerAccount logic. Refactor it to accept an optional passwordHash, keeping existing callers unchanged), create BillingCustomer, create CompanySubscription (source "stripe", stripe ids, items, interval, status from the retrieved subscription: trialing|active, trialEndsAt, currentPeriodEnd), mark intent completed with companyId/userId. After commit: send the "set your password and verify your email" email (new template in emails/, EN/FR, link with a single-use 32-byte token hashed in DB, valid 72 h, reusing the existing reset-password flow if possible) and write an AuditLog entry. Existing user email at this point (race) → mark intent failed, cancel nothing automatically, alert Super Admin via an admin notification and the audit log.
   - customer.subscription.created/updated: sync status (map Stripe statuses: trialing→trialing, active→active, past_due/unpaid→past_due, canceled→cancelled, incomplete→keep current, incomplete_expired→cancelled), items → planKey/addonModuleKeys via price metadata roby_kind/roby_key, interval, periods, cancelAtPeriodEnd. Entering past_due sets pastDueSince and graceEndsAt = now + BillingSettings.gracePeriodDays.
   - customer.subscription.deleted → cancelled (cancelledAt), data preserved.
   - customer.subscription.trial_will_end → email the company admin (EN/FR template) 3 days before trial end.
   - invoice.paid → if past_due or suspended → active (clear pastDueSince/graceEndsAt/suspendedAt), currentPeriodEnd updated (renewal); company status back to active if it was suspended by billing.
   - invoice.payment_failed → past_due (if not already), email the admin with a link to /settings/billing.
   - invoice.upcoming → email reminder for ANNUAL plans only (7 days before renewal), no state change.
   - any other event → status ignored.
   Every status change appends statusHistory { from, to, at, reason, eventId, actor "stripe" } and an AuditLog entry.
5. Grace expiry job: /api/cron/billing-grace (classified "cron", CRON_SECRET, add to vercel.json hourly "0 * * * *"): licences past_due with graceEndsAt < now → suspended (suspendedAt), company admin emailed. Uses a Redis lock. Idempotent.
Tests (all with signWebhookPayload from lib/testing/stripe-fixtures.ts and fixtures in tests/fixtures/stripe/*.json):
- tests/integration/billing/webhook.test.ts:
  a. bad signature 400; missing secret 500.
  b. checkout.session.completed provisions company + owner + licence + template exactly once; the same event delivered twice → one company; two DIFFERENT events for the same intent → one company.
  c. out-of-order: subscription.updated(active) at t2 processed before subscription.created(trialing) at t1 → final status active (t1 ignored as stale).
  d. payment_failed → past_due with graceEndsAt = now+gracePeriodDays; cron after grace → suspended; then invoice.paid → active and company reactivated.
  e. trial end: trialing → (invoice.paid) active; trialing → (payment_failed) past_due.
  f. upgrade: subscription.updated with an extra addon item → addonModuleKeys updated → entitlement enables the module; downgrade removes it (data kept).
  g. monthly vs annual: interval stored; invoice.upcoming sends email only for annual.
  h. deleted → cancelled; CRM routes 403; data still in DB.
  i. events never touch Stripe Connect records (StripeConnect/Payment collections unchanged) and the existing /api/stripe/webhook still handles invoice payments (regression).
- tests/unit/billing/webhook-handlers.test.ts: status mapping table, price-metadata → module key mapping.
Run: npm run test:unit && npm run test:int && npm run test:security.
```

### B5: Company billing APIs (Customer Portal, in-app add-on change)

```
Implement M11/B5. Routes under /api/billing/* use authorizeCompanyRoute({ moduleKey: "settings", action: "manage" }) BUT must remain reachable when the licence is suspended/past_due (add an explicit allowBillingWhenSuspended option to the authorizer; only these routes use it).
1. GET /api/billing/subscription → licence summary: plan (name, interval, price), addons, status, trialEndsAt, currentPeriodEnd, cancelAtPeriodEnd, graceEndsAt, latest invoices (from Stripe: stripe.invoices.list({ customer, limit: 12 }) mapped to { number, date, totalCents, taxCents, status, hostedInvoiceUrl, invoicePdf }). Totals show VAT separately (tax amounts from Stripe invoices).
2. POST /api/billing/portal → stripe.billingPortal.sessions.create({ customer, return_url: `${NEXT_PUBLIC_APP_URL}/settings/billing` }) → { url }. The Customer Portal configuration (payment method update, invoice history, cancel at period end, plan switching between purchasable prices) is created by a one-off script scripts/billing/configure-portal.ts (idempotent: finds config by metadata roby_portal "v1").
3. GET /api/billing/addons → add-ons available to THIS company (public + company_specific allowed for it; private excluded), with prices for the current interval, marking which are active.
4. POST /api/billing/addons { add: string[], remove: string[] } → validates availability, then stripe.subscriptions.update with items added/removed (deleted: true), proration_behavior "create_prorations", idempotency key; returns 202. The licence is updated by the webhook (single source of truth), and the UI polls GET /api/billing/subscription. Not allowed while trialing without payment method → 409 with a portal hint. Not allowed for source manual/comp → 409.
5. Manual/comp companies (pilots) get { source: "manual"|"comp" } and no Stripe calls.
Tests:
- tests/api/billing/billing.spec.ts: 401; non-admin roles 403; Beta cannot affect Alpha (ids never come from the client anyway: assert); suspended company admin can still call /api/billing/subscription and /portal but gets 403 on /api/projects; add private addon → 400; manual source → 409.
- tests/integration/billing/addons.test.ts: subscriptions.update called with correct items and proration (fake), idempotency key stable for the same request id.
Run: npm run test:api && npm run test:int && npm run test:security.
```

### B6: Super Admin commercial controls

```
Implement M11/B6. Extend the M09 admin APIs (do not create parallel ones):
1. /api/admin/plans (POST/PATCH): accept monthly/yearly amounts (cents, ≥ 0, max 1_000_000), trialDays (0–90), included module keys (must exist), visibility public|private|company_specific + allowedCompanyIds, isPurchasable, sortOrder, highlight. Validation in validators/admin-billing.schema.ts. After save → syncPlan.
2. /api/admin/modules (PATCH): addonPricing monthly/yearly (null allowed), visibility + allowedCompanyIds. After save → syncModule.
3. /api/admin/billing/settings (GET/PATCH): BillingSettings (gracePeriodDays, trialRequiresPaymentMethod, automaticTax, collectTaxId, allowSelfServiceSignup).
4. /api/admin/subscriptions (extend): list with filters (status, source, plan, interval, search by company name), detail with statusHistory and StripeEvent log for that company, actions:
   - POST …/[companyId]/comp { planKey, addonModuleKeys, until?: Date, reason } → source "comp", status active, no Stripe.
   - POST …/[companyId]/suspend { reason } / …/reactivate { reason } → admin transitions (state machine), audit logged. For Stripe-sourced licences, reactivation when the Stripe subscription is not active → 409 with explanation.
   - POST …/[companyId]/resync → re-fetch the Stripe subscription and apply.
5. Every admin change writes an AuditLog entry with old → new values (buildFieldDiff).
Tests: tests/api/admin/billing-admin.spec.ts (validation 400s, CRM cookie 401/403, comp licence enables modules immediately, suspend → CRM 403, reactivate → 200, resync uses fake); tests/integration/billing/admin-price-change.test.ts (change monthly price → new Stripe price, existing subscriber unchanged until migrate-prices applied).
Run: npm run test:api && npm run test:int.
```

## 6. Frontend steps

### F1: Public `/register` flow (roby.lu)

```
Implement M11/F1. Pages app/register/page.tsx and app/register/success/page.tsx (public, no CRM shell; reuse the visual style of app/(auth)/* pages and components/ui/*). Data from GET /api/public/plans via a SWR hook hooks/usePublicPlans.ts.
Steps (one page, stepper with 4 steps, state in the URL query so refresh/back works):
1. Package: plan cards (name, included modules list, monthly/yearly price, trial badge "14 days free" when trialDays > 0, "Most popular" when highlight). Monthly/Annual toggle (data-testid="register-interval-toggle") shows the yearly saving %. Prices shown "excl. VAT" with a note that VAT is calculated at checkout based on country/VAT number. data-testid="register-plan-<key>".
2. Add-on modules: checkbox cards with price per interval; running total (data-testid="register-total").
3. Your company: companyName, ownerName, ownerEmail, industry (select from industries), country (default Luxembourg), optional VAT number, accept terms checkbox (link to terms), hidden honeypot field "website" (visually hidden, aria-hidden, tabIndex -1, autocomplete off), formStartedAt set on mount.
4. Review: summary of plan, add-ons, interval, trial, total excl. VAT; button "Continue to secure payment" (data-testid="register-checkout") → POST intent → window.location = checkoutUrl. Show 409 (email exists → link to /login), 429 (try later), 403 (signup closed → contact) errors inline.
When signupOpen is false: steps hidden, plans shown read-only with a "Contact us" CTA.
Success page: polls /api/public/signup/status every 2 s (max 60 s): pending → spinner "Setting up your workspace"; completed → "Check your email to set your password" (masked email); failed/expired → support message. data-testid="register-success-status".
Mobile 360px: plan cards stack, sticky bottom bar with total + next button, no horizontal scroll. Keyboard: full flow operable; focus moves to the step heading on step change.
i18n EN+FR under billing.register.*: title, steps.package|addons|company|review, monthly, yearly, saveYearly, trialBadge, mostPopular, perMonth, perYear, exclVat, vatNote, addonsTitle, total, companyName, ownerName, ownerEmail, industry, country, vatNumber, acceptTerms, continueToPayment, errors.emailExists|rateLimited|signupClosed|generic, success.pending|completed|failed, contactUs.
```

### F2: Company admin `/settings/billing`

```
Implement M11/F2. Page app/settings/billing/page.tsx inside the existing settings layout (app/settings/layout.tsx) with a sidebar/settings nav entry "Billing" visible only to administrators. Do NOT touch app/settings/stripe (that is Stripe Connect for receiving customer payments). Label them clearly: "Subscription & billing" vs "Online payments (Stripe Connect)".
Content (hooks/useBillingSubscription.ts):
- Status banner: trialing (days left), past_due (red, grace end date, "Update payment method" → portal), suspended (blocking message + pay button), cancelAtPeriodEnd (info), manual/comp ("Managed by ROBY. Contact support").
- Current plan card: plan, interval, price excl. VAT, next renewal date (currentPeriodEnd), included modules.
- Add-ons: list from /api/billing/addons with switches; changes go to a confirm dialog showing prorated note; submit → 202 → "Updating…" until the webhook updates the licence (poll).
- Invoices table: number, date, total, VAT, status badge, View/PDF links (open hostedInvoiceUrl/invoicePdf in new tab). Cards on mobile.
- Button "Manage payment method & invoices" (data-testid="billing-open-portal") → POST /api/billing/portal → redirect.
data-testids: billing-status-banner, billing-plan-card, billing-addon-switch-<key>, billing-addons-confirm, billing-invoices-table.
i18n EN+FR under billing.settings.*.
When the company is suspended, proxy/app routing must send the administrator to /settings/billing (other users see a "Subscription suspended, contact your administrator" page).
```

### F3: Super Admin commercial screens

```
Implement M11/F3 in the existing admin area (components/admin-sidebar.tsx, app/admin/*). Extend the M09 pages, don't duplicate them:
- /admin/plans: table + editor drawer (components/ui/sheet): name EN/FR, description, included modules (multi-select), monthly price €, yearly price € (with computed saving %), trial days, visibility (public/private/company-specific + company multi-select), purchasable switch, highlight, sort order. Sync status badge (synced/pending/error + error tooltip) and "Sync now" button. Price change shows a confirm dialog: "Existing subscribers keep their current price. You can migrate them later." data-testids admin-plan-*.
- /admin/modules: add-on prices monthly/yearly (empty = not sold as add-on), visibility + companies, sync status.
- /admin/billing/settings (new page under admin): grace period days, trial requires payment method, automatic tax, collect VAT number, self-service signup open/closed (with confirm). data-testid admin-billing-settings-*.
- /admin/subscriptions: filters (status, source, plan, interval, search), table (company, plan, interval, status badge, source, renewal/trial end, MRR column computed: yearly/12), detail drawer with statusHistory timeline, Stripe events (type, date, status), actions: comp licence, suspend, reactivate, resync, "Migrate subscribers to new price" preview + apply.
- /admin: dashboard KPI cards (KpiCards): active subscriptions, trialing, past due, MRR (excl. VAT), new sign-ups last 30 days.
Mobile 360px usable (tables → cards). i18n EN+FR under admin.billing.*.
```

## 7. Test steps

| ID | Layer | What |
|---|---|---|
| T1 | Unit | licence state machine (100% branches), pricing adapter, signup schema + honeypot/timing, webhook status mapping, price metadata mapping, monthly vs yearly saving %, money formatting excl. VAT |
| T2 | Integration | catalog sync (create/idempotent/price change/archive/error/lock), signup intent → Checkout params snapshot, webhook provisioning (once, duplicates, out-of-order), past_due → grace → suspended → paid → active, trial end, upgrade/downgrade, cancel, entitlements per status, admin comp/suspend/reactivate, price migration, Connect regression unchanged |
| T3 | API | public plans (no private/Stripe ids leaked), signup intent (201/400/403/409/429), status polling, billing routes (401/403/409; reachable when suspended), admin billing routes (401/403/400/200) |
| T4 | Security | classify every new route: `/api/public/plans` public, `/api/public/signup/intent` public, `/api/public/signup/status` public-token, `/api/stripe/billing-webhook` webhook, `/api/cron/billing-grace` cron, `/api/billing/*` company, `/api/admin/billing/*` + subscriptions admin. Register params (`companyId` for admin subscription routes) in `id-params.ts`. Tests: unsigned/forged webhook 400; webhook secret of the **Connect** webhook rejected on the billing webhook and vice versa; signup intent cannot choose private/company-specific items; status endpoint doesn't leak ids/emails (masked); rate limits; no `sk_`/`whsec_` strings in any response or client bundle; company A admin cannot open company B's portal (customer resolved from session only) |
| T5 | E2E | `tests/e2e/billing/register.spec.ts` on **desktop-chrome, mobile-chrome (Pixel 7), mobile-safari (iPhone 14)**: full stepper, interval toggle changes prices, add-on total, validation errors, honeypot untouched, intercept the Checkout redirect (route mock returns to success URL), then simulate the signed `checkout.session.completed` webhook → success page shows "completed" → email in outbox → set-password link → login → dashboard shows the selected template and modules. `settings-billing.spec.ts`: banners for trialing/past_due/suspended (seeded states), add-on toggle flow with fake webhook, portal button calls API. `admin-billing.spec.ts`: create plan, change price (confirm dialog), set visibility company-specific, comp licence, suspend/reactivate, sync status error display |
| T6 | A11y | axe on `/register` (each step), `/register/success`, `/settings/billing`, `/admin/plans`, `/admin/subscriptions`, `/admin/billing/settings`: 0 serious/critical; keyboard-only completion of the register flow |
| T7 | Perf | budgets: `GET /api/public/plans` p95 ≤ 150 ms (cached), `POST /api/public/signup/intent` p95 ≤ 600 ms with Stripe fake, webhook processing p95 ≤ 500 ms (fake), `GET /api/billing/subscription` p95 ≤ 300 ms with invoices fake; `/register` LCP < 2.5 s on Pixel 7 emulation; register route JS < 250 kB gz |

Seed additions (`scripts/seed-test.ts`, extend only): 3 plans (starter/pro/business, public, purchasable, trials 0/14/14), 4 add-on modules (one private, one company-specific for Alpha), BillingSettings with signup open in test, licences: Alpha manual (unchanged), plus companies "Delta Trial" (stripe, trialing), "Epsilon PastDue" (stripe, past_due, grace in 2 days), "Zeta Suspended" (stripe, suspended), each with users per role.

## 8. Manual QA (Stripe **test mode**, staging)

Prereqs: platform Stripe account in test mode; Stripe CLI logged in; `STRIPE_SECRET_KEY=sk_test_…` (platform), `STRIPE_BILLING_WEBHOOK_SECRET` from the CLI.

```bash
stripe listen --forward-to https://<staging-host>/api/stripe/billing-webhook \
  --events checkout.session.completed,customer.subscription.created,customer.subscription.updated,customer.subscription.deleted,customer.subscription.trial_will_end,invoice.paid,invoice.payment_failed,invoice.upcoming
npx tsx scripts/billing/configure-portal.ts
```

- [ ] Super Admin: create plans Starter/Pro/Business with monthly + yearly prices, trial 14 days on Pro; add-on prices on 2 modules; make one module private and one company-specific. Click "Sync now": all **synced**; check Products/Prices in the Stripe dashboard (lookup keys `roby_plan_pro_month_v1`…).
- [ ] Open signup in billing settings. `/register` on a phone: choose Pro yearly + 1 add-on, enter a Luxembourg company with VAT number `LU12345613` (test), pay with **4242 4242 4242 4242** → success page → email → set password → logged in, template applied, modules match, `/settings/billing` shows trialing and the renewal date.
- [ ] Repeat with **4000 0027 6000 3184** (3D Secure): complete the challenge → provisioned.
- [ ] Repeat with **4000 0000 0000 0341** (card attaches, charges fail): after trial end (use `stripe subscriptions update <sub> --trial-end now`) → invoice.payment_failed → licence past_due, banner + email; run the grace cron after setting gracePeriodDays to 0 → suspended: CRM pages blocked, admin redirected to billing; update card in the portal to 4242 → pay invoice → active again.
- [ ] VAT: Stripe Checkout and invoices show Luxembourg VAT for a LU customer without a VAT ID; reverse-charge note for an EU (e.g. FR/BE) customer with a valid VAT ID (requires Stripe Tax registrations configured; note results).
- [ ] Add an add-on from `/settings/billing` → proration line on the next invoice; module appears within seconds (webhook). Remove it → module hidden, data kept.
- [ ] Change Pro monthly price in Super Admin → new Stripe price, old archived; existing subscription still on the old price; "Migrate subscribers" preview lists it.
- [ ] Cancel in the Customer Portal (at period end) → banner "ends on …"; `stripe subscriptions cancel <sub>` → cancelled, modules off, data still there for Super Admin.
- [ ] Replay an event from the Stripe dashboard → no duplicate company/changes (StripeEvent shows duplicate).
- [ ] Pilot companies (manual source): unaffected; no Stripe calls; still fully working.
- [ ] Existing invoice payments via Stripe Connect still work (pay a test invoice through the public pay link).

## 9. Pitfalls

- **Two Stripe worlds:** Billing uses the platform key and `/api/stripe/billing-webhook` + `STRIPE_BILLING_WEBHOOK_SECRET`. Connect stays on `/api/stripe/webhook` + `STRIPE_WEBHOOK_SECRET`. Never pass `stripeAccount`. Never reuse `StripeConnect`/`Payment` models for subscriptions.
- Stripe **Prices are immutable**: never "update the amount"; create a new price, archive the old one.
- Webhooks arrive **out of order and more than once**: idempotency via `StripeEvent`, re-fetch the subscription, compare `event.created` with `lastStripeEventAt`.
- Read the webhook body with `req.text()` (raw); parsing JSON first breaks the signature check.
- The licence is updated **only by webhooks** (single source of truth). API calls that change subscriptions return 202 and the UI polls.
- Never store passwords in `SignupIntent`; the owner sets a password through the emailed single-use link.
- Suspended companies must still reach billing; otherwise they can never pay and recover.
- Manual/comp licences (the 4 pilots) must keep working with zero Stripe involvement.
- Stripe Tax requires tax registrations in the Stripe dashboard (Luxembourg + OSS). That configuration is the client's/accountant's responsibility. Document it, don't hard-code VAT rates.
- `lib/stripe.ts` throws at import without `STRIPE_SECRET_KEY`. Test setup must set a dummy `sk_test_…` and use the Stripe fake. No test may call the real Stripe API.
- Promotion codes, coupons and referrals: fields exist, `allowPromotionCodes` stays false, **no UI**. Don't build them.

## 10. New env vars (add to `.env.example` with comments)

- `STRIPE_BILLING_WEBHOOK_SECRET`: signing secret of the platform billing webhook endpoint (separate from `STRIPE_WEBHOOK_SECRET`).
- `BILLING_PORTAL_CONFIGURATION_ID`: optional; set by `scripts/billing/configure-portal.ts` output if you prefer pinning a config.
- `SIGNUP_RATE_LIMIT_PER_IP_HOUR` (default 5), `SIGNUP_RATE_LIMIT_PER_EMAIL_DAY` (default 3).
- Add the cron to `vercel.json`: `{ "path": "/api/cron/billing-grace", "schedule": "0 * * * *" }`.

## 11. Gate

01-TESTING-STRATEGY.md §8, all green, plus the Stripe test-mode manual QA above completed with screenshots (Checkout, Stripe dashboard products/prices, `/settings/billing` states, Super Admin subscriptions). Production go-live: switch to live keys, create the live webhook endpoint, run `configure-portal.ts` and "Sync now" in live mode, then open self-service signup in BillingSettings. Tag `m11-done` and `v1.1.0`.
