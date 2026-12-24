/**
 * What the Inventory insights donut draws: the material spend of each department, from the very rows the month chart and the total
 * above it are made from (so the donut can never say something the numbers next to it do not). Pure: no database, no drawing.
 */
import { CHART_COLOURS } from "@/lib/dashboard/chart-data";
import type { BreakdownRow } from "@/lib/dashboard/types";

/**
 * Fixed colour per series (validated categorical palette: CVD-safe neighbours). The colour follows the department, never its
 * position, so filtering never repaints a series. The month chart and the donut share them.
 */
export const SERIES_COLOURS: Record<string, string> = { RPT: "#2a78d6", PPF: "#eb6834", ENV: "#1baf7a", RPL: "#eda100", MET: "#008300", OTHER: "#e87ba4", INTERNAL: "#6250d6" };

export interface SpendByDept {
  key: string;
  name: string;
  paise: number;
}

/** Rupees spent for each department (the biggest first), in the colour the month chart gives it; a department without one takes a spare colour. */
export function spendShareRows(byDept: readonly SpendByDept[]): BreakdownRow[] {
  const used = new Set(byDept.map((d) => SERIES_COLOURS[d.key]).filter(Boolean));
  const spare = CHART_COLOURS.filter((c) => !used.has(c));
  let next = 0;
  return [...byDept]
    .filter((d) => d.paise > 0)
    .sort((a, b) => b.paise - a.paise || a.name.localeCompare(b.name))
    .map((d) => ({ label: d.name, value: d.paise / 100, colour: SERIES_COLOURS[d.key] ?? spare[next++ % spare.length] }));
}
