import { useMemo, useState } from "react";
import { localDateString } from "@/lib/utils";
import {
  buildTrend,
  defaults,
  periodFor,
  validPeriod,
  options,
  matches,
  type Selection,
  type Mode,
  type Data,
  type Report,
  type Options,
} from "./wellbeing";

export function usePeriod(initialMode: Mode, initialFilter = "all") {
  const today = localDateString();
  const [mode, setMode] = useState(initialMode);
  const [filter, setFilter] = useState(initialFilter);
  const [range, setRange] = useState("30 days");
  const [custom, setCustom] = useState(() => periodFor("30 days", today));
  const period = range === "Custom" ? custom : periodFor(range, today);
  return {
    mode,
    setMode,
    filter,
    setFilter,
    range,
    setRange,
    custom,
    setCustom,
    period,
    today,
    valid: validPeriod(period, today),
    resetKey: JSON.stringify([mode, filter, range, period]),
  };
}
export type Controls = ReturnType<typeof usePeriod>;
export function useTrend(data: Data, { mode, filter, period: { start, end } }: Controls, scope: string) {
  const [selection, select] = useState<Selection | null>(null);
  const [expanded, expand] = useState(false);
  const [settings, configure] = useState(defaults);
  const [oneDay, setOneDay] = useState(false);
  const full = useMemo(() => buildTrend(data, mode, filter, { start, end }), [data, mode, filter, start, end]);
  const day = selection?.date;
  const chart = useMemo(
    () => (day && !full.single ? buildTrend(data, mode, filter, { start: day, end: day }) : full),
    [day, data, mode, filter, full],
  );
  const index = full.rows.findIndex((row) => matches(row, selection));
  const visible = expanded ? full.rows : full.rows.slice(0, 10);
  function jump(point: Selection) {
    if (full.rows.findIndex((r) => matches(r, point)) >= 10) expand(true);
    select(point);
  }
  function reset() {
    select(null);
    setOneDay(false);
  }
  const includeIndependent = settings.independent && filter !== "all" && filter !== "independent";
  const base = oneDay && day ? chart : full;
  const reportTrend = useMemo(
    () => (includeIndependent ? buildTrend(data, mode, filter, base, true) : base),
    [mode, data, base, filter, includeIndependent],
  );
  const report: Report = {
    trend: reportTrend,
    scope: scope + (includeIndependent ? " + independent" : ""),
    options: settings,
  };
  const choices = (Object.keys(options) as (keyof Options)[]).filter((k) => {
    if (k === "independent") return filter !== "all" && filter !== "independent";
    if (k === "changes") return filter !== "independent";
    if (k === "tags") return mode !== "pain" && settings.history;
    if (k === "comments") return settings.history;
    if (k === "insights") return !!report.trend.insights;
    return true;
  });
  const printable = !!report.trend.rows.length && (settings.graph || settings.summary || settings.history);
  return {
    chart,
    full,
    index,
    selection,
    visible,
    expanded,
    jump,
    reset,
    toggle() {
      if (expanded) reset();
      expand(!expanded);
    },
    report,
    oneDay,
    setOneDay,
    choices,
    printable,
    toggleOption(key: keyof Options) {
      configure((prev) => ({ ...prev, [key]: !prev[key] }));
    },
  };
}
