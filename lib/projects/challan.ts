/**
 * Returnable challans of an outsourced job: a challan OUT (items sent to the vendor) and the challans IN that bring them back.
 * The status of the challan OUT follows what has come back. Plain functions.
 */

export const CHALLAN_DIRECTIONS = ["OUT", "IN"] as const;
export type ChallanDirection = (typeof CHALLAN_DIRECTIONS)[number];

export const OUT_STATUS_LABEL: Record<string, string> = { OPEN: "With the vendor", PARTLY_RETURNED: "Partly returned", RETURNED: "All returned", CANCELLED: "Cancelled" };
export const IN_STATUS_LABEL: Record<string, string> = { RECEIVED: "Received", CANCELLED: "Cancelled" };
export const challanStatusLabel = (direction: string, status: string): string => (direction === "OUT" ? OUT_STATUS_LABEL : IN_STATUS_LABEL)[status] ?? status;

/** What a challan shows. One tied to a purchase order is closed only when everything is back AND the goods receipt (GRN) is accepted. */
export function challanState(c: { direction: string; status: string; ordered: boolean; grnNo: string | null }): { label: string; tone: "cancelled" | "ok" | "hold" } {
  const label = challanStatusLabel(c.direction, c.status);
  if (c.status === "CANCELLED") return { label, tone: "cancelled" };
  if (c.direction === "OUT" && c.status === "RETURNED" && c.ordered) return c.grnNo ? { label: "Closed", tone: "ok" } : { label: "All returned, waiting for the GRN", tone: "hold" };
  return { label, tone: c.status === "RETURNED" || c.status === "RECEIVED" ? "ok" : "hold" };
}

export interface OutItem {
  id: string;
  quantity: number;
}
export interface InLine {
  outItemId: string | null;
  quantity: number;
}

/** How much of each line of the challan OUT has come back, from the challans IN that are not cancelled. */
export function returnedByItem(inLines: readonly InLine[]): Map<string, number> {
  const m = new Map<string, number>();
  for (const l of inLines) if (l.outItemId) m.set(l.outItemId, Math.round(((m.get(l.outItemId) ?? 0) + l.quantity) * 1000) / 1000);
  return m;
}

/** The status of a challan OUT that is not cancelled. */
export function outStatusFrom(items: readonly OutItem[], returned: ReadonlyMap<string, number>): "OPEN" | "PARTLY_RETURNED" | "RETURNED" {
  if (!items.length) return "OPEN";
  const back = items.map((i) => Math.min(returned.get(i.id) ?? 0, i.quantity));
  if (back.every((b, i) => b >= items[i].quantity)) return "RETURNED";
  return back.some((b) => b > 0) ? "PARTLY_RETURNED" : "OPEN";
}

/** What is wrong with a line (item, quantity); null when fine. Quantities may have up to 3 decimals. */
export function lineProblem(l: { description: string; quantity: number }): string | null {
  if (!l.description.trim()) return "Please write what the item is.";
  if (!Number.isFinite(l.quantity) || l.quantity <= 0) return "Each item needs a quantity above zero.";
  if (l.quantity > 1_000_000) return "That quantity is too large. Please check it.";
  if (Math.round(l.quantity * 1000) / 1000 !== l.quantity) return "A quantity can have at most 3 decimals.";
  return null;
}

/** Days past the expected return date (0 when not late or no date). */
export function daysLate(today: string, expectedReturnOn: string | null, status: string): number {
  if (!expectedReturnOn || status === "RETURNED" || status === "CANCELLED" || expectedReturnOn >= today) return 0;
  return Math.round((Date.parse(`${today}T00:00:00Z`) - Date.parse(`${expectedReturnOn}T00:00:00Z`)) / 86_400_000);
}
