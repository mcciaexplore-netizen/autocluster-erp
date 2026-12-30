/**
 * The three Projects steps that Invoicing can help to tick (Sales Order, Invoice, Payment Follow-up / Recovery). They tick
 * themselves when the whole order is confirmed, billed and paid (db/project-auto-steps.ts). Before that (a part invoice), and after its owner
 * unticked one, this says whether the work behind the step has been done and offers a button that asks first.
 */
export const INVOICING_STEP_KEYS = ["sales_order", "invoice", "payment_followup"] as const;
export type InvoicingStepKey = (typeof INVOICING_STEP_KEYS)[number];
export const isInvoicingStepKey = (k: string): k is InvoicingStepKey => (INVOICING_STEP_KEYS as readonly string[]).includes(k);

export interface ProjectMoneyFacts {
  /** Sales orders of the project that are confirmed. */
  confirmedOrders: number;
  /** Raised tax invoices of the project. */
  taxRaised: number;
  /** What is still owed on those invoices, in paise. */
  owedPaise: number;
}

export interface StepReadiness {
  ready: boolean;
  /** Plain words: what is done, or what is still missing. */
  why: string;
}

export function stepReadiness(key: InvoicingStepKey, f: ProjectMoneyFacts): StepReadiness {
  if (key === "sales_order") {
    return f.confirmedOrders > 0 ? { ready: true, why: `${f.confirmedOrders === 1 ? "The sales order is" : `${f.confirmedOrders} sales orders are`} confirmed.` } : { ready: false, why: "No sales order has been confirmed for this project yet." };
  }
  if (key === "invoice") {
    return f.taxRaised > 0 ? { ready: true, why: `${f.taxRaised === 1 ? "A tax invoice is" : `${f.taxRaised} tax invoices are`} raised.` } : { ready: false, why: "No tax invoice has been raised for this project yet." };
  }
  if (f.taxRaised === 0) return { ready: false, why: "No tax invoice has been raised for this project yet." };
  return f.owedPaise <= 0 ? { ready: true, why: "Every raised tax invoice has been paid in full." } : { ready: false, why: "Something is still owed on the invoices of this project." };
}

/** What the confirmation says before a step is ticked. */
export const stepConfirmText = (stepName: string): string => `This marks the step "${stepName}" done and the project moves on to its next step. Nothing else changes. Only do this if the work is really done.`;
