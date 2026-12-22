/** Invoicing (Module 7): the shapes kept as JSON in the tables. Plain types only, so db/schema.ts can import them. */

/** One side of a sales order or invoice: the company as it was on the day, so a later change in the CRM never changes a raised invoice. */
export interface InvoiceParty {
  name: string;
  addressLines: string[];
  city: string;
  pincode: string;
  /** Two-digit GST state code ("27"), or empty when the company has none on record. */
  stateCode: string;
  stateName: string;
  gstin: string;
  pan: string;
  /** true or false when the CRM says so; null when nobody has recorded whether the company is GST-registered. */
  gstRegistered: boolean | null;
}

/** A purchase order the customer replaced: the old numbers stay on the sales order. */
export interface PoHistoryEntry {
  number: string;
  date: string | null;
  amount: string | null;
  fileId: string | null;
  changedAt: string;
  changedBy: string;
  reason: string;
}

/** What goes out with an invoice: the invoice itself and any issued test reports for the same project. */
export interface OutboxAttachment {
  kind: "INVOICE" | "LAB_REPORT";
  id: string;
  label: string;
}

export const emptyParty = (): InvoiceParty => ({ name: "", addressLines: [], city: "", pincode: "", stateCode: "", stateName: "", gstin: "", pan: "", gstRegistered: null });
