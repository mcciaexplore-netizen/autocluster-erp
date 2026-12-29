/**
 * What the Approvals > HR Report chart draws: the amounts of HR requests by category, from the same rows as the table beneath it
 * (so the chart can never say something the numbers next to it do not). Pure: no database, no drawing.
 */
import type { BreakdownRow } from "@/lib/dashboard/types";

/** Rupees for each category that has an amount, the biggest first. Their sum is the total written above the table ("in amounts"). */
export function amountRows(byCategory: readonly { name: string; amountPaise: number }[]): BreakdownRow[] {
  return byCategory
    .filter((c) => c.amountPaise > 0)
    .map((c) => ({ label: c.name, value: c.amountPaise / 100 }))
    .sort((a, b) => b.value - a.value || a.label.localeCompare(b.label));
}
