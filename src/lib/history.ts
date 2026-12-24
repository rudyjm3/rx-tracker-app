// History rows: saved dose_logs plus the missed doses that have no row. This
// app never writes a "missed" log, so those come from the same day-detail
// builder the calendar uses, which keeps the two screens in agreement.
import type { CalendarDayDetail } from "@/lib/calendar";
import type { CalendarLogRow } from "@/lib/dose-logs";

export interface UnloggedMissedRow {
  id: string;
  medication_id: string;
  scheduled_for_date: string;
  scheduled_time: string; // "HH:MM"
  name: string;
  dose: string | null;
}

export type HistoryRow = { kind: "log"; log: CalendarLogRow } | ({ kind: "missed" } & UnloggedMissedRow);

function sortKey(row: HistoryRow): string {
  const r = row.kind === "log" ? row.log : row;
  return `${r.scheduled_for_date} ${r.scheduled_time.slice(0, 5)}`;
}

/** Most recent first, limited to `medicationIds`. */
export function buildHistoryRows(
  logs: CalendarLogRow[],
  dayDetails: Record<string, CalendarDayDetail>,
  medicationIds: ReadonlySet<string>,
): HistoryRow[] {
  const rows: HistoryRow[] = logs
    .filter((log) => medicationIds.has(log.medication_id))
    .map((log) => ({ kind: "log", log }));

  for (const day of Object.values(dayDetails)) {
    for (const med of [...day.medications, ...day.groups.flatMap((g) => g.medications)]) {
      if (!medicationIds.has(med.medicationId)) continue;
      for (const slot of med.slots) {
        if (!slot.logId.startsWith("unlogged-")) continue;
        rows.push({
          kind: "missed",
          id: `${day.date}-${slot.logId}`,
          medication_id: med.medicationId,
          scheduled_for_date: day.date,
          scheduled_time: slot.time,
          name: med.name,
          dose: med.dose,
        });
      }
    }
  }

  return rows.sort((a, b) => sortKey(b).localeCompare(sortKey(a)));
}
