# Testing Guide: M06 Materials & supplier orders, photos, project communication

Written for whoever runs the M06 manual QA: Khaled on **staging**, with one iPhone and one Android phone, plus your own
mailbox to play the supplier and the customer. Plan about 45 minutes.
Automation already covers every screen, role, permission, money rule, quota and API of M06 (see §5). This guide only
covers what automation cannot prove:
- real iPhone photos (HEIC) and GPS data;
- a real purchase-order email with its PDF in a real mailbox;
- the external participant link on a real phone;
- a real voice message and its AI transcript;
- push notifications on a real phone.

> **Safety:** use staging only. Never production. The staging database must not hold real customer data.

---

## 1. Staging setup (once, before the checks)

1. **Worker.** Photos are processed (thumbnails, EXIF removal, HEIC conversion) and voice messages transcribed by
   `npm run worker:project-media`. Either:
   - run it next to the app (PM2 `roby-worker-project-media` or docker-compose `worker-project-media`) with the same
     `VALKEY_URL`, `MONGO_URI` and storage settings as the app, and `MEDIA_PROCESSING_MODE=queue`; or
   - set `MEDIA_PROCESSING_MODE=inline` on staging (processing then runs inside the app; fine for a small staging).
2. **Delivery-risk cron** (every 2 hours): add `delivery-risks` to the scheduler's `CRON_SCHEDULER_JOBS`
   (`docs/deployment/DEPLOYMENT.md` §3). You can also call it by hand:
   `curl -H "Authorization: Bearer $CRON_SECRET" https://<staging>/api/cron/delivery-risks`.
3. **Email:** staging SMTP must deliver real emails (purchase orders, external invitations).
4. **Transcription (optional check 10):** `OPENAI_API_KEY` set on staging, `VOICE_PROVIDER=openai`.
5. **Push:** the M05 setup (VAPID keys) must already be done (TESTING-GUIDE-M05 §1.1).
6. **Company:** the test company has the **construction** module on (Super Admin → company → Feature access).

## 2. Logins
Use the staging company's accounts. You need at least: an **administrator**, two **managers** (A and B), a
**technician** with the app installed on the iPhone (TESTING-GUIDE-M05), and the **Super Admin**.
For automated test data, the seed logins are `<role>@alpha.test` / `Test1234!` and `admin@roby.test` / `Admin1234!`
(test servers only, never staging).

## 3. Checks (tick each line; note the result next to it)

1. [ ] **iPhone HEIC photo.** Technician on the iPhone → project → **Photos** → **Take a photo** (camera opens) →
   phase *Before* → Upload. Within about 10 s the thumbnail appears. Open it → **Download original**: the file is the
   original HEIC with the same size as on the phone.
2. [ ] **GPS kept off by default.** Take a photo outdoors with location on. On a computer, open the *display* image
   (lightbox, right-click → open image) in an EXIF viewer: **no GPS, no camera data**. The original keeps them (it is
   never modified). Then, if you want to test the option, ask ROBY to switch `media.keepGps` on: a new photo now
   stores the location (managers only see it through the API; it is not shown on screen).
3. [ ] **Requirements → purchase orders.** Manager A → project → **Materials** → add 2 requirements (one material
   with a default supplier, one without) → **Reserve** → **Create purchase orders for shortages**: one draft per
   supplier; the material without supplier is listed as a warning.
4. [ ] **Approval rule.** Manager A submits the draft → Manager A **cannot** approve (button disabled with the
   reason). Manager B (or the administrator) approves.
5. [ ] **Real PO email.** **Send** → recipient = your own address. The email arrives with the PDF attached: number
   `BC-YYYY-NNN`, lines, totals, delivery address. French or English per the company language.
6. [ ] **Receiving + push.** **Receive** part of the order, then the rest. Stock on hand increases (Materials page);
   the requirement becomes **Available**; the project **supervisor's phone receives a push** "Materials available".
7. [ ] **Delivery risk once.** Create and send another PO with an expected date in the past → run the cron (or wait
   2 h) → one "Delivery risk" alert appears for the managers. Run the cron again → **no second alert**.
8. [ ] **No prices for technicians.** Log in as the technician: no prices anywhere (Materials page, project Materials
   tab); the Purchase orders menu is not shown.
9. [ ] **External link on a phone.** Manager → project → **Messages** → **Participants** → invite yourself (another
   email) and add yourself to an external conversation. Open the email link in a **private window on a phone**:
   only the external conversation is visible; post a reply; the manager sees it. Revoke → the link shows a neutral
   "link not valid" page.
10. [ ] **Voice message (paid option).** The voice button is **not visible**. Super Admin → company → **Options &
    quotas** → switch on *Voice messages* and *AI voice-to-text*, set voice and transcription minutes (e.g. 30) →
    Save. On the phone, record a 10 s message → it plays; the transcript appears after a moment; the company's
    **Settings → Usage** card shows the minutes used. Switch the options off again afterwards.

## 4. If something fails
Note the step, the account, the phone model and the time; take a screenshot; send them to the developer. Do not
retry on production.

## 5. What automation already proves (no need to test by hand)
- Every M06 route: 401/403 per role, construction off, validation, other company's ids, money hidden for technicians
  and standard users, quotas (402), invalid purchase-order transitions (409) — `tests/api/m06/*`, `tests/security/m06-*.ts`.
- Stock ledger maths, 30 concurrent reservations on 10 units, caches equal the ledger, idempotency; purchase-order
  state machine; shortage maths; delivery-risk idempotency — `tests/unit/materials`, `tests/integration/{materials,purchase-orders}`.
- Photo processing (HEIC, GPS strip/keep, original untouched, thumbnail size), timeline order and paging — `tests/integration/{media,timeline}`.
- External link isolation, revoked/expired links, rate limits, digest emails, transcription with a mock — `tests/integration/chat`, `tests/security/m06-chat-security.spec.ts`.
- The four end-to-end journeys on desktop Chrome, Android Chrome and iPhone Safari, and accessibility (0 serious
  issues) on every M06 page — `tests/e2e/m06/*`, `tests/a11y/m06-*`.
