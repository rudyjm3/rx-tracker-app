import { test } from "node:test";
import assert from "node:assert/strict";
import { buildTrend, defaults, periodFor, validPeriod, reportRows, matches, keyOf } from "../src/lib/wellbeing.ts";

const period = { start: "2026-03-01", end: "2026-03-31" };
function reading(i, pain, mood, medicationId = "m") {
  const date = "2026-03-" + String(i).padStart(2, "0");
  return {
    id: String(i),
    date,
    time: "08:00",
    loggedAt: date + "T08:00:00",
    label: "Example",
    medicationId,
    source: medicationId ? "dose" : "standalone",
    pain,
    mood,
    note: "A note",
    tags: ["calm"],
    editedAt: null,
  };
}
const data = {
  patient: "Example",
  rows: Array.from({ length: 12 }, (_, i) => reading(12 - i, (i % 9) + 1, 10 - (i % 9))),
  changes: [{ date: period.start, medicationId: "m", label: "Started" }],
};
test("calendar ranges are inclusive and survive leap days and DST", () => {
  assert.deepEqual(periodFor("7 days", "2026-03-10"), { start: "2026-03-04", end: "2026-03-10" });
  assert.equal(periodFor("7 days", "2024-03-06").start, "2024-02-29");
  assert.equal(validPeriod({ ...period, start: "2026-02-30" }, period.end), false);
  assert.equal(validPeriod({ ...period, end: "2025-01-01" }, period.end), false);
});
test("compare uses paired daily means and spaces dates proportionally", () => {
  const trend = buildTrend(
    { ...data, rows: [reading(1, 2, null), reading(1, 4, 6), reading(2, null, 4), reading(4, 7, 3)] },
    "compare",
    "all",
    period,
  );
  assert.deepEqual(
    trend.series.map((s) => s.points.map((p) => p.value)),
    [
      [3, 7],
      [6, 4, 3],
    ],
  );
  const [a, b, c] = trend.series[1].points;
  assert.ok(Math.abs((b.x - a.x) * 2 - (c.x - b.x)) < 1e-6);
  assert.match(trend.insights, /2 days.*7 paired/);
});
test("same minute readings retain distinct source keys", () => {
  const t = buildTrend({ ...data, rows: [reading(1, 4, 6), reading(1, 4, null, null)] }, "compare", "all", {
    start: period.start,
    end: period.start,
  });
  const p = t.series[0].points;
  assert.notEqual(p[0].key, p[1].key);
  assert.equal(t.rows.filter((r) => matches(r, p[0])).length, 1);
  assert.equal(p[0].key, keyOf(t.rows[0]));
});
test("history and marker scope match filters and dates", () => {
  const mixed = { ...data, rows: [reading(1, 2, 4), reading(2, null, 4, null), reading(3, 2, null, "other")] };
  assert.equal(buildTrend(mixed, "pain", "m", period).rows.length, 1);
  assert.equal(buildTrend(mixed, "compare", "m", period, true).rows.length, 2);
  assert.equal(buildTrend(mixed, "compare", "independent", period).changes.length, 0);
  assert.equal(buildTrend(mixed, "compare", "all", { ...period, start: "2026-03-03" }).rows.length, 1);
});
test("correlation needs variation and reports direction", () => {
  assert.match(buildTrend(data, "compare", "all", period).insights, /-1.00.*lower mood/);
  assert.match(
    buildTrend({ ...data, rows: data.rows.map((r) => ({ ...r, pain: 5 })) }, "compare", "all", period).insights,
    /variation/,
  );
});
test("all matching rows are printable, hidden details and other metric stay out", () => {
  const trend = buildTrend(data, "pain", "all", period);
  const rows = reportRows({ trend, scope: "All", options: { ...defaults, comments: false } });
  assert.equal(rows.length, 12);
  assert.ok(rows.every((r) => !r.details && !r.scores.includes("Mood")));
});
