/** Which documents a request type asks for (pure): the checks on a row of pa_document_rules. */

/** The most files of one kind a request may carry. */
export const MAX_DOCUMENT_COUNT = 50;
export const MAX_DOCUMENT_LABEL = 80;

export interface DocumentRuleEdit {
  label: string;
  minCount: number;
  maxCount: number;
}

export type DocumentRuleCheck = { ok: true; rule: DocumentRuleEdit } | { ok: false; message: string };

export function checkDocumentRule(v: DocumentRuleEdit): DocumentRuleCheck {
  const label = v.label.trim().replace(/\s+/g, " ");
  if (label.length < 2) return { ok: false, message: "Please enter a name for every document." };
  if (label.length > MAX_DOCUMENT_LABEL) return { ok: false, message: `${label.slice(0, 30)}...: keep the name under ${MAX_DOCUMENT_LABEL} characters.` };
  const whole = (n: number) => Number.isInteger(n);
  if (!whole(v.minCount) || !whole(v.maxCount)) return { ok: false, message: `${label}: use whole numbers for the least and the most.` };
  if (v.minCount < 0) return { ok: false, message: `${label}: the least can't be below 0.` };
  if (v.maxCount < 1) return { ok: false, message: `${label}: the most must be at least 1. To stop making it compulsory, set the least to 0.` };
  if (v.maxCount > MAX_DOCUMENT_COUNT) return { ok: false, message: `${label}: the most can't be above ${MAX_DOCUMENT_COUNT}.` };
  if (v.minCount > v.maxCount) return { ok: false, message: `${label}: the least (${v.minCount}) can't be more than the most (${v.maxCount}).` };
  return { ok: true, rule: { label, minCount: v.minCount, maxCount: v.maxCount } };
}
