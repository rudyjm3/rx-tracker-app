// Condenses a report period's missed and skipped doses into one row per
// medication: a count and the first/last date for each status. Pure (no
// imports) so `node --test` can run it and the app can keep a hand-copied
// twin at src/lib/missed-dose-summary.ts — keep the two files identical.

export type MissedDoseStatus = "missed" | "skipped";

export interface MissedDoseInput<M extends { id: string }> {
  medication: M;
  /** Local calendar date, YYYY-MM-DD. */
  date: string;
  status: MissedDoseStatus;
}

export interface StatusRange {
  count: number;
  /** Earliest date with this status, YYYY-MM-DD. */
  first: string;
  /** Latest date with this status, YYYY-MM-DD. */
  last: string;
}

export interface MissedDoseSummaryRow<M extends { id: string }> {
  medication: M;
  missed: StatusRange | null;
  skipped: StatusRange | null;
}

function addTo(range: StatusRange | null, date: string): StatusRange {
  if (!range) return { count: 1, first: date, last: date };
  return {
    count: range.count + 1,
    first: date < range.first ? date : range.first,
    last: date > range.last ? date : range.last,
  };
}

/**
 * One row per medication that has at least one missed or skipped dose.
 * Sorted by missed count (most first), then skipped count, then name, so the
 * medications with the most missed doses lead the section.
 */
export function summarizeMissedDoses<M extends { id: string; name?: string }>(
  rows: MissedDoseInput<M>[],
): MissedDoseSummaryRow<M>[] {
  const byMedication = new Map<string, MissedDoseSummaryRow<M>>();
  for (const row of rows) {
    let entry = byMedication.get(row.medication.id);
    if (!entry) {
      entry = { medication: row.medication, missed: null, skipped: null };
      byMedication.set(row.medication.id, entry);
    }
    if (row.status === "missed") entry.missed = addTo(entry.missed, row.date);
    else entry.skipped = addTo(entry.skipped, row.date);
  }
  return [...byMedication.values()].sort(
    (a, b) =>
      (b.missed?.count ?? 0) - (a.missed?.count ?? 0) ||
      (b.skipped?.count ?? 0) - (a.skipped?.count ?? 0) ||
      (a.medication.name ?? "").localeCompare(b.medication.name ?? ""),
  );
}

/** True when the report period spans more than one calendar year. */
export function periodCrossesYear(startDate: string, endDate: string): boolean {
  return startDate.slice(0, 4) !== endDate.slice(0, 4);
}

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

/** "Nov 24", or "Nov 24, 2026" when the year is wanted. Parses the string directly (no timezone math). */
export function formatCompactDate(date: string, includeYear: boolean): string {
  const [y, m, d] = date.slice(0, 10).split("-").map(Number);
  const base = `${MONTHS[(m ?? 1) - 1] ?? "?"} ${d}`;
  return includeYear ? `${base}, ${y}` : base;
}

/** "11 doses · Nov 1 – Nov 24", "1 dose · Nov 9", or "—" when there are none. */
export function formatStatusRange(range: StatusRange | null, includeYear: boolean): string {
  if (!range) return "—";
  const noun = range.count === 1 ? "dose" : "doses";
  const first = formatCompactDate(range.first, includeYear);
  if (range.first === range.last) return `${range.count} ${noun} · ${first}`;
  return `${range.count} ${noun} · ${first} – ${formatCompactDate(range.last, includeYear)}`;
}

/**
 * True when any row's medication is outside `eligibleIds` (the medications
 * the adherence tiles count). Drives the footer note, since the section's
 * population is wider than the tiles'.
 */
export function includesMedicationsOutside<M extends { id: string }>(
  summary: MissedDoseSummaryRow<M>[],
  eligibleIds: Set<string>,
): boolean {
  return summary.some((row) => !eligibleIds.has(row.medication.id));
}
