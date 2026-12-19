import { supabase } from "@/lib/supabase/client";
import { getDoseChanges, getStatusEvents } from "@/lib/medications";
import { doseAtDate, localDateOfTimestamp, groupDoseChangesByMedication } from "@/lib/dose-at-date";
import { getUserProfile } from "@/lib/user-profile";
import { formatMedicationNameDose } from "@/lib/utils";
import type { Medication, DoseLog, StandalonePainMoodLog } from "@/lib/types/medications";
import type { Period, Data, Reading, Change } from "./wellbeing";

async function pages<T>(run: (from: number, to: number) => PromiseLike<{ data: unknown; error: unknown }>) {
  const rows: T[] = [];
  for (;;) {
    const { data, error } = await run(rows.length, rows.length + 499);
    if (error) throw error;
    const batch = data as T[];
    rows.push(...batch);
    if (batch.length < 500) return rows;
  }
}

export async function loadReadings(
  profileId: string | null,
  name: string | undefined,
  medications: Medication[],
  { start, end }: Period,
): Promise<Data> {
  const meds = new Map(medications.filter((m) => m.profile_id === profileId).map((m) => [m.id, m]));
  const ids = [...meds.keys()];
  const until = new Date(end + "T00:00:00");
  until.setDate(until.getDate() + 1);
  const [owner, changes, statuses, doses, logs, linkedLogs] = await Promise.all([
    profileId ? null : getUserProfile(),
    getDoseChanges(ids),
    getStatusEvents(ids),
    ids.length
      ? pages<DoseLog>((from, to) =>
          supabase
            .from("dose_logs")
            .select(
              "id,medication_id,scheduled_for_date,scheduled_time,pain_level,mood_level,note,feedback_edited_at",
            )
            .in("medication_id", ids)
            .gte("scheduled_for_date", start)
            .lte("scheduled_for_date", end)
            .order("id")
            .range(from, to),
        )
      : [],
    pages<StandalonePainMoodLog>((from, to) => {
      const q = supabase
        .from("standalone_pain_mood_logs")
        .select("*")
        .gte("logged_at", new Date(start + "T00:00:00").toISOString())
        .lt("logged_at", until.toISOString());
      q.is("medication_id", null);
      return (profileId ? q.eq("profile_id", profileId) : q.is("profile_id", null)).order("id").range(from, to);
    }),
    ids.length
      ? pages<StandalonePainMoodLog>((from, to) => {
          const q = supabase
            .from("standalone_pain_mood_logs")
            .select("*")
            .gte("logged_at", new Date(start + "T00:00:00").toISOString())
            .lt("logged_at", until.toISOString());
          return q.in("medication_id", ids).order("id").range(from, to);
        })
      : [],
  ]);
  const patient =
    name || [owner?.first_name, owner?.last_name].filter(Boolean).join(" ") || owner?.display_name || "My profile";
  const byMed = groupDoseChangesByMedication(changes);
  function label(id: string | null, date: string) {
    const med = id && meds.get(id);
    return med
      ? formatMedicationNameDose(doseAtDate(med, byMed.get(med.id) ?? [], date))
      : id
        ? "Medication unavailable"
        : "Independent";
  }
  const rows: Reading[] = [];
  for (const d of doses) {
    const date = d.scheduled_for_date,
      time = d.scheduled_time.slice(0, 5);
    rows.push({
      id: d.id,
      source: "dose",
      medicationId: d.medication_id,
      date,
      time,
      loggedAt: new Date(date + "T" + time).toISOString(),
      pain: d.pain_level,
      mood: d.mood_level,
      label: label(d.medication_id, date),
      note: d.note ?? "",
      tags: [],
      editedAt: d.feedback_edited_at,
    });
  }
  for (const l of [...logs, ...linkedLogs]) {
    if (l.medication_id && !meds.has(l.medication_id)) continue;
    const dt = new Date(l.logged_at),
      date = localDateOfTimestamp(l.logged_at);
    rows.push({
      id: l.id,
      source: "standalone",
      medicationId: l.medication_id,
      date,
      time: dt.toTimeString().slice(0, 5),
      loggedAt: dt.toISOString(),
      pain: l.pain_level,
      mood: l.mood_level,
      label: label(l.medication_id, date),
      note: l.note ?? "",
      tags: l.tags?.split(",").filter(Boolean) ?? [],
      editedAt: l.updated_at,
    });
  }
  const events: Change[] = [];
  for (const m of meds.values()) {
    if (m.start_date)
      events.push({
        date: m.start_date,
        medicationId: m.id,
        label: label(m.id, m.start_date) + (m.replaces_medication_id ? " · Replacement started" : " · Started"),
      });
  }
  for (const change of changes) {
    const date = localDateOfTimestamp(change.changed_at);
    const old = [change.old_dose_amount, change.old_dose_unit].filter(Boolean).join(" ");
    const next = [change.new_dose_amount, change.new_dose_unit].filter(Boolean).join(" ");
    events.push({
      date,
      medicationId: change.medication_id,
      label:
        meds.get(change.medication_id)?.name +
        " · Dose changed " +
        (old || "unknown") +
        " to " +
        (next || "unknown"),
    });
  }
  for (const s of statuses) {
    const date = localDateOfTimestamp(s.event_at);
    events.push({
      date,
      medicationId: s.medication_id,
      label: label(s.medication_id, date) + " · " + (s.event === "resumed" ? "Resumed" : "Discontinued"),
    });
  }
  return {
    patient,
    rows: rows.sort((a, b) => b.loggedAt.localeCompare(a.loggedAt)),
    changes: events.sort((a, b) => a.date.localeCompare(b.date)),
  };
}
