# Prescription changes: dated changes, new-bottle dose changes, leftovers

Status: proposal, not started (revised 2026-12-03 after design feedback). Applies to both **rx-tracker-web** (owns the database migrations) and **rx-tracker-app** (this repo). The two clients share one Supabase database and keep their `lib/` code in sync by hand.

## 1. Problem

A doctor changes a prescription and the app can't represent it faithfully:

- **Atomoxetine 10 mg to 18 mg, new bottle.** The 10 mg capsules can't make an 18 mg dose, so the leftover is unusable. The pickup was logged as an ordinary refill on the old record and mixed into the old count.
- **Methylphenidate stopped the same day.** "Discontinue Use" is stamped with the moment you tap it, so reports show it in use until then.
- **Risperidone 2 mg to 1 mg** (common case). The 2 mg tablets are cut in half until a 1 mg bottle is called in.

Root cause: one pill count per medication record, where "1 unit" silently means whatever strength is set, and every change takes effect at the instant it is saved. There is also no way to record a planned change (the doctor calls in a new dose today; it starts later; the pickup happens in between).

### What exists today (verified in code and schema)

| Area | Today |
|---|---|
| `set_medication_status(p_medication_id, p_active, p_event, p_reason, p_comment)` | Inserts `medication_status_events` with `event_at` defaulting to `now()`. No date parameter. |
| `update_prescribed_dose(...)` | Inserts `medication_dose_changes` with `changed_at` defaulting to `now()`. Does not touch `quantity_per_dose`. |
| `update_medication` (full Edit) | Also inserts a `medication_dose_changes` row when the strength changes (stamped now). |
| Discontinue reasons (app) | "End of regimen", "Side effects", "Doctor's orders", "Other". No "Dose change". |
| `medications.start_date` / `end_date` | Exist. The calendar and schedule respect them. An `end_date` ends a medication naturally, with **no reason recorded** and not treated as "discontinued" in reports. |
| Linking between medication records | None. No indication/purpose field either. |
| Tables that point at `medication_id` | 13: schedule times, dose logs, postpones, refills, inventory transactions, side effects, dose changes, status events, group members, notes, standalone pain/mood logs, user notifications, low-supply dismissals. |
| Inventory | One counter, `medications.current_quantity`. Refill rows carry `entry_type`, `pills_on_hand`, and two unused columns `started_using_at` and `carryover_quantity`. |
| `quantity_per_dose` | Numeric (fractions work) at three levels: `medications`, `medication_schedule_times` (non-group rows) and `medication_group_members` (group override). Runout math and low-supply alerts honor all three. |
| `record_dose` and friends | Never clamp: `current_quantity` can go negative. |
| Dose logs | Store only `medication_id`; history screens read the medication's **current** dose. |
| Calendar | **Web** replays status events (`wasActiveOnDate`, `historicallyActiveMedications` in `lib/calendar.ts`). **App** uses the current `active` flag only (documented simplification in `src/lib/calendar.ts`). |
| Reports (`export.ts`, `medication-days.ts`) | Replay status events, day granularity, local time. A discontinue event's own day counts as active (inclusive). |
| Forms | `dose_form` is tablet, capsule, liquid, inhaler, injection, patch, drops or other (`src/lib/dose-forms.ts`). |

## 2. Design decisions (agreed)

1. **A new-bottle dose change is a new linked record, not an edit.** The old record ends with a reason ("Dose change") and a last day; the new record starts on a start date; a link connects them (they are the same therapy). This gives each strength its own count, schedule and history, and leftover stock stays on the old record.
2. **Planned changes are first class.** Entering a dose change before it takes effect works: the old record gets an end date plus a reason, the new record gets a future start date. The pickup is logged whenever it happens.
3. **Splitting leftovers stays a same-record change** (tablets and liquids only, never capsules): the strength changes on the same record and units per dose scale (½ tablet), until the new bottle arrives and the new-bottle flow in decision 1 is used.
4. **The affected-doses review offers Keep, Mark skipped and Delete** (default Keep), with a warning on the last two that it puts pills back in the count.

Trade-off accepted with decision 1: one therapy now spans several records, so adherence, pain/mood trends, side effects and notes are split across them unless the app presents the chain as one. Phase 4 addresses that; earlier phases only show the link.

## 3. Goals and non-goals

Goals
1. Any dose change or discontinue can be recorded **effective on a past date**.
2. History shows the dose that was prescribed **on the day**, not today's.
3. A dose change to a new bottle can be entered the day the doctor calls it in (even with a future start date), with the old record ended with a reason and the two records linked.
4. Leftover stock of the old strength is kept on record, discarded, or (where physically possible) used by splitting.
5. A refill logged on a medication that has been replaced is questioned before it is saved.

Non-goals
- Several bottles with different strengths drawn from at once.
- Medical advice. The app records what the doctor directed and never suggests splitting.
- A separate "indication" field. The link between records carries the relationship; revisit later if wanted.

## 4. Phasing

Each phase ships independently. Every migration is backward compatible so web and app can update on different days.

| Phase | Contents | Size |
|---|---|---|
| **1** | Dated discontinue/resume and dated dose change. Edit existing dates. Dose on the day in history and reports. Affected-doses review. App calendar parity. | M |
| **2** | **Dose change to a new bottle**: linked successor record, end reason, planned (future) start, leftover handling, moving mis-logged doses and refills. | L |
| **3** | **Split leftover** option on the same record, with the feasibility check. | S–M |
| **4** | Chain-aware views: one history, one trend and one adherence picture across linked records. | M |

Phase 1 is the foundation for the rest and fixes the "past 7 days" cleanup on its own. Phase 2 is the flow built for Atomoxetine.

---

## 5. Phase 1: dated changes and the dose on the day

### 5.1 Dated discontinue / resume

Database (new migration in rx-tracker-web, e.g. `supabase/migrations/20261204000000_dated_status_and_dose_changes.sql`)

- Replace `set_medication_status` with a version that adds `p_event_at timestamptz default now()`.
  - **Postgres gotcha:** adding a parameter creates a second overload. `DROP FUNCTION set_medication_status(uuid, boolean, text, text, text)` first, create the new one, re-grant execute. Otherwise named-argument calls can become ambiguous.
  - Validation, with clear messages: not in the future (allow a few minutes of clock skew); not before the medication's `start_date` or its latest earlier status event.
- Discontinue field label: **"Last day taking it"**, default today. Today stores `now()` (current behavior); a past date stores 23:59:59 local that day. Resume label: **"First day taking it again"**, 00:00:00 local. Matches `medication-days.ts`, where the event day counts as active.
- Add "Dose change" to the discontinue reasons on both clients.
- Clients: a `DateField` in `StatusChangeSheet` (app: `src/app/(tabs)/medications/[id].tsx`; web: `DiscontinueModal.tsx`, `ResumeModal.tsx`); also reachable from the medications list action sheet. `deactivateMedication` / `activateMedication` gain an optional `effectiveDate`.

### 5.2 Dated dose change (same record)

- Replace `update_prescribed_dose` with a version adding `p_changed_at timestamptz default now()` (same drop-and-recreate rule; same future-date and ordering validation).
- Field label **"Starts on"**, default today. Clients: `UpdatePrescribedDoseModal` (web) and the app's `UpdatePrescribedDoseSheet`.
- The full-Edit path keeps stamping `now()`; correct afterwards with 5.3.

### 5.3 Edit the date of an existing change

- New RPCs `update_dose_change_date(p_change_id, p_changed_at)` and `update_status_event_date(p_event_id, p_event_at)`, row-locking the medication, same validation, keeping `active` consistent with the latest event.
- UI: an "Edit date" action on each dose-history row (`DoseHistoryRow` in the app, `DoseHistoryPanel` on web). Also repairs entries already recorded with the wrong date.

### 5.4 Dose on the day (derived, not snapshotted)

- Pure helper `doseAtDate(medication, doseChanges, localDate)`: take changes sorted by `changed_at`; the dose on a date is the `new_dose_*` of the latest change whose local date is on or before it; before the first change use that first change's `old_dose_*`; with none, the current dose. Format like the server's `dose` string.
- One extra query for `medication_dose_changes` in the visible range, alongside `getCalendarLogs` / History.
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

## 6. Phase 2: dose change to a new bottle (linked record)

### 6.1 Flow (Atomoxetine example)

Entry points: **Dose changed / new prescription** on the medication detail screen and its list action sheet. (The plain "Update prescribed dose" stays for same-record changes.)

1. **New dose.** Strength and unit (prefilled from the old), dose form (prefilled; a capsule cannot be split), and **Starts on** (today, past, or future).
2. **Old record ends.** "Last day" defaults to the day before the start date (editable); reason is preset to **Dose change** with an optional comment ("Dr. increased dose").
3. **The old leftover.** "You have {12} capsules of 10 mg on the old record":
   - **Keep on record** (default): the count stays; the old record is closed, so no low-supply alerts.
   - **Discard**: adjusts the old count to 0 with the note "Discarded: replaced by 18 mg".
4. **The new bottle.** "Do you have it yet?"
   - **Yes, enter count now**: logs the new record's first refill.
   - **Not yet**: the new record shows **Waiting for pickup** until a refill is logged.
5. **Carried over automatically** (the user is not re-asked): name, dose form, schedule times and per-time quantities, group membership (the new record takes the old record's slot in the same group, including the group dose override and sort order), profile, medication type, reminders/dashboard/adherence settings, instructions. The DailyMed link is cleared (the strength changed) so the new strength can be matched fresh.
6. **Linked.** The new record stores `replaces_medication_id`. Both detail screens show the link ("Replaces Atomoxetine 10 mg, ended Nov 20 (Dose change)" and "Replaced by Atomoxetine 18 mg, started Nov 21").

### 6.2 Planned (future-dated) changes

The doctor calls in a new dose on Tuesday; it starts Friday; the pickup is Thursday.

- **Old record:** `end_date = Thursday`, plus `end_reason` and `end_comment` (new nullable columns on `medications`). It stays active and keeps working until its end date. No job or timer is needed; the existing `end_date` handling already stops its slots.
- **New record:** `start_date = Friday`, active, with the schedule copied. It does not appear on the dashboard before its start date (verify that the dashboard honors `start_date` the way the calendar does).
- **Pickup Thursday:** log the refill on the new record. Because the record exists from the day of the call, the pickup is never mistaken for a refill of the old one. As a safety net, logging a refill on a record that has a successor asks "This medication was replaced by Atomoxetine 18 mg. Log it there instead?" with both choices.
- **When the last day arrives:** the old record is simply past its end date. Decide how it is closed out (see open question 1) so it shows as ended, with its reason, in lists, alerts and the doctor report.
- **Past or today start:** the old record also gets a dated discontinue event (Phase 1) with reason "Dose change" and `active = false`, so it behaves exactly like any discontinued medication.

### 6.3 Moving mistakes onto the right record (the case from this week)

When the start date is in the past, the sheet also shows, from the old record:
- doses logged on or after the start date (the Phase 1 review list, with a fourth choice **Move to new record**), and
- refills logged since the start date (choice **Move to new record**).

Rules: a moved taken dose restores the old count and deducts from the new one; a moved refill removes its amount from the old count and adds it to the new one. Everything stays in one transaction. Default is **Keep on old record** for doses (what was actually taken is what was taken), and **Move** for a refill whose date is on or after the start date.

### 6.4 Database

- `medications`: `replaces_medication_id uuid references medications(id) on delete set null`, `end_reason text not null default ''`, `end_comment text not null default ''`.
- New RPC `replace_medication(p_old_id, p_new jsonb, p_start_date date, p_last_day date, p_reason text, p_comment text, p_leftover_action text, p_first_refill numeric, p_move_dose_log_ids uuid[], p_move_refill_ids uuid[])`. One transaction, row-locking the old medication: create the successor (same shape as `create_medication`), copy schedule times and group membership, set the link, end the old record (end columns, plus a dated discontinued event when the last day is today or past), apply the leftover action, log the first refill, move the selected rows.
- `move_dose_logs` and `move_refills` helper RPCs that the above composes (also useful on their own for the review list).
- Group membership: replacing a member's row is subject to the existing group sync triggers (`sync_medication_group_schedule_time*`); the RPC must be tested against them.
- The new migration is backward compatible; old clients simply never call it.

### 6.5 Acceptance

- Atomoxetine 10 to 18 mg, started Nov 21 (past), one 18 mg bottle logged as a refill on the old record: after the flow the old record is closed with reason "Dose change" and shows its 12 leftover capsules; the new record has the schedule, group slot and 30 capsules; the refill moved; old and new are linked on both screens.
- A call-in on Tuesday for a Friday start: the dashboard shows 10 mg until Thursday and 18 mg from Friday; the Thursday pickup is logged on the 18 mg record; logging it on the old record prompts the redirect.
- A medication without inventory tracking skips the leftover and bottle steps.

---

## 7. Phase 3: split leftover on the same record

For a strength change where the leftover can make the new dose (tablets and liquids). Offered inside **Update prescribed dose** after saving, only when `inventory_enabled` and `current_quantity > 0`:

> **What about the {N} {tablets} you have left?**
> - **Use them for the new dose.** Scale units per dose (e.g. ½ tablet).
> - **Not using them.** Start the new-bottle flow (Phase 2) instead.

Rules
- **Same unit only** (mg to mg).
- Scale by `ratio = new_dose / old_dose`: `medications.quantity_per_dose`, non-null non-group `medication_schedule_times.quantity_per_dose`, non-null `medication_group_members.quantity_per_dose` (group-owned schedule rows are managed by the group sync trigger and must not be scaled directly).
- **Feasibility:** capsule and patch need whole numbers (anything else disables the option: Atomoxetine 18 / 10 = 1.8 capsules). Tablet allows whole or half only, shown with "Only if your doctor or pharmacist said these tablets can be split"; quarters and other fractions are disabled. Liquid, drops, inhaler, injection and other allow any positive amount, shown for confirmation. Never suggested automatically.
- The sheet shows "This lasts about {N} days (to {date})" using `daysUntilRunout`.
- Audit columns on `medication_dose_changes`: `leftover_action`, `quantity_scale`, `leftover_quantity`. One RPC `apply_dose_change_leftover(p_change_id, p_scale)` in one locked transaction.
- When the 1 mg bottle arrives, the user runs the Phase 2 flow with an unchanged dose (the strength per tablet changed, so the ½-tablet record ends and a 1-tablet record starts; leftover half-doses stay on the old record).

Acceptance: Risperidone 2 mg to 1 mg tablets: ½ per dose, doses deduct 0.5, runout and low-supply alerts recompute, a grouped medication's override scales too. Atomoxetine capsules: the option is disabled.

---

## 8. Phase 4: chain-aware views

- **Medication detail:** a "Previous strengths" strip with dates and reasons, linking each record.
- **History and calendar:** show the chain as one therapy with the strength per day (via the Phase 1 helper).
- **Trends and adherence:** pain/mood trends, side effects and adherence can be viewed across the chain (query by every id in the chain); default to the chain on the detail screen.
- **Doctor report:** one row per therapy: "Atomoxetine: 10 mg (Oct 1 to Nov 20), 18 mg (from Nov 21). Reason: Dose change."
- **Notes:** stay on the record they were written on; the chain view lists them together.

---

## 9. Cross-cutting

- **Order of release (each phase):** database migration first (backward compatible), then web, then app. The app work is JavaScript only, so an over-the-air update should suffice (confirm with `expo-doctor`).
- **Migrations live in rx-tracker-web** (`supabase/migrations/`, timestamp-named); update `supabase/schema.sql` to match. Copy types by hand to `src/lib/types/medications.ts`.
- **Tests:** web runs `node --test lib/*.test.ts`. Put the pure helpers (`doseAtDate`, scaling, feasibility, date-to-timestamp, chain resolution) in `lib/` with tests there and hand-copy to the app. The app has no test runner; adding one is out of scope. Manual test script per phase: the real scenarios in section 1.
- **Time zones:** every effective date is a local calendar date converted on the client; the database stores timestamps only (same convention as `medication-days.ts`).
- **Safety copy:** split-tablet notes appear only as "if directed", never as a recommendation.
- Run `npx expo lint` and `npx tsc --noEmit` before declaring app work done (AGENTS.md). Expo SDK is 57: check versioned docs before touching an Expo API.

## 10. Open questions

1. **How is an ended-by-date record closed out?** After a future `end_date` passes, `active` is still true. Recommended: a lazy `close_expired_regimens()` RPC run when either app loads, which writes the dated discontinued event (at the end date) and flips `active` for records whose end date has passed and that have an `end_reason`. Alternative: leave `active` alone and make every screen treat "past end date" as ended (more places to get wrong).
2. **Notes and side effects on the old record:** left where they were written (current plan), or copied to the new record?
3. **Should "Dose changed / new prescription" also be offered when the dose stays the same** but the bottle strength changes (the Risperidone ½-tablet to 1-tablet case)? Current plan: yes, same flow.
4. **Should the leftover question also appear on the full Edit screen** when the strength changes, or only on **Update prescribed dose**?
