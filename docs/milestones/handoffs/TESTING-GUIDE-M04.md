# Testing Guide: M04 Tender (BOQ) → Quotation → Project

Written for whoever runs the M04 manual QA: the developer locally, then Khaled on staging once M04 is deployed there.
Plan about 75 minutes. Every check below matches one line of the M04 manual QA checklist (`M04-tender-to-quote-to-project.md` §8).

> **Safety:** everything here runs on a throw-away in-memory database. Nothing real is touched, and all data is lost when you stop the app.

---

## 1. Start the app

1. Open a terminal in the repository folder.
2. Run `npm install` if you haven't since the last pull.
3. Run `PW_DEV=1 npx tsx tests/setup/test-server.ts`.
4. Wait for `[test-server] in-memory MongoDB ready and seeded`, then the Next.js "Ready" line. The first start takes 1–2 minutes, and the first visit to each page compiles it (a few seconds).
5. Open **http://localhost:3100** in Chrome.
6. **Emails** are not sent; they are captured. To read them, open **http://localhost:3100/api/__test__/outbox** (test server only, no login needed). The newest email is last.
7. **Extraction runs inside the app** locally (`TENDER_EXTRACTION_MODE=inline`), so no worker is needed. In production it runs in `npm run worker:tenders` (BullMQ).
8. **The AI step is mocked locally** (`AI_MOCK=1`). XLSX, CSV and PDFs with a text layer never need it. Scans and photos use French OCR (`fra.traineddata`) without AI. A Word file or a scan that triggers the AI step locally gets the mock answer. The validator refuses that answer, so the lines it touched are flagged "text differs" (M04-D16). That is the guard working, not a bug. To test the real AI, use staging with `OPENAI_API_KEY` set.
9. To stop, press `Ctrl+C`. To start again from clean data, run step 3 again.

**Language:** the header has a language button (it shows **FR** while the UI is English, and **EN** while it is French). The choice is saved per user. In French a work item is an "ouvrage" and a tender is an "appel d'offres".

## 2. Logins (seeded by `scripts/seed-test.ts`)

| Who | Where | Email | Password |
|---|---|---|---|
| CRM users, company **Alpha Bâtiment** (construction module **on**) | http://localhost:3100/login | `<role>@alpha.test` | `Test1234!` |
| CRM users, company **Beta Services** (construction module **off**) | http://localhost:3100/login | `<role>@beta.test` | `Test1234!` |
| Super admin | http://localhost:3100/admin/login | `admin@roby.test` | `Admin1234!` |

- `<role>` is one of `administrator`, `manager`, `standard_user`, `secretary`, `technician`, `read_only`. The external accountant (`external_accountant@alpha.test`) logs in at http://localhost:3100/accountant-portal/login and has no tender access.
- **Who sees what in M04:**
  - **Tenders:** the administrator and manager can import and validate. The secretary and the read-only user can only view. The standard user and the technician have no access. Beta has the construction module off, so nobody there sees **Tenders**.
  - **Prices on work items:** only roles with project financials (administrator, manager) see them.
- **What M04 already seeded in Alpha:**
  - **Tender** "Seed DPGF" in *Review*: a 6-line CSV for "Alpha Bâtiment Client 1" (2 sections, 3 items, 1 note).
  - **Quote DEV-2026-005**: *accepted and signed*, structured (sections, units, decimal quantities, a subtotal), total 5 953,50 € excl. VAT.
  - **Project PRJ-2026-004** "Alpha Bâtiment Résidence Les Tilleuls", created from that quote: *planned*, manager = the manager, team = the technician, 6 work items.
- **Tip:** use a private window for the second user so you don't have to log out each time.

## 3. Test files you need

- **Two real public French tenders:** one DPGF in **XLSX** and one DQE in **PDF** (with a text layer). Public procurement sites (e.g. marches-publics.gouv.fr, BOAMP, a regional platform) publish them in the "DCE" files. The reference layout is https://www.thermexcel.com/french/program/log_dev2.htm.
- **The client's screenshots** (PNG/JPEG), if you have them.
- **A printed BOQ page** to photograph with a phone (check 3).
- If you have nothing at hand, the repository fixtures work too. They are in `tests/fixtures/tenders/`:
  - `dpgf-gros-oeuvre.xlsx` (125 lines);
  - `dqe-etancheite.pdf` (26 lines, text layer);
  - `cctp-scan.pdf` (a scan, OCR);
  - `photo-boq.png` (a phone photo, OCR);
  - `bordereau.docx` (Word).
  - Each has its expected lines in `<file>.expected.json`.

---

## 4. Checks (tick each one)

### ✅ 1. Import 2 real public tenders (one DPGF xlsx, one DQE pdf) + the client screenshots

1. Log in as `administrator@alpha.test`. In the sidebar, click **Tenders**.
   - Expected: the seeded "Seed DPGF" is listed with the status *Review*.
2. Click **Import a tender**. Drop the **XLSX** file (or click **choose a file**). Give it a title, pick a client (e.g. "Alpha Bâtiment Client 1") and click **Import**.
   - Expected: an upload progress bar, then the toast "Tender imported: the extraction has started." You land on the review page. The status goes *Queued* → *Extracting* (with a percentage) → *Review* without a reload.
3. Back on **Tenders**, import the **PDF**, then each **screenshot**.
   - Expected: every file reaches *Review*. A scan or screenshot takes a few seconds per page (OCR).
4. Refused cases:
   - a `.txt` or `.zip` file is refused at once ("Use a PDF, Excel, CSV, Word, JPEG, PNG, HEIC or WebP file."), before any upload;
   - a file over 30 MB is refused;
   - importing the same file twice is accepted with the notice "This file was already imported once. A new tender was created anyway."
5. In a private window, log in as `technician@alpha.test`, then as `standard_user@alpha.test`, then as `administrator@beta.test`.
   - Expected: no **Tenders** entry in either sidebar. Typing `/tenders` in the address bar sends you back to your start page.

### ✅ 2. For each import, compare the first 40 lines with the original, line by line

1. Open each imported tender (**Review**). On a desktop the original is on the right and the lines on the left. On a phone, use the **Lines / Original** tabs.
2. For the **first 40 lines**, compare with the original: **same order, same numbering (1, 1.1, 1.1.1…), same text, same unit, same quantity**.
   - Each line shows its kind (section, item, note); lines are indented by their level under their section.
   - Notes (unnumbered text) are kept in place.
3. On any line, open its **⋯** menu → **View in original**.
   - Expected: the original scrolls to that line and highlights it (the PDF page box, the spreadsheet cell, the Word paragraph).
4. Lines the app is not sure about carry an issue badge (e.g. "Quantity unreadable", "Unknown unit", "Numbering gap", "Low scan quality"). The counter at the top shows "… items · … sections · … to check".
5. Edit one quantity: type `10,5` (or `10.5`).
   - Expected: the save indicator turns to **All changes saved** about 1.5 s later. A reload keeps 10,5.
6. Optional: log in as `secretary@alpha.test` and open the same tender. Expected: you can read it, but cannot edit or validate.
7. Write down any line that differs from the original without being flagged. **There should be none** ("nothing silently wrong").

### ✅ 3. Photograph a printed BOQ page with a phone: issues are flagged, nothing silently wrong

1. Find your computer's local IP address (e.g. `192.168.1.20`). On the phone (same Wi-Fi), open `http://<ip>:3100` and log in as the administrator.
   - If the phone cannot reach it, use Chrome DevTools device mode on the computer and import `tests/fixtures/tenders/photo-boq.png` instead.
2. **Tenders** → **Import a tender** → **Take a photo** → photograph the printed page → **Import**.
3. When it reaches *Review*, tick **Show only lines with issues**.
   - Expected: only the doubtful lines are listed ("Low scan quality", "Numbering gap", "Quantity unreadable"…).
4. Fix them (e.g. a misread number "4S" → "45"), then untick the filter.
   - Expected: fixed lines lose their issue.
5. Compare the rest of the lines with the paper. Anything wrong must be flagged.

### ✅ 4. Time it: upload → review → prices for 50 lines → quote sent

Start a stopwatch when you pick the file.
1. Import the XLSX (or the PDF). Review the lines, then click **Validate and create quote**. Check the VAT rate and the date, then click **Create the quote**.
   - Expected: "Quote DEV-2026-… created." You land on the quote as a *draft*. The tender now says "This tender was validated".
   - If items have no quantity, the button explains "… items have no quantity. Fill them in first."
2. Click **Edit**. Type the price of the first item, then press **Tab**: the cursor jumps to the next item's price, skipping sections and notes. Fill **50 prices** this way.
   - **Apply catalogue prices** fills the lines whose name matches a catalogue item exactly. It lists them first and applies nothing until you confirm.
3. Click **Save changes** (it returns to the quote list), open the quote again → **Send for signing** → enter your address → send.
4. Stop the stopwatch. Write down the minutes (the goal is minutes, not the 4 hours of manual work).

### ✅ 5. Quote PDF: sections and subtotals in the original order; legacy quote PDFs look unchanged

1. On the quote from check 4, click **Download PDF**.
   - Expected:
     - the lines appear in the original order, with the N° and unit columns;
     - sections are bold on a grey band; notes are full-width text rows;
     - each section ends with "Subtotal <n>";
     - totals match the screen.
2. Open an **old** quote (e.g. DEV-2026-001) and download its PDF.
   - Expected: exactly the M00 layout: no N° or unit column, no subtotal rows. Its editor also looks as before.
3. On the tender quote's page, **Source tender** opens the original file, unchanged.

### ✅ 6. Sign via the email link → Create project → work items match; Create project again opens the same project

1. Open the outbox (http://localhost:3100/api/__test__/outbox), find your quote's email and open its signing link in a **private window**.
   - Expected: "Complete the agreement". Sign, then click **Sign and complete quote**. Expected: "Quote signed successfully".
2. Back as the administrator, reload the quote.
   - Expected: status *Accepted*, and a **Create project** button.
3. Click **Create project**.
   - Expected: a panel prefilled with:
     - the name "<client> · DEV-…";
     - the status *Planned*;
     - the site address from the client.
4. Pick the manager as supervisor and tick the technician in the team. Click **Create project**.
   - Expected: "Project PRJ-2026-… created with … work items." You land on the project.
5. Open the **Work items** tab.
   - Expected: one row per quote line (subtotals excluded), in the same order, with the same numbering, units and quantities. The total equals the quote total excl. VAT.
6. Go back to the quote.
   - Expected: the button now reads **Open project** and opens the same project. No second project is created.
7. Optional: on a work item click **Instructions**, type a note and click **Save**. Expected: "Work item updated."

### ✅ 7. Technician: work items visible, no prices anywhere (including the network tab JSON)

1. In a private window, log in as `technician@alpha.test` → **Projects** → open the project from check 6 (or the seeded **PRJ-2026-004**).
2. Open the **Work items** tab.
   - Expected: descriptions, numbering, units, quantities and statuses are shown. There is **no price, no amount, no total and no "€" anywhere** on the page.
3. Open DevTools (`F12`) → **Network** → reload → click the `work-items` request → **Response**.
   - Expected: no `unitPriceExcludingTax`, `vatRate` or `contractAmountExcludingTax` key at all.
4. Open the **Documents** tab.
   - Expected: no "Submitted quote" entry, because the technician has no quote access.

### ✅ 8. Original tender downloadable from the project's Documents tab; file bytes identical (sha256)

1. As the administrator, open the project from check 6 → **Documents**.
   - Expected:
     - the original tender file with the **Original tender** badge;
     - above the documents, the **Submitted quote** entry "Quote DEV-…" (a link to the quote).
2. Download the original tender.
3. In a terminal, compare the two fingerprints:
   ```bash
   shasum -a 256 ~/Downloads/<downloaded file> "<the file you imported>"
   ```
   - Expected: the two hashes are identical.
   - On Windows: `certutil -hashfile <file> SHA256`.

---

## 5. What the automated suites already prove (for reference)

- **Unit:** 1395. **Integration:** 530.
  - **Tender accuracy table** (`npx vitest run tests/integration/tenders/accuracy.test.ts`):
    - XLSX 125/125, PDF text 26/26 and DOCX 14/14 exact;
    - the scanned PDF and the photo have 100 % of rows and quantities, with 0 silent errors.
- **API 362, security 826.**
- **E2E** (desktop, Pixel 7, iPhone 14), from the full run after T6: 266 passed / 19 skipped. The skips are:
  - 3× KI-003;
  - desktop-only flows that save shared settings or per-user tokens;
  - mobile-only checks (including the photo journey).
- **Accessibility:** 91 passed (axe: 0 serious/critical on /tenders, the review screen, the structured quote editor and detail, the Work items tab and the Create project panel, at 1440 px and 360 px).
- **Performance** (perf dataset):
  - every route is within budget, including:
    - the tender list;
    - the 2,000-row tender detail (p95 ~190 ms, 52 KB gzip);
    - 500 work items (p95 ~96 ms);
    - the import enqueue (p95 ~49 ms).
  - The review page with 2,000 rows draws its lines in ~0.4 s on a Pixel 7 with a 4× slower CPU, and scrolls with no long tasks.
- The E2E suite already runs:
  - the XLSX journey (import → review → 10,5 → validate → 3 prices with Tab → send → sign → create project → 121 work items);
  - the photo journey on phones;
  - the technician "no €" check.
- The manual pass checks what automation can't judge: real public tenders, your own phone photo, timing, the PDF look, French wording and comfort on a real phone.

## 6. Reporting

For each check write ✅ or ❌. For ❌, add what you did, what you saw, and a screenshot. Paste the list into `HANDOFF-M04.md` §8 (or send it to the developer). Note the minutes measured in check 4.
