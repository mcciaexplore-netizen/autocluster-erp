/**
 * The purchase order (PO) limits, as plain functions (the writers use the same ones the screens show):
 *  - an invoice cannot be for more than what is left on its PO (the PO amount less the tax invoices already raised on it);
 *  - confirming a sales order cannot take the orders on one PO above the PO amount;
 *  - a credit note cannot take back more than the invoice came to (receipts.ts creditProblem).
 * Each can be gone past by someone with invoicing.override, who has to say why. Amounts are in paise.
 */
import { formatINR } from "@/lib/pricing";

export const OVERRIDE_HINT = "Only someone who may go past the limit (invoicing.override, Finance), with a reason, can do this.";

/** The reason is asked for in the same words everywhere. */
export const OVERRIDE_REASON_HELP = "Why go past it? This is kept on the document and in History.";

/** The problem with raising an invoice of `thisPaise` on a PO, or null when it fits in what is left. */
export function poBalanceProblem(x: { poNumber: string; poAmountPaise: number; raisedPaise: number; thisPaise: number }): string | null {
  const left = x.poAmountPaise - x.raisedPaise;
  if (x.thisPaise <= left) return null;
  return `This invoice (${formatINR(x.thisPaise)}) is more than what is left on PO ${x.poNumber}: ${formatINR(Math.max(0, left))} of ${formatINR(x.poAmountPaise)} (${formatINR(x.raisedPaise)} is already on raised invoices).`;
}

/** The problem with confirming a sales order of `thisPaise` when the other orders on the same PO already come to `othersPaise`. */
export function poOrdersProblem(x: { poNumber: string; poAmountPaise: number; othersPaise: number; thisPaise: number }): string | null {
  const room = x.poAmountPaise - x.othersPaise;
  if (x.thisPaise <= room) return null;
  return `This sales order (${formatINR(x.thisPaise)}) would take the orders on PO ${x.poNumber} to ${formatINR(x.othersPaise + x.thisPaise)}, more than the PO amount of ${formatINR(x.poAmountPaise)}. The other confirmed orders on it come to ${formatINR(x.othersPaise)}.`;
}

/** What History says after a tax invoice is raised on a PO (the invoice itself is already counted in `raisedPaise`). */
export function poBalanceNote(x: { poNumber: string; poAmountPaise: number; raisedPaise: number }): string {
  const left = x.poAmountPaise - x.raisedPaise;
  const tail = left >= 0 ? `${formatINR(left)} is left on it.` : `The invoices are ${formatINR(-left)} above the PO amount.`;
  return `PO ${x.poNumber}: ${formatINR(x.raisedPaise)} of ${formatINR(x.poAmountPaise)} is now invoiced. ${tail}`;
}

/** What History says after a sales order is confirmed on a PO (`thisPaise` is the order just confirmed, `othersPaise` the other confirmed orders). */
export function poOrdersNote(x: { poNumber: string; poAmountPaise: number; othersPaise: number; thisPaise: number }): string {
  const total = x.othersPaise + x.thisPaise;
  const room = x.poAmountPaise - total;
  const tail = room >= 0 ? `${formatINR(room)} is left to order.` : `The orders are ${formatINR(-room)} above the PO amount.`;
  return `PO ${x.poNumber}: the confirmed sales orders on it now come to ${formatINR(total)} of the PO amount of ${formatINR(x.poAmountPaise)}. ${tail}`;
}

