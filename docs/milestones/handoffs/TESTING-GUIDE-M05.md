# Testing Guide: M05 Planning, employees & absences, checklists, reminders, PWA & push

Written for whoever runs the M05 manual QA: Khaled on **staging** (push and phone install only work on a real HTTPS
domain), with one Android phone and one iPhone. Plan about 45 minutes.
Automation already covers every screen, role, permission and API of M05 (see §5). This guide only covers
what automation cannot prove:
- installing the app on real phones;
- real push notifications arriving;
- a real email in French;
- the camera of a real phone;
- comfort on site.

> **Safety:** use staging only. Never production. The staging database must not hold real customer data.

---

## 1. Staging setup (once, before the checks)

### 1.1 Web Push keys (VAPID)
1. In the repository, run `npx tsx scripts/generate-vapid-keys.ts`. It prints three lines.
2. Put them in the **staging** environment variables:
   - `NEXT_PUBLIC_VAPID_PUBLIC_KEY`
   - `VAPID_PRIVATE_KEY` (secret)
   - `VAPID_SUBJECT` (e.g. `mailto:support@roby.lu`)
3. Do **not** set `PUSH_TRANSPORT`. It must stay empty outside tests, otherwise pushes go to a test outbox instead of phones.
4. Do not set `NEXT_PUBLIC_ENABLE_SW` either. When it is empty, production builds register the service worker automatically.
5. Generate one key pair **per environment**: staging and production each get their own. Changing a pair later makes every phone re-enable notifications.
6. Redeploy after setting them: the public key is built into the pages.

### 1.2 The 5-minute reminder cron
Site reminders are sent by `GET /api/cron/construction-reminders`, which must run **every 5 minutes** with the
`CRON_SECRET` (header `Authorization: Bearer <CRON_SECRET>`). Choose one option:
- **Vercel Pro:** add the 5-minute cron (see `docs/deployment/DEPLOYMENT.md`). The Hobby plan only allows daily crons.
- **EC2 / any Node host:** the PM2 scheduler `cron/reminders-scheduler.js` already calls it every 5 minutes. Set
  `CRON_TARGET_URL` to the staging URL and `CRON_SECRET` to the same value as the app.
- Check it runs. In the server logs you should see a 200 from `/api/cron/construction-reminders` every 5 minutes.
  You can also call it once by hand:
  `curl -H "Authorization: Bearer $CRON_SECRET" https://<staging>/api/cron/construction-reminders`
  → `{"success":true,"totals":{…}}`.

### 1.3 Other settings
- SMTP must be configured on staging so the email reminder can be checked.
- SMS stays off (no provider is set; it is a paid option enabled per company by ROBY).
- The company used for QA must have the **construction** module on (Super admin → company → modules).

## 2. Logins

Use staging accounts of one construction company:

| Role | Use for |
|---|---|
| Administrator | settings (site reminders, checklist templates) |
| Manager | planning, approving absences |
| Technician (with your phone number) | the phone checks: /field, checklist, holiday request |

Super admin: `/admin/login`. Create the technician with a real email address you can read, and **locale FR** for check 4.

## 3. What to have ready
- An **Android phone** with Chrome.
- An **iPhone** on **iOS 16.4 or later**. Web push on iPhone only works for an app installed on the home screen.
- Both phones on mobile data or Wi-Fi, able to open the staging URL.
- A desktop browser for the manager.

---

## 4. Checks (tick each one)

### ✅ 1. Install on Android
1. On the Android phone, open the staging URL in Chrome and log in as the technician.
   - Expected: you land on **My day** (`/field`).
2. Tap **Install ROBY HUB** (the install card on /field), or use Chrome's menu → *Install app*.
   - Expected: a ROBY icon on the home screen. Opening it shows the app full screen (no address bar).
3. In the installed app, tap **Enable notifications** → **Allow**.
   - Expected: the card says notifications are on.

### ✅ 2. Install on iPhone
1. In Safari, open the staging URL and log in as the technician.
   - Expected: /field shows "Install ROBY HUB to get notifications" with the steps "Share → Add to Home Screen" (no enable button yet: iOS requires the install first).
2. Tap **Share** → **Add to Home Screen** → **Add**.
3. Open ROBY from the home screen, log in again if asked, then tap **Enable notifications** → **Allow**.
   - Expected: the card says notifications are on.
4. Profile → **Send test notification**.
   - Expected: a "Test notification" banner arrives on **both** phones within a few seconds.
   - Tapping the banner opens the app.

### ✅ 3. A real site reminder arrives (push)
1. As the administrator, open Settings → **Reminders (sites)**. For "Assignment start", keep the offset **1 h** and the channels **push + email**, then save.
2. As the manager, open **Planning**. Assign the technician to an active site **today**, with a start time **about 70 minutes from now**.
3. Wait about 10–15 minutes. The reminder is due 60 minutes before start, and the cron runs every 5 minutes.
   - Expected: on both phones, a push "Site start at HH:MM: PRJ-…" ("Début de chantier à HH:MM : PRJ-…" in French) arrives, and tapping it opens **My day**.
   - Expected: the bell in the app shows the same reminder.

### ✅ 4. Email reminder in French
1. The technician's account language is **FR**.
2. Check the technician's mailbox for the reminder from check 3.
   - Expected: the email is in French, with the site, the start time and a button to open the app.

### ✅ 5. Checklist with the phone camera, on site
1. On a phone, as the technician: My day → today's site → **Checklist**.
2. Confirm items with the big tick boxes, including with work gloves if you have them.
   - Expected: every box is easy to hit and none is hit by mistake.
3. On one item tap **Add photo** → the camera opens → take a photo.
   - Expected: "Photo added." and a link to view it.
4. Confirm every required item → **Complete checklist**.
   - Expected: the checklist is completed and becomes read-only.
   - Expected: the manager's bell shows "Checklist completed".

### ✅ 6. Holiday request → approval → push
1. On a phone, as the technician: **Absences** → **New request** → Holiday, two days next month → submit.
   - Expected: the request shows as *Pending*.
2. On desktop, as the manager: **Absences** → **Team requests** → **Approve**.
   - Expected: if the technician was planned on those days, a list of affected sites appears.
3. On the phone:
   - Expected: a push "Absence request approved" and the bell entry "Your absence request was reviewed"; the request shows **Approved**.
4. On desktop: Planning → People, on those days.
   - Expected: the technician shows **Absent** (Holiday).

### ✅ 7. Offline banner
1. On a phone in the installed app, switch on airplane mode.
   - Expected: the banner "You are offline. Changes can't be saved." and the buttons are disabled.
2. Switch airplane mode off.
   - Expected: the banner disappears.

### ✅ 8. No prices for the technician
1. As the technician, check My day, the checklist and Planning on the phone.
   - Expected: no amount in € anywhere.
   - Automation already scans every API answer of `/api/me/work*` and the planning for money fields. This is a visual double-check.

---

## 5. What the automated suites already prove (for reference)

Gate on the final M05 commit (see `HANDOFF-M05.md` §4 for the raw lines):
- **Unit 2129, integration 768.** These cover:
  - planning maths (daylight-saving weekends, half days, month boundaries);
  - reminder send times and dedupe;
  - the dispatcher: two or three concurrent runs never send twice, retries, locks;
  - the absence state machine;
  - checklist completion under concurrency;
  - index usage of every M05 query;
  - company A's data never reaches company B;
  - English/French message parity.
- **API 481, security 932.** These cover:
  - every M05 route × every role;
  - missing feature, bad input and another company's ids;
  - push subscriptions can't be taken over;
  - forged fields are ignored (e.g. a technician sending `status: "approved"`).
- **E2E:** 280 passed / 26 skipped, on desktop Chrome, Pixel 7 and iPhone 14 (WebKit):
  - **Manager on desktop:** plans a person by drag and drop, approves an absence and sees the conflict, then planning shows them *Absent*.
  - **Technician on both phones:** logs in to /field, completes the 13-item checklist with a photo, requests a holiday, the manager approves it, and the technician sees *Approved* plus the notification.
  - **PWA:** manifest, service worker registration, enable notifications, test push, and the 60-minute reminder push from the dispatcher.
- **Accessibility:** 130 passed. 0 serious/critical on every new page at 1440 px and 360 px; assignment works with the keyboard only.
- **Performance** (300 projects, 60 people, 3,000 assignments):
  - month planning: 259 ms p95 uncached, 24 ms cached;
  - My day API: 49 ms p95;
  - 500 reminders dispatched in 1.4 s;
  - /field shows its content in 0.33 s on a Pixel 7 with a 4× slower CPU.

## 6. Reporting

For each check write ✅ or ❌. For ❌, add:
- the phone model and OS version;
- what you did;
- what you saw;
- a screenshot.

Paste the list into `HANDOFF-M05.md` §8 (or send it to the developer).
