// Whether a medication was in use on any day of a date range. A medication
// is active from its start date until a "discontinued" event, and again
// from each "resumed" event until the next discontinue.

export interface MedicationStatusEventLike {
  event: string;
  event_at: string;
}

const DAY_MS = 86_400_000;

function dayNumber(date: string): number {
  const [y, m, d] = date.slice(0, 10).split("-").map(Number);
  return Math.round(Date.UTC(y, m - 1, d) / DAY_MS);
}

// Status events are timestamptz values, so convert to the viewer's local
// calendar date (matching the local start/range dates) before comparing.
function eventDayNumber(eventAt: string): number {
  if (!eventAt.includes("T")) return dayNumber(eventAt);
  const d = new Date(eventAt);
  if (Number.isNaN(d.getTime())) return dayNumber(eventAt);
  return Math.round(Date.UTC(d.getFullYear(), d.getMonth(), d.getDate()) / DAY_MS);
}

// `courseEnd` is the medication's end_date, the last day it is usable.
// Medications with no start date can't be placed in time, so they count as
// active.
export function wasActiveDuring(
  startDate: string | null,
  events: MedicationStatusEventLike[],
  rangeStart: string,
  rangeEnd: string,
  courseEnd: string | null = null,
): boolean {
  if (!startDate) return true;
  const from = dayNumber(rangeStart);
  if (courseEnd && dayNumber(courseEnd) < from) return false;
  const end = dayNumber(rangeEnd);
  const sorted = events
    .filter((e) => e.event === "discontinued" || e.event === "resumed")
    .sort((a, b) => a.event_at.localeCompare(b.event_at));

  let activeFrom: number | null = dayNumber(startDate);
  for (const e of sorted) {
    const day = eventDayNumber(e.event_at);
    if (day > end) break;
    if (e.event === "discontinued" && activeFrom !== null) {
      if (day >= from && activeFrom <= day) return true;
      activeFrom = null;
    } else if (e.event === "resumed" && activeFrom === null) {
      activeFrom = day;
    }
  }
  return activeFrom !== null && activeFrom <= end;
}

// Days a medication was actually in use, summed over its active stretches
// up to `asOf` (inclusive; a day shared by two stretches counts once).
// Port of rx-tracker-web's activeDaysOnMedication.
export function activeDaysOnMedication(
  startDate: string | null,
  events: MedicationStatusEventLike[],
  asOf: string,
): number | null {
  if (!startDate) return null;
  const end = dayNumber(asOf);
  const sorted = events
    .filter((e) => e.event === "discontinued" || e.event === "resumed")
    .sort((a, b) => a.event_at.localeCompare(b.event_at));

  const stretches: [number, number][] = [];
  let activeFrom: number | null = dayNumber(startDate);
  for (const e of sorted) {
    const day = eventDayNumber(e.event_at);
    if (day > end) break;
    if (e.event === "discontinued" && activeFrom !== null) {
      stretches.push([activeFrom, day]);
      activeFrom = null;
    } else if (e.event === "resumed" && activeFrom === null) {
      activeFrom = day;
    }
  }
  if (activeFrom !== null) stretches.push([activeFrom, end]);

  let total = 0;
  let coveredUntil = -Infinity;
  for (const [from, to] of stretches) {
    if (to < from) continue;
    total += to - Math.max(from, coveredUntil + 1) + 1;
    coveredUntil = Math.max(coveredUntil, to);
  }
  return total;
}

// ── Calendar-day replay ─────────────────────────────────────────────
// Port of rx-tracker-web's wasActiveOnLocalDate (lib/medication-days.ts).

function localDateOf(timestamp: string): string {
  if (!timestamp.includes("T")) return timestamp.slice(0, 10);
  const d = new Date(timestamp);
  if (Number.isNaN(d.getTime())) return timestamp.slice(0, 10);
  const mm = String(d.getMonth() + 1).padStart(2, "0");
  const dd = String(d.getDate()).padStart(2, "0");
  return `${d.getFullYear()}-${mm}-${dd}`;
}

function nextLocalDate(date: string): string {
  const [y, m, d] = date.split("-").map(Number);
  const next = new Date(y, m - 1, d + 1);
  const mm = String(next.getMonth() + 1).padStart(2, "0");
  const dd = String(next.getDate()).padStart(2, "0");
  return `${next.getFullYear()}-${mm}-${dd}`;
}

// A backdated "last day taking it" is stored as 23:59:59 local that day. Only
// that end-of-day stamp means "still active through this day"; a discontinue
// stamped at an actual moment (today, now) stops the medication on that day.
function isEndOfLocalDay(timestamp: string): boolean {
  if (!timestamp.includes("T")) return false;
  const d = new Date(timestamp);
  return !Number.isNaN(d.getTime()) && d.getHours() === 23 && d.getMinutes() === 59 && d.getSeconds() === 59;
}

// The first local date on which a status event's new state applies.
function effectiveFromDate(e: MedicationStatusEventLike): string {
  const day = localDateOf(e.event_at);
  return e.event === "discontinued" && isEndOfLocalDay(e.event_at) ? nextLocalDate(day) : day;
}

/**
 * Whether one medication's status events leave it active on a local calendar
 * `date` (YYYY-MM-DD). Replays events in order; the latest event whose effect
 * has started by `date` decides. No such event means the default state
 * (active). `events` must all belong to the same medication.
 */
export function wasActiveOnLocalDate(events: MedicationStatusEventLike[], date: string): boolean {
  const sorted = events
    .filter((e) => e.event === "discontinued" || e.event === "resumed")
    .sort((a, b) => a.event_at.localeCompare(b.event_at));
  let active = true;
  for (const e of sorted) {
    if (effectiveFromDate(e) <= date) active = e.event !== "discontinued";
  }
  return active;
}
