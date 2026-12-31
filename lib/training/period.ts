/** The period of a report: the week, month or financial year a day falls in, or two dates. Pure. */
export type PeriodBy = "week" | "month" | "year" | "dates";
export const PERIOD_LABEL: Record<PeriodBy, string> = { week: "Week", month: "Month", year: "Financial year", dates: "From one date to another" };
const real = (v: string | undefined): v is string => !!v && /^\d{4}-\d{2}-\d{2}$/.test(v) && !Number.isNaN(Date.parse(v)) && new Date(v).toISOString().slice(0, 10) === v;
const iso = (y: number, m: number, d: number) => new Date(Date.UTC(y, m, d)).toISOString().slice(0, 10);

export function periodOf(q: { by?: string; on?: string; from?: string; to?: string }, today: string): { by: PeriodBy; on: string; from: string; to: string } {
  const by: PeriodBy = q.by && Object.hasOwn(PERIOD_LABEL, q.by) ? (q.by as PeriodBy) : "month";
  const on = real(q.on) ? q.on : today;
  const [y, m, d] = on.split("-").map(Number);
  if (by === "week") {
    const back = (new Date(on).getUTCDay() + 6) % 7; // Monday first
    return { by, on, from: iso(y, m - 1, d - back), to: iso(y, m - 1, d - back + 6) };
  }
  if (by === "year") {
    const start = m >= 4 ? y : y - 1;
    return { by, on, from: `${start}-04-01`, to: `${start + 1}-03-31` };
  }
  if (by === "dates") {
    const from = real(q.from) ? q.from : iso(y, m - 1, 1);
    const to = real(q.to) ? q.to : today;
    return from <= to ? { by, on, from, to } : { by, on, from: to, to: from };
  }
  return { by, on, from: iso(y, m - 1, 1), to: iso(y, m, 0) };
}
