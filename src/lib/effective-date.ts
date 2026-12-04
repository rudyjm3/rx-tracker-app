// Converts the local calendar date a user picks into the instant sent to the
// server. The server stores timestamps only and knows nothing about time
// zones. "Today" sends nothing so the server stamps now().
//
// Pure TS (no `@/` imports); hand-copied to the app (src/lib/effective-date.ts).

function parts(localDate: string): [number, number, number] {
  const [y, m, d] = localDate.slice(0, 10).split("-").map(Number);
  return [y, m - 1, d];
}

export function todayLocalDate(now: Date = new Date()): string {
  const mm = String(now.getMonth() + 1).padStart(2, "0");
  const dd = String(now.getDate()).padStart(2, "0");
  return `${now.getFullYear()}-${mm}-${dd}`;
}

/** Discontinue "last day taking it": the end of that local day (today → now). */
export function lastDayEventAt(localDate: string, now: Date = new Date()): string | undefined {
  if (localDate === todayLocalDate(now)) return undefined;
  const [y, m, d] = parts(localDate);
  return new Date(y, m, d, 23, 59, 59, 0).toISOString();
}

/** Resume / dose change "first day": the start of that local day (today → now). */
export function firstDayEventAt(localDate: string, now: Date = new Date()): string | undefined {
  if (localDate === todayLocalDate(now)) return undefined;
  const [y, m, d] = parts(localDate);
  return new Date(y, m, d, 0, 0, 0, 0).toISOString();
}

export function isFutureLocalDate(localDate: string, now: Date = new Date()): boolean {
  return localDate > todayLocalDate(now);
}

/** The local calendar date before `localDate` (YYYY-MM-DD). */
export function dayBeforeLocalDate(localDate: string): string {
  const [y, m, d] = parts(localDate);
  const prev = new Date(y, m, d - 1);
  const mm = String(prev.getMonth() + 1).padStart(2, "0");
  const dd = String(prev.getDate()).padStart(2, "0");
  return `${prev.getFullYear()}-${mm}-${dd}`;
}
