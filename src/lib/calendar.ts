// Ported subset of rx-tracker-web's lib/calendar.ts — month arithmetic,
// day-cell coloring, and (as of the calendar enhancements) the
// group-bucketed day-detail view with planned required/non-required
// counts. This app doesn't write finalized "missed" logs, so buildDayDetails
// synthesizes a missed slot for every required dose still unlogged past its
// grace period (same approach as lib/export.ts). Which medications were in
// use on a past day is decided by replaying their status events (a backdated
// discontinue keeps the medication on the calendar through its last day), and
// each day shows the dose that applied on it (doseAtDate), both ports of the
// web calendar. A medication with no status events falls back to its current
// `active` flag.
import { doseAtDate, groupDoseChangesByMedication } from "@/lib/dose-at-date";
import type { CalendarLogRow } from "@/lib/dose-logs";
import { wasActiveOnLocalDate } from "@/lib/medication-days";
import { generateDaySlots, slotDueTime, type DaySlot } from "@/lib/schedule";
import { daysUntilRunout, formatLate, localDateString, minutesLate, to12h, type GroupDoseOverride } from "@/lib/utils";
import type {
  DoseLogStatus,
  Medication,
  MedicationGroup,
  MedicationDoseChange,
  MedicationGroupMember,
  MedicationStatusEvent,
} from "@/lib/types/medications";

function addDays(date: string, days: number): string {
  const d = new Date(`${date}T00:00:00`);
  d.setDate(d.getDate() + days);
  return localDateString(d);
}

function daysBetween(from: string, to: string): number {
  const ms = new Date(`${to}T00:00:00`).getTime() - new Date(`${from}T00:00:00`).getTime();
  return Math.round(ms / 86_400_000);
}

const MONTH_NAMES = [
  "January", "February", "March", "April", "May", "June",
  "July", "August", "September", "October", "November", "December",
];

export interface MonthBounds {
  monthStart: string; // YYYY-MM-01
  monthEnd: string; // YYYY-MM-DD, the month's last day
  daysInMonth: number;
  firstDow: number; // 0 (Sun) .. 6 (Sat), weekday of the 1st
  prevMonth: string; // YYYY-MM
  nextMonth: string; // YYYY-MM
  label: string; // e.g. "August 2026"
}

/**
 * Local-time month arithmetic for the calendar grid — built from Date's
 * local-time constructor (never toISOString()) so it can't drift a day
 * near month boundaries the way UTC-based math would.
 */
export function monthBounds(month: string): MonthBounds {
  const [yearStr, monthStr] = month.split("-");
  const year = Number(yearStr);
  const monthIndex = Number(monthStr) - 1;

  const daysInMonth = new Date(year, monthIndex + 1, 0).getDate();
  const firstDow = new Date(year, monthIndex, 1).getDay();
  const prevDate = new Date(year, monthIndex - 1, 1);
  const nextDate = new Date(year, monthIndex + 1, 1);

  return {
    monthStart: `${month}-01`,
    monthEnd: `${month}-${String(daysInMonth).padStart(2, "0")}`,
    daysInMonth,
    firstDow,
    prevMonth: `${prevDate.getFullYear()}-${String(prevDate.getMonth() + 1).padStart(2, "0")}`,
    nextMonth: `${nextDate.getFullYear()}-${String(nextDate.getMonth() + 1).padStart(2, "0")}`,
    label: `${MONTH_NAMES[monthIndex]} ${year}`,
  };
}

export type CalendarDayColor = "future" | "missed" | "skipped" | "taken" | "empty";

/**
 * Day-cell color priority: future days are neutral regardless of data;
 * otherwise the day's worst outcome wins — any missed dose, then any
 * skipped dose, then all-taken. A day with nothing logged stays neutral.
 * Doses still upcoming have no dose_logs row yet, so they never count
 * against today. Matches rx-tracker-web's calendarDayColor.
 */
export function calendarDayColor(
  isFuture: boolean,
  marker: { taken: number; skipped: number; missed: number } | undefined,
): CalendarDayColor {
  if (isFuture) return "future";
  if (!marker) return "empty";
  if (marker.missed > 0) return "missed";
  if (marker.skipped > 0) return "skipped";
  if (marker.taken > 0) return "taken";
  return "empty";
}

export function currentMonth(): string {
  return localDateString().slice(0, 7);
}

export interface CalendarDaySlot {
  logId: string;
  medicationId: string;
  time: string; // "HH:MM"
  displayTime: string; // 12h
  status: DoseLogStatus;
  isLate: boolean;
  lateLabel: string | null;
  takenAt: string | null;
  painLevel: number | null;
  moodLevel: number | null;
  note: string;
  deductedQuantity: number | null;
}

export interface CalendarDayMedicationSummary {
  medicationId: string;
  name: string;
  dose: string | null;
  dose_amount: number | null;
  dose_unit: string | null;
  total: number;
  taken: number;
  late: number;
  skipped: number;
  missed: number;
  slots: CalendarDaySlot[];
}

export interface CalendarDayGroupSummary {
  groupId: string;
  groupName: string;
  medications: CalendarDayMedicationSummary[];
  // as_needed members of this group with no dose_logs row on this date at
  // all — an as_needed dose is never auto-finalized as "missed", so it
  // would otherwise be invisible here once its required groupmates
  // already have a logged/missed entry.
  pendingAsNeeded: CalendarDayPendingMember[];
}

// A schedule-driven occurrence for a date with no dose_logs to report on
// yet (a future date opened via the newly-clickable cells) — no
// taken/skipped/missed status exists, so this is deliberately a narrower
// shape than CalendarDayMedicationSummary rather than one padded with
// zeroed-out counts.
export interface CalendarDayPlannedSlot {
  medicationId: string;
  name: string;
  dose: string | null;
  dose_amount: number | null;
  dose_unit: string | null;
  scheduledTime: string; // "HH:MM"
  displayTime: string;
  isPrn: boolean;
}

export interface CalendarDayPlannedGroup {
  groupId: string;
  groupName: string;
  medications: CalendarDayPlannedSlot[];
}

export interface CalendarDayEndingMedication {
  medicationId: string;
  name: string;
  dose: string | null;
  dose_amount: number | null;
  dose_unit: string | null;
}

export interface CalendarDaySupplyAlert {
  medicationId: string;
  name: string;
  dose: string | null;
  dose_amount: number | null;
  dose_unit: string | null;
  // "out" = nothing on hand and "low" = at/below the low-supply threshold (both
  // shown on today); "runs_out" = projected run-out date; "refill" = the
  // medication's entered next refill date. Mirrors rx-tracker-web.
  kind: "out" | "low" | "runs_out" | "refill";
  quantity: number | null; // units on hand as of today; null = unknown (refill entries only)
  unit: string;
  runoutDate: string; // projected run-out (or the refill date), YYYY-MM-DD
  daysLeft: number; // whole days from today to runoutDate
}

export interface CalendarDayPendingMember {
  medicationId: string;
  name: string;
  dose: string | null;
  dose_amount: number | null;
  dose_unit: string | null;
  // Only set for ungrouped as-needed entries (pendingUngroupedAsNeeded).
  alreadyLogged?: boolean;
}

export interface CalendarDayDetail {
  date: string;
  dayName: string; // e.g. "Friday"
  displayDate: string; // e.g. "August 22, 2026"
  isFuture: boolean;
  // Raw recurring-schedule occurrence counts for this date, with no
  // adjustment for one-off skips or pauses — computed the same way for
  // past, today, and future dates via generateDaySlots. plannedNonRequired
  // reflects actual logged as-needed doses once any exist for the date
  // (past/today); it falls back to the schedule's own PRN-in-group
  // occurrence count for dates with nothing logged yet (typically 0 for a
  // future date).
  plannedRequired: number;
  plannedNonRequired: number;
  // Medications whose end_date falls on this date (natural end-date
  // rollover only — never a separate inactive/discontinued flag).
  endingMedications: CalendarDayEndingMedication[];
  // Medications with inventory tracking that are out of stock (today) or
  // projected to run out on this date, assuming the current schedule holds.
  supplyAlerts: CalendarDaySupplyAlert[];
  medications: CalendarDayMedicationSummary[]; // medications with no single shared group that day
  groups: CalendarDayGroupSummary[]; // medications sharing a group that day, nested under it
  // Eligible ungrouped as_needed medications for this date (past/today
  // only), with `alreadyLogged` set once they have any dose_logs row.
  // They never get a scheduled slot, so without this there'd be no way to
  // log them from the day detail — and as-needed meds can be taken more
  // than once a day, so they stay listed after the first dose.
  pendingUngroupedAsNeeded: CalendarDayPendingMember[];
  // Populated for a future date only: what the recurring schedule plans
  // to generate, since nothing has been logged yet to summarize instead.
  plannedMedications: CalendarDayPlannedSlot[];
  plannedGroups: CalendarDayPlannedGroup[];
}

/**
 * This app never writes a finalized "missed" row for a dose nobody logged,
 * so a past required dose with no row would otherwise vanish from the day
 * (and inflate adherence). Regenerates the day's required slots against its
 * real logs and, for each medication, records as missed the slots still
 * pending past due time + grace — capped by the count-based unlogged total
 * (scheduled − logged) so a same-day schedule edit can't invent misses.
 * Upcoming doses (not yet past grace) are never counted.
 */
function addOverdueMissedSlots(
  day: CalendarDayDetail,
  date: string,
  requiredSlots: DaySlot[],
  dayLogs: CalendarLogRow[],
  medsForDate: Medication[],
  graceMinutes: number,
  groupsById: Map<string, MedicationGroup>,
): void {
  const requiredMeds = medsForDate.filter((m) => !m.as_needed);
  if (requiredMeds.length === 0) return;
  const now = Date.now();
  const withStatus = generateDaySlots(date, requiredMeds, [], [], dayLogs, [], { ignoreDashboardVisibility: true });
  const overdueByMed = new Map<string, DaySlot[]>();
  for (const s of withStatus) {
    if (s.isPrn || s.status !== "pending" || now <= slotDueTime(s, date) + graceMinutes * 60_000) continue;
    overdueByMed.set(s.medicationId, [...(overdueByMed.get(s.medicationId) ?? []), s]);
  }
  const summaries = [...day.medications, ...day.groups.flatMap((g) => g.medications)];
  for (const [medicationId, overdue] of overdueByMed) {
    const scheduled = requiredSlots.filter((s) => s.medicationId === medicationId).length;
    const existing = summaries.find((m) => m.medicationId === medicationId);
    const owed = Math.min(overdue.length, Math.max(0, scheduled - (existing?.total ?? 0)));
    if (owed === 0) continue;
    let summary = existing;
    if (!summary) {
      const med = overdue[0].medication;
      summary = {
        medicationId,
        name: med.name,
        dose: med.dose,
        dose_amount: med.dose_amount,
        dose_unit: med.dose_unit,
        total: 0,
        taken: 0,
        late: 0,
        skipped: 0,
        missed: 0,
        slots: [],
      };
      // Place a brand-new summary in the group its overdue slots belong to
      // (all of them must share one group, like logged doses) so a missed
      // evening dose sits with its groupmates instead of standing alone.
      const slotGroupIds = new Set(
        requiredSlots
          .filter((s) => s.medicationId === medicationId)
          .map((s) => s.groupId ?? null),
      );
      const groupId = slotGroupIds.size === 1 ? [...slotGroupIds][0] : null;
      const target = groupId && groupsById.has(groupId) ? groupId : null;
      if (target) {
        let group = day.groups.find((g) => g.groupId === target);
        if (!group) {
          group = { groupId: target, groupName: groupsById.get(target)!.name, medications: [], pendingAsNeeded: [] };
          day.groups.push(group);
        }
        group.medications.push(summary);
      } else {
        day.medications.push(summary);
      }
    }
    for (const s of overdue.slice(0, owed)) {
      const time = s.scheduledTime.slice(0, 5);
      summary.total++;
      summary.missed++;
      summary.slots.push({
        logId: `unlogged-${medicationId}-${time}`,
        medicationId,
        time,
        displayTime: to12h(time),
        status: "missed",
        isLate: false,
        lateLabel: null,
        takenAt: null,
        painLevel: null,
        moodLevel: null,
        note: "",
        deductedQuantity: null,
      });
    }
  }
}

/**
 * Groups a month's raw dose_logs into per-day, per-medication summaries
 * for the day-detail view, clusters medications sharing a group into
 * `day.groups`, and (new) ensures every date in [monthStart, monthEnd] has
 * an entry — including future ones — annotated with planned
 * required/non-required counts and any medication ending that day.
 *
 * A medication only lands in `day.groups` when *every* dose it logged
 * that day resolves to the exact same group — a medication with a mix of
 * grouped and individual (or multiple different groups') doses the same
 * day is left in the flat `medications` list instead of guessing which
 * single group it "belongs to" for the day.
 */
export function buildDayDetails(
  monthStart: string,
  monthEnd: string,
  todayDate: string,
  logs: CalendarLogRow[],
  graceMinutes: number,
  lateMinutes: number,
  medications: Medication[],
  groups: MedicationGroup[],
  groupMembers: Pick<MedicationGroupMember, "group_id" | "medication_id" | "quantity_per_dose">[],
  // Status events and the COMPLETE dose-change history for these medications
  // (not date-bounded), so past days use the status and dose of that day.
  statusEvents: MedicationStatusEvent[] = [],
  doseChanges: MedicationDoseChange[] = [],
): Record<string, CalendarDayDetail> {
  const eventsByMed = new Map<string, MedicationStatusEvent[]>();
  for (const e of statusEvents) {
    const list = eventsByMed.get(e.medication_id);
    if (list) list.push(e);
    else eventsByMed.set(e.medication_id, [e]);
  }
  const changesByMed = groupDoseChangesByMedication(doseChanges);
  // Future dates have no history to replay and take the current flag, as do
  // medications that never recorded a status event.
  const activeOn = (m: Medication, date: string): boolean => {
    const events = eventsByMed.get(m.id);
    if (date > todayDate || !events || events.length === 0) return m.active;
    return wasActiveOnLocalDate(events, date);
  };
  const doseOn = <M extends { dose: string | null; dose_amount: number | null; dose_unit: string | null }>(
    medicationId: string,
    m: M,
    date: string,
  ): M => {
    const list = changesByMed.get(medicationId);
    return list ? doseAtDate(m, list, date) : m;
  };
  const groupIdByMedTime = new Map<string, string>();
  for (const med of medications) {
    for (const st of med.medication_schedule_times ?? []) {
      if (st.group_id) {
        groupIdByMedTime.set(`${med.id}|${st.reminder_time.slice(0, 5)}`, st.group_id);
      }
    }
  }
  const groupsById = new Map(groups.map((g) => [g.id, g]));
  const medsById = new Map(medications.map((m) => [m.id, m]));
  // Memberships of a deactivated group don't count: `groups` only holds
  // active groups, and generateDaySlots can't produce a slot for them.
  const activeGroupMembers = groupMembers.filter((m) => groupsById.has(m.group_id));
  const groupedMedicationIds = new Set(activeGroupMembers.map((m) => m.medication_id));
  const memberIdsByGroup = new Map<string, string[]>();
  for (const member of activeGroupMembers) {
    const existing = memberIdsByGroup.get(member.group_id) ?? [];
    existing.push(member.medication_id);
    memberIdsByGroup.set(member.group_id, existing);
  }

  // An as-needed medication has no schedule times, so its logs can't be tied
  // to a group through one; a sole active group membership places them.
  const soleGroupIdByAsNeededMed = new Map<string, string>();
  for (const [groupId, ids] of memberIdsByGroup) {
    for (const id of ids) {
      if (!medsById.get(id)?.as_needed) continue;
      soleGroupIdByAsNeededMed.set(id, soleGroupIdByAsNeededMed.has(id) ? "" : groupId);
    }
  }

  const logsByDate = new Map<string, CalendarLogRow[]>();
  for (const log of logs) {
    logsByDate.set(log.scheduled_for_date, [...(logsByDate.get(log.scheduled_for_date) ?? []), log]);
  }

  // Active as-needed members of a group with no log that day — they show as
  // "Log dose" rows inside the group card.
  function pendingAsNeededForDate(date: string, groupId: string, loggedIds: Set<string>): CalendarDayPendingMember[] {
    return (memberIdsByGroup.get(groupId) ?? [])
      .filter((id) => !loggedIds.has(id))
      .map((id) => medsById.get(id))
      .filter((m): m is NonNullable<typeof m> => !!m && m.as_needed && activeOn(m, date))
      .filter(
        (m) =>
          (!m.start_date || date >= m.start_date) &&
          (!m.end_date || date <= m.end_date) &&
          date >= m.created_at.slice(0, 10),
      )
      .map((m) => {
        const dose = doseOn(m.id, m, date);
        return {
          medicationId: m.id,
          name: m.name,
          dose: dose.dose,
          dose_amount: dose.dose_amount,
          dose_unit: dose.dose_unit,
        };
      });
  }

  // Run-out projection: today + whole days of supply left. Already-empty
  // medications are flagged on today. Group-level dose overrides feed the
  // same projection the medication screens use.
  const supplyAlertsByDate = new Map<string, CalendarDaySupplyAlert[]>();
  for (const med of medications) {
    // An unknown count (null) can't be projected — it isn't the same as zero stock.
    if (!med.active || med.as_needed || !med.inventory_enabled || med.starting_quantity == null || med.current_quantity == null) continue;
    const hasSchedule =
      med.schedule_mode === "fixed_times"
        ? (med.medication_schedule_times ?? []).length > 0
        : !!med.interval_hours;
    if (!hasSchedule) continue;
    const overrides: GroupDoseOverride[] = activeGroupMembers
      .filter((m) => m.medication_id === med.id)
      .map((m) => ({
        scheduled_time: groupsById.get(m.group_id)!.scheduled_time,
        quantity_per_dose: m.quantity_per_dose,
      }));
    const daysLeft = daysUntilRunout(med, overrides);
    if (daysLeft === null) continue;
    // Consumption only starts on start_date, so a not-yet-started regimen's
    // supply runs out that many days after it begins, not after today.
    const baseDate = med.start_date && med.start_date > todayDate ? med.start_date : todayDate;
    const runoutDate = addDays(baseDate, daysLeft);
    // The regimen finishes before the supply would run out. A run-out on the
    // final day (end_date is inclusive) is still a shortage, so keep it.
    if (med.end_date && med.end_date < runoutDate) continue;
    const quantity = med.current_quantity;
    const kind = quantity <= 0 ? "out" : quantity <= med.low_supply_threshold ? "low" : "runs_out";
    const date = kind === "runs_out" ? runoutDate : todayDate;
    const list = supplyAlertsByDate.get(date) ?? [];
    list.push({
      medicationId: med.id,
      name: med.name,
      dose: med.dose,
      dose_amount: med.dose_amount,
      dose_unit: med.dose_unit,
      kind,
      quantity,
      unit: med.inventory_unit,
      runoutDate,
      daysLeft: daysBetween(todayDate, runoutDate),
    });
    supplyAlertsByDate.set(date, list);
  }

  // The entered next refill date is marked on its own day, unless that
  // medication is already flagged there by its run-out projection.
  for (const med of medications) {
    if (!med.active || !med.inventory_enabled || !med.next_refill_date) continue;
    if (med.next_refill_date < todayDate) continue;
    const list = supplyAlertsByDate.get(med.next_refill_date) ?? [];
    if (list.some((a) => a.medicationId === med.id)) continue;
    list.push({
      medicationId: med.id,
      name: med.name,
      dose: med.dose,
      dose_amount: med.dose_amount,
      dose_unit: med.dose_unit,
      kind: "refill",
      quantity: med.current_quantity,
      unit: med.inventory_unit,
      runoutDate: med.next_refill_date,
      daysLeft: daysBetween(todayDate, med.next_refill_date),
    });
    supplyAlertsByDate.set(med.next_refill_date, list);
  }

  const result: Record<string, CalendarDayDetail> = {};
  const groupIdsByDateAndMedication = new Map<string, Map<string, Set<string | null>>>();

  function blankDay(date: string): CalendarDayDetail {
    const d = new Date(`${date}T00:00:00`);
    return {
      date,
      dayName: d.toLocaleDateString(undefined, { weekday: "long" }),
      displayDate: d.toLocaleDateString(undefined, { year: "numeric", month: "long", day: "numeric" }),
      isFuture: false,
      plannedRequired: 0,
      plannedNonRequired: 0,
      endingMedications: [],
      supplyAlerts: [],
      medications: [],
      groups: [],
      pendingUngroupedAsNeeded: [],
      plannedMedications: [],
      plannedGroups: [],
    };
  }

  for (const log of logs) {
    const date = log.scheduled_for_date;
    let day = result[date];
    if (!day) {
      day = blankDay(date);
      result[date] = day;
    }

    let med = day.medications.find((m) => m.medicationId === log.medication_id);
    if (!med) {
      const loggedDose = doseOn(log.medication_id, log.medications, date);
      med = {
        medicationId: log.medication_id,
        name: log.medications.name,
        dose: loggedDose.dose,
        dose_amount: loggedDose.dose_amount,
        dose_unit: loggedDose.dose_unit,
        total: 0,
        taken: 0,
        late: 0,
        skipped: 0,
        missed: 0,
        slots: [],
      };
      day.medications.push(med);
    }

    const lateMin = minutesLate(log, lateMinutes);
    med.total++;
    if (log.status === "taken") {
      med.taken++;
      if (lateMin !== null) med.late++;
    } else if (log.status === "skipped") {
      med.skipped++;
    } else if (log.status === "missed") {
      med.missed++;
    }

    const time = log.scheduled_time.slice(0, 5);
    med.slots.push({
      logId: log.id,
      medicationId: log.medication_id,
      time,
      displayTime: to12h(time),
      status: log.status,
      isLate: lateMin !== null,
      lateLabel: lateMin !== null ? formatLate(lateMin) : null,
      takenAt: log.taken_at,
      painLevel: log.pain_level,
      moodLevel: log.mood_level,
      note: log.note,
      deductedQuantity: log.deducted_quantity,
    });

    const groupId =
      groupIdByMedTime.get(`${log.medication_id}|${time}`) ?? (soleGroupIdByAsNeededMed.get(log.medication_id) || null);
    let byMedication = groupIdsByDateAndMedication.get(date);
    if (!byMedication) {
      byMedication = new Map();
      groupIdsByDateAndMedication.set(date, byMedication);
    }
    const ids = byMedication.get(log.medication_id) ?? new Set<string | null>();
    ids.add(groupId);
    byMedication.set(log.medication_id, ids);
  }

  for (const [date, day] of Object.entries(result)) {
    const byMedication = groupIdsByDateAndMedication.get(date) ?? new Map();
    // Every medication with *any* log that day, whichever group bucket (if
    // any) it ended up in — must not also show as pending.
    const loggedMedicationIds = new Set(byMedication.keys());
    // Every group any logged slot resolved to that day — broader than
    // groupBuckets' keys, since a medication with a mix of grouped and
    // individual doses is left out of groupBuckets but its groupmates can
    // still owe a pending member.
    const candidateGroupIds = new Set<string>();
    for (const ids of byMedication.values()) {
      for (const id of ids) {
        if (id) candidateGroupIds.add(id);
      }
    }

    const ungrouped: CalendarDayMedicationSummary[] = [];
    const groupBuckets = new Map<string, CalendarDayMedicationSummary[]>();

    for (const med of day.medications) {
      const ids = byMedication.get(med.medicationId) ?? new Set<string | null>();
      const groupId = ids.size === 1 ? [...ids][0] : null;
      if (groupId && groupsById.has(groupId)) {
        const bucket = groupBuckets.get(groupId) ?? [];
        bucket.push(med);
        groupBuckets.set(groupId, bucket);
      } else {
        ungrouped.push(med);
      }
    }

    day.medications = ungrouped;
    day.groups = [...groupBuckets.entries()].map(([groupId, meds]) => ({
      groupId,
      groupName: groupsById.get(groupId)!.name,
      medications: meds,
      pendingAsNeeded: pendingAsNeededForDate(date, groupId, loggedMedicationIds),
    }));

    for (const groupId of candidateGroupIds) {
      if (groupBuckets.has(groupId) || !groupsById.has(groupId)) continue;
      const pendingAsNeeded = pendingAsNeededForDate(date, groupId, loggedMedicationIds);
      if (pendingAsNeeded.length === 0) continue;
      day.groups.push({
        groupId,
        groupName: groupsById.get(groupId)!.name,
        medications: [],
        pendingAsNeeded,
      });
    }
  }

  // Ensure every date in the visible month has an entry — including future
  // ones, whose day-detail is driven entirely by the recurring schedule
  // since nothing has been logged yet — and annotate every date (past,
  // today, and future alike) with its planned required/non-required
  // counts and any medication ending that day.
  for (let date = monthStart; date <= monthEnd; date = addDays(date, 1)) {
    let day = result[date];
    if (!day) {
      day = blankDay(date);
      result[date] = day;
    }

    const isFuture = date > todayDate;
    day.isFuture = isFuture;

    if (!isFuture) {
      const loggedIds = new Set([
        ...day.medications.map((m) => m.medicationId),
        ...day.groups.flatMap((g) => g.medications.map((m) => m.medicationId)),
      ]);
      day.pendingUngroupedAsNeeded = medications
        .filter(
          (m) =>
            activeOn(m, date) &&
            m.as_needed &&
            !groupedMedicationIds.has(m.id) &&
            (!m.start_date || date >= m.start_date) &&
            (!m.end_date || date <= m.end_date) &&
            date >= m.created_at.slice(0, 10),
        )
        .map((m) => {
          const dose = doseOn(m.id, m, date);
          return {
            medicationId: m.id,
            name: m.name,
            dose: dose.dose,
            dose_amount: dose.dose_amount,
            dose_unit: dose.dose_unit,
            alreadyLogged: loggedIds.has(m.id),
          };
        });
    }

    // A medication with a null start_date has no explicit lower bound in
    // generateDaySlots, so without this it would report planned doses for
    // every date back to month zero — including dates before it even
    // existed. Fall back to its creation date as the effective start.
    const medsForDate = medications
      .filter((m) => activeOn(m, date) && date >= (m.start_date ?? m.created_at.slice(0, 10)))
      .map((m) => doseOn(m.id, m, date));
    const slots = generateDaySlots(date, medsForDate, groups, groupMembers, [], [], {
      ignoreDashboardVisibility: true,
    });
    const requiredSlots = slots.filter((s) => !s.isPrn);
    const prnSlots = slots.filter((s) => s.isPrn);

    if (!isFuture) {
      addOverdueMissedSlots(
        day,
        date,
        requiredSlots,
        logsByDate.get(date) ?? [],
        medsForDate,
        graceMinutes,
        groupsById,
      );
      // Groups created from missed doses need their as-needed members too
      // (e.g. an as-needed Melatonin in the evening group).
      const loggedNow = new Set(
        [...day.medications, ...day.groups.flatMap((g) => g.medications)].map((m) => m.medicationId),
      );
      for (const g of day.groups) {
        if (g.pendingAsNeeded.length === 0) g.pendingAsNeeded = pendingAsNeededForDate(date, g.groupId, loggedNow);
      }
    }

    // Both counts are actual logged totals for the date, topped up with
    // any still-unlogged occurrence per medication — never the current
    // schedule's raw projection alone for a date with logs, and never
    // matched by exact scheduled-time string (medication_schedule_times
    // get deleted and reinserted on every edit, so a dose logged under a
    // medication's *old* time would no longer match a slot generated from
    // its *new* time and get double-counted as "still unlogged" on top of
    // the dose that's already counted). Instead, per medication, the
    // top-up is `max(0, currently-scheduled slot count − already-logged
    // count)` — count-based, not keyed by time — so a same-day schedule
    // edit can't inflate the total, while a medication with more than one
    // required slot a day (e.g. twice-daily) still keeps its still-
    // unlogged evening slot planned after only its morning dose is
    // logged.
    //
    // Known limitation: because the top-up is a per-medication count, not
    // matched to which slot is actually still open, a dose logged off-
    // schedule ("Log at a custom time instead", which doesn't require
    // picking one of the remaining unlogged slots) can make this display
    // total read as fully accounted for while a real slot for that
    // medication is still unlogged. This is purely a cosmetic total — the
    // dashboard/calendar's actual per-slot status and reminders don't use
    // it — and disambiguating would require matching logs to slots by
    // scheduled time again, reintroducing the stale-time-string bug this
    // count-based approach was written to avoid. Matches rx-tracker-web's
    // lib/calendar.ts.
    const sumTotals = (meds: CalendarDayMedicationSummary[], asNeeded: boolean) =>
      meds.reduce(
        (n, m) => n + ((medsById.get(m.medicationId)?.as_needed ?? false) === asNeeded ? m.total : 0),
        0,
      );
    const loggedRequired =
      sumTotals(day.medications, false) + day.groups.reduce((n, g) => n + sumTotals(g.medications, false), 0);
    const loggedNonRequired =
      sumTotals(day.medications, true) + day.groups.reduce((n, g) => n + sumTotals(g.medications, true), 0);
    const loggedCountsByMed = new Map<string, number>();
    for (const m of [...day.medications, ...day.groups.flatMap((g) => g.medications)]) {
      loggedCountsByMed.set(m.medicationId, m.total);
    }
    const unloggedCountFor = (slotsForMetric: typeof requiredSlots) => {
      const scheduledCountsByMed = new Map<string, number>();
      for (const s of slotsForMetric) {
        scheduledCountsByMed.set(s.medicationId, (scheduledCountsByMed.get(s.medicationId) ?? 0) + 1);
      }
      let total = 0;
      for (const [medicationId, scheduledCount] of scheduledCountsByMed) {
        const loggedCount = loggedCountsByMed.get(medicationId) ?? 0;
        total += Math.max(0, scheduledCount - loggedCount);
      }
      return total;
    };
    day.plannedRequired = loggedRequired + unloggedCountFor(requiredSlots);
    day.plannedNonRequired = loggedNonRequired + unloggedCountFor(prnSlots);

    day.supplyAlerts = supplyAlertsByDate.get(date) ?? [];

    day.endingMedications = medications
      .filter((m) => m.end_date === date)
      .map((m) => {
        const dose = doseOn(m.id, m, date);
        return {
          medicationId: m.id,
          name: m.name,
          dose: dose.dose,
          dose_amount: dose.dose_amount,
          dose_unit: dose.dose_unit,
        };
      });

    // Future dates plan every slot. Today plans only what's still
    // unlogged — per medication, the earliest slots are treated as already
    // covered by its logged doses (count-based, like the totals above) — so
    // the detail lists the whole day's schedule and shrinks as doses land.
    if (isFuture || date === todayDate) {
      const ungroupedPlanned: CalendarDayPlannedSlot[] = [];
      const byGroup = new Map<string, CalendarDayPlannedSlot[]>();
      const orderedSlots = [...slots].sort((a, b) => a.scheduledTime.localeCompare(b.scheduledTime));
      // Slots already covered by a logged dose (today only). Logs are
      // matched to a slot with the same time first; any log whose time no
      // longer exists in the schedule (e.g. edited since) falls back to
      // covering the earliest remaining slot, count-based as above.
      const covered = new Set<(typeof orderedSlots)[number]>();
      if (!isFuture) {
        const loggedTimesByMed = new Map<string, string[]>();
        for (const m of [...day.medications, ...day.groups.flatMap((g) => g.medications)]) {
          loggedTimesByMed.set(m.medicationId, m.slots.map((s) => s.time));
        }
        for (const [medicationId, times] of loggedTimesByMed) {
          const medSlots = orderedSlots.filter((s) => s.medicationId === medicationId);
          let unmatched = 0;
          for (const time of times) {
            const match = medSlots.find((s) => !covered.has(s) && s.scheduledTime === time);
            if (match) covered.add(match);
            else unmatched++;
          }
          for (const s of medSlots) {
            if (unmatched === 0) break;
            if (!covered.has(s)) {
              covered.add(s);
              unmatched--;
            }
          }
        }
      }
      // Group as-needed members with no log are already listed (with a
      // Log dose action) via pendingAsNeeded.
      const pendingGroupPrnIds = new Set(
        isFuture ? [] : day.groups.flatMap((g) => g.pendingAsNeeded.map((p) => p.medicationId)),
      );
      for (const slot of orderedSlots) {
        if (covered.has(slot)) continue;
        if (slot.isPrn && pendingGroupPrnIds.has(slot.medicationId)) continue;
        const planned: CalendarDayPlannedSlot = {
          medicationId: slot.medicationId,
          name: slot.medicationName,
          dose: slot.dose,
          dose_amount: medsById.get(slot.medicationId)?.dose_amount ?? null,
          dose_unit: medsById.get(slot.medicationId)?.dose_unit ?? null,
          scheduledTime: slot.scheduledTime,
          displayTime: to12h(slot.scheduledTime),
          isPrn: slot.isPrn,
        };
        if (slot.groupId) {
          const bucket = byGroup.get(slot.groupId) ?? [];
          bucket.push(planned);
          byGroup.set(slot.groupId, bucket);
        } else {
          ungroupedPlanned.push(planned);
        }
      }
      day.plannedMedications = ungroupedPlanned;
      day.plannedGroups = [...byGroup.entries()].map(([groupId, meds]) => ({
        groupId,
        groupName: groupsById.get(groupId)?.name ?? "",
        medications: meds,
      }));
    }
  }

  return result;
}

export interface CalendarDayStats {
  taken: number; // includes late doses — a late dose is still taken
  late: number;
  skipped: number;
  missed: number;
}

function allSlots(day: CalendarDayDetail): { medicationId: string; slot: CalendarDaySlot }[] {
  return [...day.medications, ...day.groups.flatMap((g) => g.medications)].flatMap((med) =>
    med.slots.map((slot) => ({ medicationId: med.medicationId, slot })),
  );
}

/**
 * Per-day outcome counts from the same day-detail data the detail sheet
 * uses, so the grid's L badge, the sheet labels, and the month summary
 * can't disagree. `excludedIds` (PRN or adherence-tracking-off medications)
 * are left out unless `includeAsNeeded` is set; the grid badges include them (matching the
 * T/S/M markers), the adherence summary doesn't. Ported from
 * rx-tracker-web's lib/calendar.ts.
 */
export function summarizeDay(
  day: CalendarDayDetail,
  excludedIds: ReadonlySet<string>,
  includeAsNeeded: boolean,
): CalendarDayStats {
  const stats: CalendarDayStats = { taken: 0, late: 0, skipped: 0, missed: 0 };
  for (const { medicationId, slot } of allSlots(day)) {
    if (!includeAsNeeded && excludedIds.has(medicationId)) continue;
    if (slot.status === "taken") {
      stats.taken++;
      if (slot.isLate) stats.late++;
    } else if (slot.status === "skipped") stats.skipped++;
    else if (slot.status === "missed") stats.missed++;
  }
  return stats;
}

export interface CalendarMonthSummary extends CalendarDayStats {
  required: number; // resolved required doses (taken + skipped + missed) up to today
  adherencePct: number | null; // null when nothing is resolved yet
}

/**
 * Month totals for days up to and including `todayDate` (local
 * YYYY-MM-DD strings, compared lexicographically). Future days are
 * ignored and doses still pending have no log row, so neither can lower
 * adherence. Same formula as computeAdherence: taken / resolved required.
 */
export function summarizeMonth(
  dayDetails: Record<string, CalendarDayDetail>,
  todayDate: string,
  excludedIds: ReadonlySet<string>,
): CalendarMonthSummary {
  const total: CalendarDayStats = { taken: 0, late: 0, skipped: 0, missed: 0 };
  for (const [date, day] of Object.entries(dayDetails)) {
    if (date > todayDate) continue;
    const s = summarizeDay(day, excludedIds, false);
    total.taken += s.taken;
    total.late += s.late;
    total.skipped += s.skipped;
    total.missed += s.missed;
  }
  const required = total.taken + total.skipped + total.missed;
  return {
    ...total,
    required,
    adherencePct: required === 0 ? null : Math.round((total.taken / required) * 100),
  };
}
