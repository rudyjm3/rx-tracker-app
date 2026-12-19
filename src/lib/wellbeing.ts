// Shared with the mobile app. Use calendar days, not elapsed 24-hour periods across DST.
export type Metric = "pain" | "mood";
export type Mode = Metric | "compare";
export const modes = { pain: "Pain", mood: "Mood", compare: "Compare" };
export const ranges = ["Today", "7 days", "30 days", "90 days", "Custom"];
export type Reading = {
  id: string;
  source: "dose" | "standalone";
  date: string;
  time: string;
  loggedAt: string;
  medicationId: string | null;
  label: string;
  pain: number | null;
  mood: number | null;
  note: string;
  tags: string[];
  editedAt: string | null;
};
export type Change = { date: string; medicationId: string; label: string };
export type Data = { rows: Reading[]; changes: Change[]; patient: string };
export type Period = { start: string; end: string };
export const colors = { pain: "#c74b10", mood: "#1765cc" };
export const keyOf = (row: Reading) => row.source + ":" + row.id;
export const titleFor = (mode: Mode) => (mode === "compare" ? "Pain & mood" : modes[mode]);
export const dateLabel = (date: string) =>
  new Date(date + "T12:00:00").toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" });
export function clock(time: string) {
  const hour = Number(time.slice(0, 2));
  return (hour % 12 || 12) + time.slice(2, 5) + (hour < 12 ? " AM" : " PM");
}
const dayNumber = (date: string) => Date.parse(date + "T00:00:00Z") / 86400000;
export function periodFor(range: string, today: string): Period {
  const days = parseInt(range, 10) || 1;
  return { start: new Date((dayNumber(today) - days + 1) * 86400000).toISOString().slice(0, 10), end: today };
}
export function validPeriod({ start, end }: Period, today: string) {
  return (
    [start, end].every(
      (d) =>
        /^\d{4}-\d{2}-\d{2}$/.test(d) &&
        Number.isFinite(dayNumber(d)) &&
        new Date(dayNumber(d) * 86400000).toISOString().startsWith(d),
    ) &&
    start <= end &&
    end <= today
  );
}
export const options = {
  summary: "Summary statistics",
  graph: "Graph",
  history: "Detailed history",
  comments: "Comments",
  tags: "Mood tags",
  changes: "Medication changes",
  insights: "Comparison insights",
  independent: "Include independent readings",
};
export const defaults = {
  summary: true,
  graph: true,
  history: true,
  comments: true,
  tags: true,
  changes: true,
  insights: true,
  independent: false,
};
export type Options = typeof defaults;
export type Point = { date: string; key?: string; value: number; x: number; y: number; metric: Metric };
export type Selection = { date: string; key?: string };
const mean = (values: number[]) => values.reduce((a, b) => a + b, 0) / values.length;
function insight(pairs: number[][]) {
  const n = pairs.length;
  const prefix = n + " days with both scores. ";
  if (n < 7) return prefix + "At least 7 paired days are needed to compare.";
  const x = mean(pairs.map((p) => p[0])),
    y = mean(pairs.map((p) => p[1]));
  let xy = 0,
    xx = 0,
    yy = 0;
  for (const [a, b] of pairs) {
    xy += (a - x) * (b - y);
    xx += (a - x) ** 2;
    yy += (b - y) ** 2;
  }
  if (xx < 1e-10 || yy < 1e-10) return prefix + "Too little variation to compare.";
  const r = xy / Math.sqrt(xx * yy);
  return (
    prefix +
    "Daily means (Pearson r = " +
    r.toFixed(2) +
    "). " +
    (Math.abs(r) < 0.3
      ? "Little linear association."
      : r < 0
        ? "Higher pain tended to coincide with lower mood."
        : "Higher pain tended to coincide with higher mood.") +
    " Association does not establish cause."
  );
}
export function buildTrend(data: Data, mode: Mode, filter: string, period: Period, includeIndependent = false) {
  const { start, end } = period,
    single = start === end;
  const metrics: Metric[] = mode === "compare" ? ["pain", "mood"] : [mode];
  const inRange = (date: string) => date >= start && date <= end;
  const rows = data.rows.filter(
    (r) =>
      inRange(r.date) &&
      (filter === "all" ||
        r.medicationId === filter ||
        (!r.medicationId && (filter === "independent" || includeIndependent))) &&
      metrics.some((m) => r[m] != null),
  );
  const days = new Map<string, { pain: number[]; mood: number[] }>();
  for (const row of rows) {
    const day = days.get(row.date) ?? { pain: [], mood: [] };
    for (const m of metrics) {
      const value = row[m];
      if (value != null) day[m].push(value);
    }
    days.set(row.date, day);
  }
  const span = dayNumber(end) - dayNumber(start);
  const xFor = (date: string, time = "12:00") =>
    26 +
    312 *
      (single
        ? (Number(time.slice(0, 2)) * 60 + Number(time.slice(3, 5))) / 1440
        : (dayNumber(date) - dayNumber(start)) / span);
  const ticks = single
    ? ["12am", "6am", "Noon", "6pm", "12am"].map((label, i) => ({ label, x: 26 + 78 * i }))
    : Array.from({ length: Math.min(span, 4) + 1 }, (_, i) => {
        const date = new Date((dayNumber(start) + Math.round((i * span) / Math.min(span, 4))) * 86400000)
          .toISOString()
          .slice(0, 10);
        return { label: date.slice(5).replace("-", "/"), x: xFor(date) };
      });
  const changes = data.changes
    .filter((c) => inRange(c.date) && (filter === "all" || c.medicationId === filter))
    .map((c) => ({ ...c, x: xFor(c.date) }));
  const series = metrics.map((metric) => {
    const points: Point[] = [];
    const values: number[] = [];
    function add(date: string, value: number, row?: Reading) {
      points.push({
        metric,
        date,
        key: row && keyOf(row),
        value,
        x: xFor(date, row?.time),
        y: 14 + (10 - value) * 16,
      });
    }
    for (const row of rows) {
      const value = row[metric];
      if (value == null) continue;
      values.push(value);
      if (single) add(row.date, value, row);
    }
    if (!single) for (const [date, day] of days) if (day[metric].length) add(date, mean(day[metric]));
    points.sort((a, b) => a.x - b.x);
    const stat = values.length
      ? modes[metric] +
        " · Avg " +
        mean(values).toFixed(1) +
        " / 10 · Low " +
        values.reduce((a, b) => Math.min(a, b)) +
        " · High " +
        values.reduce((a, b) => Math.max(a, b)) +
        " · " +
        values.length +
        " readings"
      : modes[metric] + " · No readings";
    return { metric, points, stat, line: points.map((p) => p.x + "," + p.y).join(" ") };
  });
  const paired = Array.from(days.values())
    .filter((d) => d.pain.length && d.mood.length)
    .map((d) => [mean(d.pain), mean(d.mood)]);
  const explanation = single
    ? "Individual readings · Local time"
    : "Daily averages · Only recorded days have points";
  return {
    rows,
    series,
    changes,
    ticks,
    single,
    mode,
    start,
    end,
    patient: data.patient,
    explanation,
    insights: mode === "compare" && !single ? insight(paired) : "",
  };
}
export type Trend = ReturnType<typeof buildTrend>;
export function matches(row: Reading, selection: Selection | null) {
  return !!selection && (selection.key ? selection.key === keyOf(row) : row.date === selection.date);
}
export const scale = (metric: Metric) =>
  metric === "pain" ? "Pain · 1 minimal to 10 severe" : "Mood · 1 very low to 10 excellent";
export const yTicks = [1, 3, 5, 7, 10];
export type Report = { trend: Trend; scope: string; options: Options };
export function reportRows({ trend, options }: Report) {
  return trend.rows.map((r) => ({
    when: dateLabel(r.date) + " · " + clock(r.time),
    label: r.label + " · " + (r.source === "dose" ? "Dose log" : "Standalone"),
    scores: trend.series
      .map(({ metric }) => modes[metric] + " " + (r[metric] ?? "—") + (r[metric] != null ? "/10" : ""))
      .join("   "),
    details: [
      options.tags && trend.mode !== "pain" && r.tags.length ? "Tags: " + r.tags.join(", ") : "",
      options.comments && r.note ? "Comments: " + r.note : "",
    ]
      .filter(Boolean)
      .join("\n"),
  }));
}
