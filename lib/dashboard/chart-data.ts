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
const colourOf = (r: BreakdownRow, i: number, kind: "donut" | "bars") => (r.tone ? TONE_COLOURS[r.tone] : kind === "donut" ? CHART_COLOURS[i % CHART_COLOURS.length] : CHART_COLOURS[0]);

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
