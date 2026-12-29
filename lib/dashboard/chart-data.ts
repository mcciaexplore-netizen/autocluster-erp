/**
 * What the Management dashboard's charts draw, made from the same rows as the figures beside them (so a chart can never
 * say something the numbers next to it do not). Pure: no database, no drawing.
 */
import type { BreakdownRow, Compare, Tone } from "./types";

/** Categorical colours, in a fixed order. */
export const CHART_COLOURS = ["#2a78d6", "#eb6834", "#1baf7a", "#eda100", "#e87ba4", "#7a5cd6", "#35a7b8", "#8a8f98"] as const;
/** A row that carries a tone keeps it in the chart. */
export const TONE_COLOURS: Record<Tone, string> = { late: "#d64a3a", warn: "#eda100", good: "#1baf7a" };
export const ACTUAL_COLOUR = "#2a78d6";
export const TARGET_COLOUR = "#9aa3b2";

export interface ChartRow {
  label: string;
  value: number;
  colour: string;
}

/** One colour for a row: its tone, else the next categorical colour (`kind` "donut" gives each row its own, "bars" one blue). */
const colourOf = (r: BreakdownRow, i: number, kind: "donut" | "bars") => (r.colour ? r.colour : r.tone ? TONE_COLOURS[r.tone] : kind === "donut" ? CHART_COLOURS[i % CHART_COLOURS.length] : CHART_COLOURS[0]);

export interface BreakdownChartData {
  rows: ChartRow[];
  /** The sum of ALL the breakdown's rows: the figure written under the list ("N in all"). */
  total: number;
  /** The largest row, for the scale of the bars. */
  max: number;
}

/**
 * The rows a breakdown chart draws. A donut draws only the rows that have something in them (a slice of nothing is no slice);
 * bars draw every row, so a step with nothing in it shows as an empty bar. Either way `total` is the sum of every row.
 */
export function breakdownChart(rows: BreakdownRow[], kind: "donut" | "bars"): BreakdownChartData {
  const total = rows.reduce((n, r) => n + r.value, 0);
  const drawn = (kind === "donut" ? rows.filter((r) => r.value > 0) : rows).map((r, i) => ({ label: r.label, value: r.value, colour: colourOf(r, i, kind) }));
  return { rows: drawn, total, max: Math.max(0, ...rows.map((r) => r.value)) };
}

/** A slice's share of the whole, in whole per cent. */
export const sharePct = (value: number, total: number) => (total > 0 ? Math.round((value / total) * 100) : 0);

export interface CompareChartData {
  rows: { label: string; actual: number; target: number | null }[];
  /** Does any row have a target? If none has, only the actual figures are drawn. */
  hasTarget: boolean;
  max: number;
}
export function compareChart(c: Pick<Compare, "rows">): CompareChartData {
  const rows = c.rows.map((r) => ({ label: r.label, actual: r.actual, target: r.target }));
  return { rows, hasTarget: rows.some((r) => r.target !== null), max: Math.max(0, ...rows.flatMap((r) => [r.actual, r.target ?? 0])) };
}

/** A label cut to fit an axis (the full words are in the table beneath the chart and in the tooltip). */
export const axisLabel = (s: string, max = 16) => (s.length > max ? `${s.slice(0, max - 1).trimEnd()}…` : s);

// ── Lines over time ─────────────────────────────────────────────────────────────────────────────────────────────────

export interface TrendPoint {
  label: string;
  value: number;
}
export interface TrendChartData {
  points: TrendPoint[];
  /** The sum of every point: the figure written above the line ("N in all"), so the picture and the number beside it agree. */
  total: number;
  max: number;
}
/** A line over time. The points are drawn exactly as given (the caller puts them in time order); nothing is dropped or smoothed away. */
export function trendChart(points: TrendPoint[]): TrendChartData {
  return { points, total: points.reduce((n, p) => n + p.value, 0), max: Math.max(0, ...points.map((p) => p.value)) };
}

const MONTH_NAMES = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
/** "2026-12" becomes "Dec 26" (short, to fit under a line on a phone). */
export const monthShort = (ym: string) => `${MONTH_NAMES[Number(ym.slice(5, 7)) - 1]} ${ym.slice(2, 4)}`;
/** "2026-12-24" becomes "24 Dec". */
export const dayShort = (ymd: string) => `${Number(ymd.slice(8, 10))} ${MONTH_NAMES[Number(ymd.slice(5, 7)) - 1]}`;

const ym = (y: number, m: number) => `${y}-${String(m).padStart(2, "0")}`;

/** The `n` months ending with `last` ("2026-12"), oldest first: lastMonths("2026-12", 3) is 2026-10, 2026-11, 2026-12. */
export function lastMonths(last: string, n: number): string[] {
  const out: string[] = [];
  let y = Number(last.slice(0, 4));
  let m = Number(last.slice(5, 7));
  for (let i = 0; i < n; i++) {
    out.unshift(ym(y, m));
    m -= 1;
    if (m === 0) {
      m = 12;
      y -= 1;
    }
  }
  return out;
}

/** Every month from the one `from` is in to the one `to` is in ("2026-10-15", "2026-12-02" gives 2026-10, 2026-11, 2026-12): at most `max`, the latest. */
export function monthsBetween(from: string, to: string, max = 36): string[] {
  const end = to.slice(0, 7);
  const out: string[] = [];
  let y = Number(from.slice(0, 4));
  let m = Number(from.slice(5, 7));
  while (ym(y, m) <= end) {
    out.push(ym(y, m));
    m += 1;
    if (m === 13) {
      m = 1;
      y += 1;
    }
  }
  return out.slice(-max);
}

/** One point per month, in order; a month with nothing in it is 0, so the line runs unbroken. */
export function monthSeries(counts: ReadonlyMap<string, number>, months: readonly string[]): TrendPoint[] {
  return months.map((m) => ({ label: monthShort(m), value: counts.get(m) ?? 0 }));
}

/** Rupees written short for the side of a chart: ₹950, ₹12K, ₹1.2L (lakh), ₹3.5Cr (crore). */
export function compactRupees(n: number): string {
  const a = Math.abs(n);
  const trim = (v: number) => String(Math.round(v * 10) / 10);
  if (a >= 1e7) return `₹${trim(n / 1e7)}Cr`;
  if (a >= 1e5) return `₹${trim(n / 1e5)}L`;
  if (a >= 1e3) return `₹${trim(n / 1e3)}K`;
  return `₹${Math.round(n)}`;
}

/**
 * At most `keep` slices of a donut, so every slice has a colour of its own: the biggest `keep` rows stay as they are (biggest first) and
 * the rest are added into one row named by `other(how many)`. The total is the same as before.
 */
export function topWithOther(rows: readonly BreakdownRow[], keep: number, other: (n: number) => string, otherColour?: string): BreakdownRow[] {
  const sorted = [...rows].sort((a, b) => b.value - a.value);
  if (sorted.length <= keep) return sorted;
  const rest = sorted.slice(keep);
  return [...sorted.slice(0, keep), { label: other(rest.length), value: rest.reduce((n, r) => n + r.value, 0), colour: otherColour }];
}
