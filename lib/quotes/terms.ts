/**
 * Terms and conditions on the quotation sheet. Each department can have its own wording (Settings > Quotations); a quotation can
 * override it. The placeholders are filled in when the quotation is made, so nothing here names a company: the cheque payee, tax
 * and lead time come from Settings and the payment term is the one staff choose from the CRM list (never picked for them).
 */
export const TERMS_PLACEHOLDERS = ["{lead_time}", "{tax}", "{payment_terms}", "{cheque_payee}"] as const;

export const DEFAULT_TERMS_TEMPLATE = `1) Lead time: {lead_time}.
2) {tax}. {payment_terms}.
3) Cheques are to be drawn in favour of {cheque_payee}.`;

export interface TermsFill {
  leadTimeDays: number | null;
  /** The tax rate, or null for "tax as applicable". */
  taxRate: string | null;
  /** The chosen payment term (its name), or "" when none is chosen yet. */
  paymentTerm: string;
  chequePayee: string;
}

export function fillTerms(template: string, f: TermsFill): string {
  const lead = f.leadTimeDays != null && f.leadTimeDays > 0 ? `${f.leadTimeDays} day${f.leadTimeDays === 1 ? "" : "s"}` : "to be confirmed";
  const tax = f.taxRate && Number(f.taxRate) > 0 ? `Tax at ${Number(f.taxRate)}% extra` : "Tax as applicable";
  const term = f.paymentTerm.trim() || "to be confirmed";
  return (template.trim() || DEFAULT_TERMS_TEMPLATE)
    .replace(/\{lead_time\}/g, lead)
    .replace(/\{tax\}/g, tax)
    // The wording may already name the payment terms in front of the placeholder (Issue #117): "Payment terms", "Terms of payment" or "Payment",
    // with a colon or a dash (the first two also with nothing) after it. Then only the term is put in, so the words are not printed twice.
    .replace(/(\b(?:(?:payment\s+terms?|terms?\s+of\s+payment)\s*[:\-\u2013\u2014]?|payment\s*[:\-\u2013\u2014])\s*)\{payment_terms\}/gi, (_all, label: string) => `${label}${/[a-z]$/i.test(label) ? " " : ""}${term}`)
    .replace(/\{payment_terms\}/g, () => `Payment terms: ${term}`)
    .replace(/\{cheque_payee\}/g, f.chequePayee.trim() || "the institute");
}

/** The wording to start from: the department's own, else the general one in Settings, else the built-in. */
export const templateFor = (deptTerms: string | null | undefined, general: string | null | undefined): string => (deptTerms?.trim() ? deptTerms : general?.trim() ? general : DEFAULT_TERMS_TEMPLATE);
