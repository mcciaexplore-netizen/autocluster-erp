/**
 * The documents of a refund (pure). They are kept on the refund row itself (pa_refund_requests.documents):
 * type, file name and where the stored file is. The browser never gets the storage address: it opens a
 * document through /api/payment-desk/refunds/<id>/documents/<n>.
 */
import type { RefundDocument } from "../../../db/schema-payadv";
import type { DocumentRuleRow } from "../attachments/document-rules";
import { DEFAULT_DOCUMENT_RULES } from "../defaults";

/** The original's short names, used when the organisation's rule row has no label of its own. */
export const REFUND_DOCUMENT_LABELS: Record<string, string> = { EMAIL_COPY: "Email copy", CANCELLED_CHEQUE: "Cancelled cheque", OTHER: "Other" };

/** The labels a new organisation's REFUND rules start with (lib/payadv/defaults.ts): while a rule still has one, the original's wording is shown. */
const SEEDED_LABELS = new Map(DEFAULT_DOCUMENT_RULES.filter((rule) => rule.requestType === "REFUND").map((rule) => [rule.docType, rule.label]));

/** The name to show for a document type: the label the organisation chose for it, else the original's short name. */
export function refundDocumentLabel(type: string, rules: readonly Pick<DocumentRuleRow, "docType" | "label">[] = []): string {
  const own = rules.find((rule) => rule.docType === type)?.label?.trim();
  if (own && own !== SEEDED_LABELS.get(type)) return own;
  return REFUND_DOCUMENT_LABELS[type] ?? own ?? type;
}

/** The label of a document slot on the form: as above, with the original's "Other Documents" for the free-for-all slot. */
export function refundSlotLabel(type: string, rules: readonly Pick<DocumentRuleRow, "docType" | "label">[] = []): string {
  const label = refundDocumentLabel(type, rules);
  return type === "OTHER" && label === REFUND_DOCUMENT_LABELS.OTHER ? "Other Documents" : label;
}

/**
 * Documents after an edit: the stored ones the submitter kept, with a newly uploaded single-file document
 * (Email copy, Cancelled cheque) replacing the stored one of that type, and new "Other" documents added.
 * Stored documents always come from the database row, never from the browser: `keepIndexes` only says
 * which of them to keep.
 */
export function mergeRefundDocuments(stored: readonly RefundDocument[], keepIndexes: readonly number[], added: readonly RefundDocument[]): RefundDocument[] {
  const replacedTypes = new Set(added.filter((document) => document.type !== "OTHER").map((document) => document.type));
  const kept = stored.filter((document, index) => keepIndexes.includes(index) && !replacedTypes.has(document.type));
  return [...kept, ...added];
}

/** The type a stored file is served as (from its name; the upload was checked against its real bytes). */
export function documentContentType(fileName: string): string {
  if (/\.jpe?g$/i.test(fileName)) return "image/jpeg";
  if (/\.png$/i.test(fileName)) return "image/png";
  return "application/pdf";
}

/** A Content-Disposition value that keeps the original file name (non-ASCII too, RFC 6266) without letting quotes or line breaks break the header. */
export function contentDispositionFor(kind: "inline" | "attachment", fileName: string): string {
  const fallback = fileName.replace(/[^\x20-\x7e]/g, "_").replace(/["\\]/g, "_");
  return `${kind}; filename="${fallback}"; filename*=UTF-8''${encodeURIComponent(fileName)}`;
}

/** The address of one document of a refund (permission-checked route, never a storage link). */
export const refundDocumentPath = (refundId: string, index: number) => `/api/payment-desk/refunds/${refundId}/documents/${index}`;

/** True for a non-negative whole number written as digits ("0", "12"), not "1.5" or "-1". */
export function parseDocumentIndex(value: string): number | null {
  return /^\d{1,4}$/.test(value) ? Number(value) : null;
}
