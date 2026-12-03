// Ported subset of rx-tracker-web's lib/dose-logs.ts — today's reads,
// recordDose (Take/Skip), and the calendar's month-range reads. History
// and editing queries come later with the dose-history screen.
import { supabase } from "@/lib/supabase/client";
import type { DoseLog, DoseLogStatus, DosePostpone, Medication } from "@/lib/types/medications";

export interface DoseFeedback {
  painLevel?: number;
  moodLevel?: number;
  note?: string;
}

export async function getTodayLogs(date: string): Promise<DoseLog[]> {
  const { data, error } = await supabase
    .from("dose_logs")
    .select("*")
    .eq("scheduled_for_date", date);
  if (error) throw error;
  return data as DoseLog[];
}

export async function getTodayPostpones(date: string): Promise<DosePostpone[]> {
  const { data, error } = await supabase
    .from("dose_postpones")
    .select("*")
    .eq("scheduled_for_date", date)
    .is("resolved_at", null);
  if (error) throw error;
  return data as DosePostpone[];
}

/**
 * Take/Skip. Runs as the same atomic `record_dose` Postgres RPC the web
 * app uses (see rx-tracker-web's supabase/schema.sql) rather than a
 * client-side read-then-write, so a double-tap or two devices acting on
 * the same slot can't both read "no existing log" and both deduct
 * inventory for what should be a single dose.
 *
 * `feedback` (pain/mood level, note) is only meaningful for status
 * "taken" — the RPC itself enforces that, resetting these columns to
 * null/'' for any other status.
 */
export async function recordDose(
  medication: Pick<Medication, "id" | "inventory_enabled">,
  scheduledForDate: string,
  scheduledTime: string,
  status: Extract<DoseLogStatus, "taken" | "skipped">,
  quantityPerDose: number,
  feedback?: DoseFeedback,
): Promise<void> {
  const { error } = await supabase.rpc("record_dose", {
    p_medication_id: medication.id,
    p_scheduled_for_date: scheduledForDate,
    p_scheduled_time: scheduledTime,
    p_status: status,
    p_quantity_per_dose: quantityPerDose,
    p_inventory_enabled: medication.inventory_enabled,
    p_pain_level: feedback?.painLevel ?? null,
    p_mood_level: feedback?.moodLevel ?? null,
    p_note: feedback?.note ?? null,
  });
  if (error) throw error;
}

/**
 * Like recordDose, but for logging a dose at a specific *actual* time
 * taken rather than "now" — record_dose's SQL (see rx-tracker-web's
 * supabase/schema.sql) always stamps taken_at = now(), which is correct
 * for the dashboard's Take button but wrong for the Log Dose flow, where
 * the whole point is a taken_at that can differ from the current moment
 * (a slot from earlier today, a past date, a genuinely missed dose being
 * corrected to "taken").
 *
 * Upserts via the record_dose_at_time RPC — same atomic, row-locked
 * insert-or-update-plus-inventory-deduction shape as recordDose, keyed by
 * (medication_id, scheduled_for_date, scheduled_time) and handling a slot
 * with an existing row (e.g. a "missed" log being corrected to "taken")
 * via its own ON CONFLICT DO UPDATE, but taking an explicit taken_at
 * directly instead of always stamping now().
 */
export async function recordDoseAtTime(
  medication: Pick<Medication, "id" | "inventory_enabled">,
  scheduledForDate: string,
  scheduledTime: string,
  takenAt: string,
  quantityPerDose: number,
  feedback?: DoseFeedback,
): Promise<void> {
  const { error } = await supabase.rpc("record_dose_at_time", {
    p_medication_id: medication.id,
    p_scheduled_for_date: scheduledForDate,
    p_scheduled_time: scheduledTime,
    p_taken_at: takenAt,
    p_quantity_per_dose: quantityPerDose,
    p_inventory_enabled: medication.inventory_enabled,
    p_pain_level: feedback?.painLevel ?? null,
    p_mood_level: feedback?.moodLevel ?? null,
    p_note: feedback?.note ?? null,
  });
  if (error) throw error;
}

export async function postponeDose(
  medicationId: string,
  scheduledForDate: string,
  scheduledTime: string,
  minutes: number,
): Promise<void> {
  await postponeDoses([{ medicationId, scheduledTime }], scheduledForDate, minutes);
}

/**
 * Snoozes several slots at once to ONE shared postponed_until. A group snooze
 * must stamp every member with the identical instant: computing it per member
 * (each call reading its own Date.now()) lets the members drift apart by
 * seconds, and the dashboard — which groups members by exact due time — then
 * splits the group into single-medication cards.
 */
export async function postponeDoses(
  slots: { medicationId: string; scheduledTime: string }[],
  scheduledForDate: string,
  minutes: number,
): Promise<void> {
  if (slots.length === 0) return;
  // Snoozing a slot that isn't due yet (every pending slot in "Today's
  // schedule" offers Snooze, not just the next-due one) must count the
  // delay from the slot's own due time, not from whenever the user
  // happened to tap Snooze — otherwise snoozing an 8pm dose at 8am for 15
  // minutes would move it to 8:15am instead of 8:15pm. Once the slot is
  // actually due/overdue, Date.now() is the later of the two and this is
  // equivalent to the simpler "now + minutes". The latest due time among the
  // slots is the shared base so they all land on the same instant.
  const now = Date.now();
  const baseMs = slots.reduce(
    (latest, s) => Math.max(latest, new Date(`${scheduledForDate}T${s.scheduledTime}`).getTime()),
    now,
  );
  const postponedUntil = new Date(baseMs + minutes * 60000).toISOString();

  const { error } = await supabase.from("dose_postpones").upsert(
    slots.map((s) => ({
      medication_id: s.medicationId,
      scheduled_for_date: scheduledForDate,
      scheduled_time: s.scheduledTime,
      postponed_until: postponedUntil,
      resolved_at: null,
    })),
    { onConflict: "medication_id,scheduled_for_date,scheduled_time" },
  );
  if (error) throw error;
}

export interface CalendarDayMarker {
  taken: number;
  skipped: number;
  missed: number;
}

export type CalendarLogRow = DoseLog & {
  medications: { name: string; dose: string | null; dose_amount: number | null; dose_unit: string | null };
};

/**
 * Per-day taken/skipped/missed counts for a month, keyed by date.
 *
 * medicationIds, when provided, scopes the query to that set via
 * `.in("medication_id", ...)` — dose_logs has no profile_id of its own, so
 * callers wanting a profile-scoped view (e.g. the active family member)
 * resolve that profile's medication ids themselves (getActiveMedications +
 * getInactiveMedications) and pass them in here. Omitted, this behaves
 * exactly as before: every medication across every profile.
 */
export async function getCalendarMarkers(
  monthStart: string,
  monthEnd: string,
  medicationIds?: string[],
): Promise<Record<string, CalendarDayMarker>> {
  // A provided-but-empty scope (e.g. a profile with no medications at all)
  // means "match nothing" — short-circuit rather than send
  // `medication_id=in.()`, which PostgREST rejects as malformed instead of
  // treating as an empty result.
  if (medicationIds && medicationIds.length === 0) return {};

  let query = supabase
    .from("dose_logs")
    .select("scheduled_for_date, status")
    .gte("scheduled_for_date", monthStart)
    .lte("scheduled_for_date", monthEnd);
  if (medicationIds) query = query.in("medication_id", medicationIds);
  const { data, error } = await query;
  if (error) throw error;

  const markers: Record<string, CalendarDayMarker> = {};
  for (const row of data as { scheduled_for_date: string; status: DoseLogStatus }[]) {
    const marker = (markers[row.scheduled_for_date] ??= { taken: 0, skipped: 0, missed: 0 });
    marker[row.status]++;
  }
  return markers;
}

/**
 * Edits an existing dose_logs row via the edit_dose_log RPC — same
 * atomic inventory-adjustment shape as recordDose, but keyed by the
 * log's own id (the row already exists). See rx-tracker-web's
 * supabase/schema.sql for the function definition.
 */
export interface DoseLogEditInput {
  status: DoseLogStatus;
  takenAt?: string | null; // ISO; only applied when status === "taken"
  painLevel?: number | null;
  moodLevel?: number | null;
  note?: string;
  quantityPerDose?: number;
  inventoryEnabled?: boolean;
}

export async function editDoseLog(logId: string, input: DoseLogEditInput): Promise<void> {
  const { error } = await supabase.rpc("edit_dose_log", {
    p_log_id: logId,
    p_status: input.status,
    p_taken_at: input.takenAt ?? null,
    p_pain_level: input.painLevel ?? null,
    p_mood_level: input.moodLevel ?? null,
    p_note: input.note ?? null,
    p_quantity_per_dose: input.quantityPerDose ?? null,
    p_inventory_enabled: input.inventoryEnabled ?? false,
  });
  if (error) throw error;
}

export interface DoseLogBatchEditInput extends DoseLogEditInput {
  logId: string;
}

/**
 * Applies several edit_dose_log edits in one transaction via the
 * edit_dose_logs_batch RPC: either every row is edited (with inventory
 * adjusted) or none are. Used by the group "Edit all" flow.
 */
export async function editDoseLogsBatch(edits: DoseLogBatchEditInput[]): Promise<void> {
  if (edits.length === 0) return;
  const { error } = await supabase.rpc("edit_dose_logs_batch", {
    p_edits: edits.map((e) => ({
      log_id: e.logId,
      status: e.status,
      taken_at: e.takenAt ?? null,
      pain_level: e.painLevel ?? null,
      mood_level: e.moodLevel ?? null,
      note: e.note ?? null,
      quantity_per_dose: e.quantityPerDose ?? null,
      inventory_enabled: e.inventoryEnabled ?? false,
    })),
  });
  if (error) throw error;
}

export interface PendingGroupDoseInput {
  medicationId: string;
  scheduledForDate: string;
  scheduledTime: string;
  status: Extract<DoseLogStatus, "taken" | "skipped">;
  takenAt: string | null;
  note?: string;
  quantityPerDose: number;
  inventoryEnabled: boolean;
}

/**
 * Group "Edit all" in one transaction via the edit_group_dose_logs RPC: the
 * existing members' edits (like editDoseLogsBatch) plus doses for as-needed
 * members with no log yet. Either everything is saved or nothing is.
 */
export async function editGroupDoseLogs(
  edits: DoseLogBatchEditInput[],
  pending: PendingGroupDoseInput[],
): Promise<void> {
  if (edits.length === 0 && pending.length === 0) return;
  const { error } = await supabase.rpc("edit_group_dose_logs", {
    p_edits: edits.map((e) => ({
      log_id: e.logId,
      status: e.status,
      taken_at: e.takenAt ?? null,
      pain_level: e.painLevel ?? null,
      mood_level: e.moodLevel ?? null,
      note: e.note ?? null,
      quantity_per_dose: e.quantityPerDose ?? null,
      inventory_enabled: e.inventoryEnabled ?? false,
    })),
    p_pending: pending.map((p) => ({
      medication_id: p.medicationId,
      scheduled_for_date: p.scheduledForDate,
      scheduled_time: p.scheduledTime,
      status: p.status,
      taken_at: p.takenAt,
      note: p.note ?? null,
      quantity_per_dose: p.quantityPerDose,
      inventory_enabled: p.inventoryEnabled,
    })),
  });
  if (error) throw error;
}

/**
 * Deletes a dose_logs row via the delete_dose_log RPC, restoring
 * deducted inventory if it was a 'taken' entry on an inventory-tracked
 * medication.
 */
export async function deleteDoseLog(logId: string): Promise<void> {
  const { error } = await supabase.rpc("delete_dose_log", { p_log_id: logId });
  if (error) throw error;
}

/**
 * Deletes several dose_logs in one transaction via delete_dose_logs_batch,
 * restoring inventory for each taken dose. The RPC caps a call at 500, so
 * larger sets go in chunks (each chunk is atomic; the whole set is not).
 */
export async function deleteDoseLogsBatch(logIds: string[]): Promise<void> {
  for (let i = 0; i < logIds.length; i += 500) {
    const { error } = await supabase.rpc("delete_dose_logs_batch", {
      p_log_ids: logIds.slice(i, i + 500),
    });
    if (error) throw error;
  }
}

/**
 * Taken doses logged after a medication's last day — what a backdated
 * discontinue contradicts. Plain select (no timezone logic needed: the
 * dates are the local calendar dates the logs were already stored under).
 */
export async function getLogsAfterDate(medicationId: string, lastDay: string): Promise<DoseLog[]> {
  const { data, error } = await supabase
    .from("dose_logs")
    .select("*")
    .eq("medication_id", medicationId)
    .eq("status", "taken")
    .gt("scheduled_for_date", lastDay)
    .order("scheduled_for_date", { ascending: true })
    .order("scheduled_time", { ascending: true });
  if (error) throw error;
  return data as DoseLog[];
}

export type AffectedLogAction = "keep" | "skip" | "delete";

/**
 * Applies the affected-doses review choices. Marking skipped goes through
 * edit_dose_logs_batch (restores stock, capped at 100 per call), deleting
 * through delete_dose_logs_batch. "keep" does nothing.
 */
export async function applyAffectedLogActions(
  choices: { logId: string; action: AffectedLogAction }[],
): Promise<void> {
  const toSkip = choices.filter((c) => c.action === "skip");
  const toDelete = choices.filter((c) => c.action === "delete").map((c) => c.logId);
  for (let i = 0; i < toSkip.length; i += 100) {
    await editDoseLogsBatch(
      toSkip.slice(i, i + 100).map((c) => ({ logId: c.logId, status: "skipped" as const })),
    );
  }
  if (toDelete.length > 0) await deleteDoseLogsBatch(toDelete);
}

const CALENDAR_LOGS_PAGE_SIZE = 1000;

/**
 * Raw dose_logs for a date range, joined with medication name/dose, for
 * the calendar's day-detail view and the History screen's list (which
 * passes an arbitrary range, not necessarily a calendar month).
 *
 * Paged via .range() rather than a single query: History's 90-day preset
 * can exceed Supabase's default row cap on a profile with a lot of
 * dose_logs, and since the query orders oldest-first, a silently
 * truncated response would be missing the newest rows — exactly backwards
 * for a history feature. getCalendarMarkers doesn't need this: it only
 * selects two narrow columns for aggregation and its callers only ever
 * pass single-month ranges, so it stays well under the row cap.
 *
 * See getCalendarMarkers above for the medicationIds scoping convention.
 */
export async function getCalendarLogs(
  monthStart: string,
  monthEnd: string,
  medicationIds?: string[],
): Promise<CalendarLogRow[]> {
  // See getCalendarMarkers above: a provided-but-empty scope means "match
  // nothing," short-circuited rather than sent as `medication_id=in.()`.
  if (medicationIds && medicationIds.length === 0) return [];

  const rows: CalendarLogRow[] = [];
  for (let page = 0; ; page++) {
    let query = supabase
      .from("dose_logs")
      .select("*, medications(name, dose, dose_amount, dose_unit)")
      .gte("scheduled_for_date", monthStart)
      .lte("scheduled_for_date", monthEnd);
    if (medicationIds) query = query.in("medication_id", medicationIds);
    const from = page * CALENDAR_LOGS_PAGE_SIZE;
    const { data, error } = await query
      .order("scheduled_for_date", { ascending: true })
      .order("scheduled_time", { ascending: true })
      // scheduled_for_date + scheduled_time alone aren't unique — multiple
      // medications can share a slot — so without a final unique tie-breaker
      // a row tied at a page boundary can shift between requests and end up
      // duplicated in one page and skipped in the next. `id` is unique and
      // stable across all pages.
      .order("id", { ascending: true })
      .range(from, from + CALENDAR_LOGS_PAGE_SIZE - 1);
    if (error) throw error;
    const pageRows = data as CalendarLogRow[];
    rows.push(...pageRows);
    if (pageRows.length < CALENDAR_LOGS_PAGE_SIZE) break;
  }
  return rows;
}
