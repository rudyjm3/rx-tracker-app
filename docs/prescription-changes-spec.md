# Prescription changes, dated history, and a slimmer missed-dose report

Status: agreed design, ready to build (revised 2026-12-03). Applies to both **rx-tracker-web** (owns the database migrations) and **rx-tracker-app** (this repo). The two clients share one Supabase database and keep their `lib/` code in sync by hand.

Three tracks, in the order they should be built:

| Track | What | Size |
|---|---|---|
| **R** | Slim "missed and skipped" section of the doctor report (counts plus date ranges per medication). Independent of everything else. | S |
| **1** | Dated discontinue and dated dose change; edit existing dates; dose-on-the-day in history and reports; affected-doses review; app calendar parity. | M |
| **2** | New-bottle dose changes: a question in the existing dose-change flow that starts a new, linked medication. | S–M |
| *3 (optional, later)* | Split-leftover helper; chain-aware history/trends. | |

---

## 1. Problem

A doctor changes a prescription and the app can't represent it faithfully:

- **Atomoxetine 10 mg to 18 mg, new bottle.** The 10 mg capsules can't make an 18 mg dose, so the leftover is unusable. The pickup was logged as an ordinary refill on the old record and mixed into the old count.
- **Methylphenidate stopped the same day.** "Discontinue Use" is stamped with the moment you tap it, so reports show it in use until then.
- **Risperidone 2 mg to 1 mg** (common case). The 2 mg tablets are cut in half until a 1 mg bottle is called in.
- **The doctor report's missed-dose list** is one row per dose with a single global cap, so it is long, and one noisy medication can hide the others.

Root cause for the first three: one pill count per medication record, where "1 unit" silently means whatever strength is set, and every change takes effect at the instant it is saved.

### What exists today (verified in code and schema)

| Area | Today |
|---|---|
| `set_medication_status(p_medication_id, p_active, p_event, p_reason, p_comment)` | Inserts `medication_status_events` with `event_at` defaulting to `now()`. No date parameter. |
| `update_prescribed_dose(...)` | Inserts `medication_dose_changes` with `changed_at` defaulting to `now()`. Does not touch `quantity_per_dose`. |
| `update_medication` (full Edit) | Also inserts a `medication_dose_changes` row when the strength changes (stamped now). |
| Discontinue reasons (app) | "End of regimen", "Side effects", "Doctor's orders", "Other". No "Dose change". |
| Linking between medication records | None. No indication/purpose field either. |
| Tables that point at `medication_id` | 13: schedule times, dose logs, postpones, refills, inventory transactions, side effects, dose changes, status events, group members, notes, standalone pain/mood logs, user notifications, low-supply dismissals. |
| Inventory | One counter, `medications.current_quantity`; "Adjust Quantity" and refill edit/delete exist. Refill rows have unused `started_using_at` / `carryover_quantity` columns. |
| `quantity_per_dose` | Numeric (fractions work) at three levels: `medications`, `medication_schedule_times` (non-group rows) and `medication_group_members` (group override). |
| Dose logs | Store only `medication_id`; history screens read the medication's **current** dose. |
| Calendar | **Web** replays status events (`wasActiveOnDate`, `historicallyActiveMedications` in `lib/calendar.ts`). **App** uses the current `active` flag only (documented simplification in `src/lib/calendar.ts`). |
| Reports | Replay status events, day granularity, local time. A discontinue event's own day counts as active (inclusive). |
| Missed-dose report section | App: `src/lib/export.ts` (`MISSED_DOSE_DISPLAY_CAP = 25`, `missedDoseDetail`, `missedDoseDetailTotal`), `src/lib/report-html.ts`, `src/components/export/report-summary.tsx`. Web: `components/export/ExportClient.tsx`, `DoctorVisitReportPdf.tsx`, `lib/dose-logs.ts` (`getMissedDoseLogsInRange`). One row per dose, missed and skipped mixed, newest first, 25 rows total, then "+ N additional (full list available in app)". |

## 2. Design decisions (agreed)

1. **The existing "Update prescribed dose" stays as is** for same-bottle changes.
2. **A new bottle or new strength starts a new medication record.** The existing dose-change flow asks one question; the new-bottle answer takes the user to the add-medication screen, pre-filled from the old record, and then ends the old record (dated, reason "Dose change") and links the two. No bulk "move everything" function.
3. **Leftover of the old strength stays on the old record.** Nothing special is built; "Adjust Quantity" already lets the user discard it.
4. **Dated discontinue is the foundation.** Because it can be backdated, the old record can be ended on the correct date after the fact, which also covers most "planned change" cases without future-dated machinery.
5. **The affected-doses review offers Keep, Mark skipped and Delete** (default Keep). Skipped and Delete carry the warning that they put pills back in the count.
6. **The missed-dose section of the doctor report shows only counts and date ranges** (Track R).
7. Trade-off accepted: one therapy can span two records, so adherence and trends are split between them until the optional combined view exists.

## 3. Goals and non-goals

Goals
1. Any dose change or discontinue can be recorded effective on a past date.
2. History shows the dose prescribed on the day, not today's.
3. A new-bottle dose change takes a few taps, ends the old record with a reason, and links the two.
4. A refill logged on a medication that has been replaced is questioned before it is saved.
5. The doctor report's missed/skipped section stays one or two lines per medication.

Non-goals
- Tracking several bottles with different strengths at once.
- Future-dated discontinue or dose changes (use the dated discontinue after the fact, or the existing `end_date` from Edit).
- Medical advice. The app records what the doctor directed and never suggests splitting.
- A separate "indication" field. The link between records carries the relationship.

---

## 4. Track R: slim missed and skipped section of the doctor report

### 4.1 What the report shows

Section title stays **Missed Dose Detail** (consider renaming to "Missed & Skipped Doses"). A compact table with one row per medication that has at least one missed or skipped dose in the period:

| Medication | Missed | Skipped |
|---|---|---|
| Methylphenidate ER 18 mg | 11 doses · Nov 1 – Nov 24 | 2 doses · Nov 8 – Nov 20 |
| Atomoxetine 18 mg | 2 doses · Nov 23 – Nov 24 | none |
| Sertraline 50 mg | none | 1 dose · Nov 9 |

Rules
- **Counts and range only.** Count of doses, then the first and last date of that status. No individual dates, no scheduled times. A single date shows as "1 dose · Nov 9". Missed and skipped are separate columns with their own count and range.
- **Only medications with a miss or skip appear.** Sorted by missed count (most first), then skipped count.
- **Short dates.** "Nov 24". The year appears only when the report period crosses a year boundary. (Web's `formatShortDate` includes the year, so this needs a compact formatter.)
- **Footer line.** "Counts and date ranges only. See the app for every dose." Replaces the old "+ N additional" note.
- The **global 25-row cap and `MISSED_DOSE_DISPLAY_CAP` are removed**: every medication has at most one row, so the section is bounded by the number of medications.
- The stat tiles ("Doses missed", "Doses skipped") and the adherence table are unchanged. They count only **adherence-eligible** medications (active, required, adherence tracking on: `eligibleSlots` in `src/lib/export.ts`).
- The summary uses the **same population as today's detail list**, which is wider: every active required medication, plus real missed/skipped logs for other medications in the report (adherence tracking off, discontinued, as-needed). Narrowing it would silently hide doses doctors see today, so it is kept.
- Because the populations differ, the summary counts equal the tiles only for adherence-eligible medications. When the section contains at least one medication outside that group, add a footer line: "Includes medications not counted in the adherence totals above."
- Empty state unchanged: "No missed or skipped doses for this period."

### 4.2 Implementation

- New pure helper `summarizeMissedDoses(rows)` in `lib/` (rows = medication, date, status). Returns `{ medication, missed: { count, first, last } | null, skipped: { count, first, last } | null }[]` sorted as above. Unit tests in web (`node --test lib/*.test.ts`); hand-copy to the app (no app test runner).
- **App:** in `src/lib/export.ts` replace `missedDoseDetail` / `missedDoseDetailTotal` on `ReportData` with `missedDoseSummary`, built from the existing uncapped `missedDoseDetailAll`; update the print/PDF renderer `src/lib/report-html.ts` and the on-screen preview `src/components/export/report-summary.tsx`.
- **Web:** in `components/export/ExportClient.tsx` build the summary from `missedDoseDetailAll` (already filtered to the selected medications) and pass it through; update `DoctorVisitReportPdf.tsx`. Check whether web's on-screen `ReportSummary.tsx` shows this section; if it does, update it too.
- No database change.

### 4.3 Acceptance

- A medication missed three times a day for a week shows as one row: "21 doses · first – last".
- A period with misses across ten medications is ten short rows, not 25+ dose rows.
- For adherence-eligible medications, the section's counts sum to the "Doses missed" and "Doses skipped" tiles (add a test using only eligible medications). A report that also contains an adherence-off, discontinued or as-needed medication with misses shows those rows too, with the footer note, and the section total may then exceed the tiles.
- A report period that crosses a year boundary shows the year on the dates.

---

## 5. Track 1: dated changes and the dose on the day

### 5.1 Dated discontinue / resume

Database (new migration in rx-tracker-web, e.g. `supabase/migrations/20261204000000_dated_status_and_dose_changes.sql`)

- Replace `set_medication_status` with a version that adds `p_event_at timestamptz default now()`.
  - **Postgres gotcha:** adding a parameter creates a second overload. `DROP FUNCTION set_medication_status(uuid, boolean, text, text, text)` first, create the new one, re-grant execute. Otherwise named-argument calls can become ambiguous.
  - Validation, with clear messages: not in the future (allow a few minutes of clock skew); not before the medication's `start_date` or its latest earlier status event.
- Discontinue field label **"Last day taking it"**, default today. Today stores `now()` (current behavior); a past date stores 23:59:59 local that day. Resume label **"First day taking it again"**, 00:00:00 local. Matches `medication-days.ts`, where the event day counts as active.
- Add **"Dose change"** to the discontinue reasons on both clients.
- Clients: a `DateField` in `StatusChangeSheet` (app: `src/app/(tabs)/medications/[id].tsx`; web: `DiscontinueModal.tsx`, `ResumeModal.tsx`); also reachable from the medications list action sheet. `deactivateMedication` / `activateMedication` gain an optional `effectiveDate`.

### 5.2 Dated dose change (same record)

- Replace `update_prescribed_dose` with a version adding `p_changed_at timestamptz default now()` (same drop-and-recreate rule; same future-date and ordering validation).
- Field label **"Starts on"**, default today. Clients: web `UpdatePrescribedDoseModal`, app `UpdatePrescribedDoseSheet`.
- The full-Edit path keeps stamping `now()`; correct afterwards with 5.3.

### 5.3 Edit the date of an existing change

- New RPCs `update_dose_change_date(p_change_id, p_changed_at)` and `update_status_event_date(p_event_id, p_event_at)`, row-locking the medication, same validation, keeping `active` consistent with the latest event.
- UI: an "Edit date" action on each dose-history row (`DoseHistoryRow` in the app, `DoseHistoryPanel` on web). Also repairs entries already recorded with the wrong date.

### 5.4 Dose on the day (derived, not snapshotted)

- Pure helper `doseAtDate(medication, doseChanges, localDate)`: take changes sorted by `changed_at`; the dose on a date is the `new_dose_*` of the latest change whose local date is on or before it; before the first change use that first change's `old_dose_*`; with none, the current dose. Format like the server's `dose` string.
- One extra query for the **complete** `medication_dose_changes` history of the medications on screen (filter by medication id only, **not** by date range), alongside `getCalendarLogs` / History. A date-bounded query would return nothing for a period before or between changes and wrongly fall back to the current dose (e.g. a November calendar for a medication changed 10 mg to 18 mg in December would show 18 mg). The table is tiny per medication, so fetching all of it is cheap.
- Unit tests for `doseAtDate` must cover: a date before the first change (shows the first change's old dose), a date between two changes, a date after the last change, and a medication with no changes.
- Used in: calendar day detail, History, dose-log edit sheets, dose-history headings, the doctor report.
- Derived beats a per-log snapshot: backdating a change later automatically corrects every past log; no backfill, no new column.

### 5.5 Affected-doses review

When the effective date is in the past, the sheet lists conflicting dose logs: for a discontinue as of D, `taken` logs with `scheduled_for_date > D`. Each gets a choice, default **Keep as taken**:

- **Keep as taken**: the log stays; it is the truthful record.
- **Mark skipped** and **Delete**: shown with the warning "This puts {n} {units} back in your count. Only use it if you did not actually take the dose." (Existing `edit_dose_logs_batch` restores stock for skipped; new `delete_dose_logs_batch` does the same for delete.)

The preview is an ordinary select on the client, so the RPC needs no timezone logic. If applying the log actions fails after the status change commits, show the error and leave the status change in place.

### 5.6 App calendar parity

Replace the app's `m.active && ...` filter (`medsForDate` in `src/lib/calendar.ts`) with the web's status-event replay, otherwise a backdated discontinue makes the medication vanish from **all** past days. Port from rx-tracker-web's `lib/calendar.ts`. Also audit `adherence.ts`, `export.ts`, `medication-days.ts` and the notification scheduler for day-granularity assumptions.

### 5.7 Acceptance

- Discontinue methylphenidate with last day 7 days ago: the report and calendar show it active through that day only, and later logs appear in the review.
- Dose-change Atomoxetine to 18 mg starting 7 days ago: History and calendar show 10 mg before that day, 18 mg from it.
- Editing a change's date moves the dose shown on the affected days. A future date is rejected. Old client versions still work.

---

## 6. Track 2: new-bottle dose changes

### 6.1 The question

In the existing **Update prescribed dose** flow, after the user enters a different strength:

> **Is this a new bottle or strength, or the same pills you already have?**
> - **New bottle or strength** → "Start as a new medication"
> - **Same pills** → existing behavior (saves the dose change as today)

Capsules, patches and other non-splittable forms skip the question and go straight to the new-medication path (a capsule can't be split).

### 6.2 Start as a new medication

1. Opens the add-medication screen **pre-filled** from the old record: name, dose form, schedule, instructions, profile, medication type, reminder/dashboard/adherence settings, and group (where the screen supports it; otherwise the user adds the group). The strength is the new one. The DailyMed match is not copied (the strength changed).
2. After the new medication is saved, a second sheet offers to **end the old medication**: last day defaults to the day before the new start date (editable), reason preset to **Dose change**, optional comment. This uses the dated discontinue (Track 1). If the user skips it, the old record stays active and a notice on both screens says so.
3. The new record stores `replaces_medication_id` pointing at the old one.
4. Leftover on the old record is kept as is. Nothing special: "Adjust Quantity" lets the user discard it.

### 6.3 Link and safety net

- New column `medications.replaces_medication_id uuid references medications(id) on delete set null` (migration in rx-tracker-web, plus `schema.sql` and the shared TypeScript type).
- Both detail screens show the link: "Replaces Atomoxetine 10 mg, ended Nov 20 (Dose change)" and "Replaced by Atomoxetine 18 mg, started Nov 21".
- Logging a refill on a record that has a successor asks: "This medication was replaced by Atomoxetine 18 mg. Log it there instead?" with both choices. This prevents the mistake that started this work.
- Fixing mistakes already logged on the old record uses the existing edit and delete actions and the Track 1 review list; there is no move-to-new-record function.

### 6.4 Acceptance

- Atomoxetine 10 mg capsules: changing the dose goes straight to "Start as a new medication"; the new record arrives pre-filled; ending the old record with last day Nov 20 and reason "Dose change" shows in the report; both records show the link.
- A tablet dose change asks the question; "same pills" behaves exactly as today.
- Logging a refill on the old record prompts the redirect.

---

## 7. Optional later (not part of the first build)

- **Split-leftover helper** (same-pills path, tablets and liquids only): prefill units per dose with `new_dose / old_dose` (e.g. ½ tablet), applying to `medications.quantity_per_dose`, non-null non-group `medication_schedule_times.quantity_per_dose` and non-null `medication_group_members.quantity_per_dose` (group-owned schedule rows are managed by the group sync trigger and must not be scaled directly). Feasibility: capsule and patch need whole numbers; tablet allows whole or half, shown with "Only if your doctor or pharmacist said these tablets can be split"; liquid, drops, inhaler, injection and other allow any positive amount. Same unit only. Never suggested automatically.
- **Chain-aware views:** a "previous strengths" strip on the detail screen; one history, trend and adherence view across linked records; one doctor-report row per therapy ("Atomoxetine: 10 mg (Oct 1 to Nov 20), 18 mg (from Nov 21). Reason: Dose change.").

## 8. Cross-cutting

- **Order of release (each track):** database migration first (backward compatible), then web, then app. The app work is JavaScript only, so an over-the-air update should suffice (confirm with `expo-doctor`).
- **Migrations live in rx-tracker-web** (`supabase/migrations/`, timestamp-named, latest existing is `20261109000000_...`); update `supabase/schema.sql` to match. Copy types by hand to `src/lib/types/medications.ts`. **Writing a migration file is part of the work; applying it to the live database needs the owner's explicit go-ahead.**
- **Tests:** web runs `node --test lib/*.test.ts`. Put the pure helpers (`summarizeMissedDoses`, `doseAtDate`, date-to-timestamp conversion) in `lib/` with tests there and hand-copy them to the app. The app has no test runner; adding one is out of scope.
- **Time zones:** every effective date is a local calendar date converted on the client; the database stores timestamps only (same convention as `medication-days.ts`).
- Run `npx expo lint` and `npx tsc --noEmit` before declaring app work done (AGENTS.md). Expo SDK is 57: check versioned docs before touching an Expo API. In the web repo run `npm run lint` and `npm test`.

## 9. Open items to verify while building (resolved)

1. **Prefill:** yes. The app wizard takes a `replacing` prop (route `/medications/new?replaces=<id>&doseAmount=&doseUnit=`); the web wizard takes `replaces` the same way. Group membership is looked up from the old record; the DailyMed match, dates, starting quantity and next refill date start blank.
2. **Future start date on the dashboard:** both clients' `generateDaySlots` skip dates before `start_date` (`lib/schedule.ts`), so a new record created ahead of its start does not appear early. The calendar already used the same bound.
3. **Web `ReportSummary.tsx`:** it shows the same missed/skipped section as the PDF (updated in Track R).
4. **Notes and side effects** stay on the record they were written on (nothing is copied).

Decisions made while building: the affected-doses review also lists missed and skipped logs after the last day (Keep or Delete); the link is written by a second update after the new medication is created (a failure is reported and does not undo the save); the `replaces_medication_id` migration adds a trigger that rejects a self-link or a link to another user's medication.
