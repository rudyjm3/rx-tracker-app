// The prescribed dose a medication had on a given local calendar day,
// derived from its COMPLETE dose-change history (never snapshotted per log),
// so backdating or re-dating a change automatically corrects every past day.
//
// Pure TS with no `@/` imports so `node --test` can run it; hand-copied to
// the app (src/lib/dose-at-date.ts).

export interface DoseChangeLike {
  id?: string;
  changed_at: string;
  old_dose_amount: number | string | null;
  old_dose_unit: string | null;
  new_dose_amount: number | string | null;
  new_dose_unit: string | null;
}

export interface DoseCarrier {
  dose: string | null;
  dose_amount: number | null;
  dose_unit: string | null;
}

// Local YYYY-MM-DD of a stored timestamptz; bare dates pass through.
export function localDateOfTimestamp(timestamp: string): string {
  if (!timestamp.includes("T")) return timestamp.slice(0, 10);
  const d = new Date(timestamp);
  if (Number.isNaN(d.getTime())) return timestamp.slice(0, 10);
  const mm = String(d.getMonth() + 1).padStart(2, "0");
  const dd = String(d.getDate()).padStart(2, "0");
  return `${d.getFullYear()}-${mm}-${dd}`;
}

function toAmount(value: number | string | null): number | null {
  if (value === null || value === "") return null;
  const n = Number(value);
  return Number.isFinite(n) ? n : null;
}

function sortChanges<C extends DoseChangeLike>(changes: C[]): C[] {
  return [...changes].sort((a, b) => {
    const byTime = a.changed_at.localeCompare(b.changed_at);
    if (byTime !== 0) return byTime;
    return (a.id ?? "").localeCompare(b.id ?? "");
  });
}

/**
 * Returns the medication's dose fields as of `localDate`:
 * - no changes → the current dose;
 * - before the first change → that change's old dose;
 * - otherwise → the new dose of the latest change on or before the date
 *   (a change counts from its own local day, inclusive).
 * `changes` must be the medication's complete history, not a date window.
 */
export function doseAtDate<M extends DoseCarrier>(
  medication: M,
  changes: DoseChangeLike[],
  localDate: string,
): M {
  if (changes.length === 0) return medication;
  const sorted = sortChanges(changes);

  let amount: number | null;
  let unit: string | null;
  const first = sorted[0];
  if (localDateOfTimestamp(first.changed_at) > localDate) {
    amount = toAmount(first.old_dose_amount);
    unit = first.old_dose_unit;
  } else {
    let latest = first;
    for (const c of sorted) {
      if (localDateOfTimestamp(c.changed_at) <= localDate) latest = c;
      else break;
    }
    amount = toAmount(latest.new_dose_amount);
    unit = latest.new_dose_unit;
  }

  const cleanUnit = unit && unit.trim() !== "" ? unit.trim() : null;
  return {
    ...medication,
    dose_amount: amount,
    dose_unit: cleanUnit,
    dose: amount === null ? medication.dose : [amount, cleanUnit].filter((p) => p !== null && p !== "").join(" "),
  };
}

export function groupDoseChangesByMedication<C extends DoseChangeLike & { medication_id: string }>(
  changes: C[],
): Map<string, C[]> {
  const byMed = new Map<string, C[]>();
  for (const c of changes) {
    const list = byMed.get(c.medication_id);
    if (list) list.push(c);
    else byMed.set(c.medication_id, [c]);
  }
  return byMed;
}

/**
 * Re-labels joined dose-log rows (`row.medications`) with the dose the
 * medication had on each row's own scheduled day. Rows whose medication has
 * no dose changes are returned untouched.
 */
export function withDoseAtDate<
  R extends { medication_id: string; scheduled_for_date: string; medications: DoseCarrier },
>(rows: R[], changes: (DoseChangeLike & { medication_id: string })[]): R[] {
  if (changes.length === 0) return rows;
  const byMed = groupDoseChangesByMedication(changes);
  return rows.map((row) => {
    const medChanges = byMed.get(row.medication_id);
    if (!medChanges) return row;
    return { ...row, medications: doseAtDate(row.medications, medChanges, row.scheduled_for_date) } as R;
  });
}
