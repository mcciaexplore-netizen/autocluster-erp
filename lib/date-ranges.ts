/**
 * Date ranges for filters: day, week, month, quarter, half-year, year and a custom range (ACDRI's "rules that apply everywhere").
 * Quarters, half-years and the year follow India's financial year (April to March), as the rest of the ERP does.
 * A range is whole days, both ends included, as ISO dates ("2026-12-19"). Plain functions: browser, server and tests.
 */
export const RANGE_KINDS = ["day", "week", "month", "quarter", "half", "year", "custom"] as const;
export type RangeKind = (typeof RANGE_KINDS)[number];
export const PERIOD_KINDS = ["day", "week", "month", "quarter", "half", "year"] as const;
export type PeriodKind = (typeof PERIOD_KINDS)[number];

export const RANGE_LABELS: Record<RangeKind, string> = { day: "Day", week: "Week", month: "Month", quarter: "Quarter", half: "Half-year", year: "Year", custom: "Custom" };

export interface DateRange {
  kind: RangeKind;
  /** First day (inclusive). */
  from: string;
  /** Last day (inclusive). */
  to: string;
  /** What staff read: "December 2026", "Q3 2026-27 (Oct to Dec 2026)". */
  label: string;
}

const ISO = /^\d{4}-\d{2}-\d{2}$/;
export const isIsoDate = (v: unknown): v is string => {
  if (typeof v !== "string" || !ISO.test(v)) return false;
  const d = new Date(`${v}T00:00:00Z`);
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === v;
};

const parse = (iso: string) => {
  const [y, m, d] = iso.split("-").map(Number);
  return { y, m, d };
};
const make = (y: number, m: number, d: number) => new Date(Date.UTC(y, m - 1, d)).toISOString().slice(0, 10);
const addDays = (iso: string, n: number) => {
  const { y, m, d } = parse(iso);
  return make(y, m, d + n);
};
const addMonths = (iso: string, n: number) => {
  const { y, m } = parse(iso);
  return make(y, m + n, 1);
};
const lastDayOfMonth = (y: number, m: number) => new Date(Date.UTC(y, m, 0)).getUTCDate();

const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
const MON = MONTHS.map((x) => x.slice(0, 3));
const DOW = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
const dayText = (iso: string, withYear = true) => {
  const { y, m, d } = parse(iso);
  return `${d} ${MON[m - 1]}${withYear ? ` ${y}` : ""}`;
};
const fyLabel = (startYear: number) => `${startYear}-${String((startYear + 1) % 100).padStart(2, "0")}`;

/** The financial year an ISO date falls in, as its starting year (December 2026 -> 2026; February 2027 -> 2026). */
const fyStart = (iso: string) => {
  const { y, m } = parse(iso);
  return m >= 4 ? y : y - 1;
};

/** The range of one period (a day, week, month, ...) that contains `anchor`. */
export function rangeFor(kind: PeriodKind, anchor: string): DateRange {
  const { y, m, d } = parse(anchor);
  switch (kind) {
    case "day": {
      const dow = new Date(Date.UTC(y, m - 1, d)).getUTCDay();
      return { kind, from: anchor, to: anchor, label: `${DOW[dow]} ${dayText(anchor)}` };
    }
    case "week": {
      const dow = (new Date(Date.UTC(y, m - 1, d)).getUTCDay() + 6) % 7; // Monday = 0
      const from = addDays(anchor, -dow);
      const to = addDays(from, 6);
      return { kind, from, to, label: `${dayText(from, parse(from).y !== parse(to).y)} to ${dayText(to)}` };
    }
    case "month": {
      const from = make(y, m, 1);
      return { kind, from, to: make(y, m, lastDayOfMonth(y, m)), label: `${MONTHS[m - 1]} ${y}` };
    }
    case "quarter": {
      const fy = fyStart(anchor);
      const monthsIntoFy = (m - 4 + 12) % 12;
      const q = Math.floor(monthsIntoFy / 3); // 0..3
      const first = addMonths(make(fy, 4, 1), q * 3);
      const last = addMonths(first, 3);
      const to = addDays(last, -1);
      return { kind, from: first, to, label: `Q${q + 1} ${fyLabel(fy)} (${MON[parse(first).m - 1]} to ${MON[parse(to).m - 1]} ${parse(to).y})` };
    }
    case "half": {
      const fy = fyStart(anchor);
      const monthsIntoFy = (m - 4 + 12) % 12;
      const h = monthsIntoFy < 6 ? 0 : 1;
      const first = addMonths(make(fy, 4, 1), h * 6);
      const to = addDays(addMonths(first, 6), -1);
      return { kind, from: first, to, label: `H${h + 1} ${fyLabel(fy)} (${MON[parse(first).m - 1]} ${parse(first).y} to ${MON[parse(to).m - 1]} ${parse(to).y})` };
    }
    case "year": {
      const fy = fyStart(anchor);
      return { kind, from: make(fy, 4, 1), to: make(fy + 1, 3, 31), label: `Financial year ${fyLabel(fy)}` };
    }
  }
}

/** The previous (steps = -1) or next (steps = 1) period of the same kind. Custom ranges do not move. */
export function shiftRange(r: DateRange, steps: number): DateRange {
  if (r.kind === "custom") return r;
  if (r.kind === "day") return rangeFor("day", addDays(r.from, steps));
  if (r.kind === "week") return rangeFor("week", addDays(r.from, steps * 7));
  const months = r.kind === "month" ? 1 : r.kind === "quarter" ? 3 : r.kind === "half" ? 6 : 12;
  return rangeFor(r.kind, addMonths(r.from, steps * months));
}

/** A custom range from two dates (either order is fixed up); null when a date is not a real date. */
export function customRange(a: string, b: string): DateRange | null {
  if (!isIsoDate(a) || !isIsoDate(b)) return null;
  const [from, to] = a <= b ? [a, b] : [b, a];
  const sameYear = parse(from).y === parse(to).y;
  return { kind: "custom", from, to, label: from === to ? dayText(from) : `${dayText(from, !sameYear)} to ${dayText(to)}` };
}

/** What goes in the page address. */
export function rangeToParams(r: DateRange | null): Record<"range" | "on" | "from" | "to", string | null> {
  if (!r) return { range: null, on: null, from: null, to: null };
  if (r.kind === "custom") return { range: "custom", on: null, from: r.from, to: r.to };
  return { range: r.kind, on: r.from, from: null, to: null };
}

/** The range described by the page address, or null for "all dates". `today` is the ISO date now (India). */
export function rangeFromParams(p: { range?: string | null; on?: string | null; from?: string | null; to?: string | null }, today: string): DateRange | null {
  const kind = p.range;
  if (!kind) return null;
  if (kind === "custom") return p.from && p.to ? customRange(p.from, p.to) : null;
  if (!(PERIOD_KINDS as readonly string[]).includes(kind)) return null;
  return rangeFor(kind as PeriodKind, isIsoDate(p.on) ? p.on : today);
}

/** Is an ISO date (or a timestamp's date part) inside the range? No range means yes. */
export function inRange(date: string | null | undefined, r: DateRange | null): boolean {
  if (!r) return true;
  const d = (date ?? "").slice(0, 10);
  return isIsoDate(d) && d >= r.from && d <= r.to;
}
