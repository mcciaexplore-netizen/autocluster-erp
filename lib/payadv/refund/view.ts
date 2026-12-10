/**
 * What a screen is allowed to know about a refund (pure). The row in the database keeps, for every document,
 * where the stored file lives (`blobPathname`, `blobUrl`). That address must never reach a browser: a person
 * opens a document through the permission-checked route, so every screen gets a `RefundView`, in which a
 * document is only its type, label, file name, size and the two permission-checked links.
 */
import type { PaRefundRequest, RefundDocument } from "../../../db/schema-payadv";
import type { DocumentRuleRow } from "../attachments/document-rules";
import { refundDocumentLabel, refundDocumentPath } from "./documents";

export interface RefundDocumentView {
  /** The position in the refund's list: what the document route takes. */
  index: number;
  type: string;
  label: string;
  fileName: string;
  sizeBytes: number;
  /** Opens it in the browser (inline). */
  href: string;
  /** Saves it (`?download=1`). */
  downloadHref: string;
}

/** The refund as a screen gets it: no storage address anywhere, and no workflow internals. */
export type RefundView = Omit<PaRefundRequest, "documents" | "stagePlan" | "workflowId" | "submittedByMemberId"> & { documents: RefundDocumentView[] };

export function toDocumentViews(refundId: string, documents: readonly RefundDocument[], rules: readonly Pick<DocumentRuleRow, "docType" | "label">[] = []): RefundDocumentView[] {
  return documents.map((document, index) => ({
    index,
    type: document.type,
    label: refundDocumentLabel(document.type, rules),
    fileName: document.fileName,
    sizeBytes: document.sizeBytes,
    href: refundDocumentPath(refundId, index),
    downloadHref: `${refundDocumentPath(refundId, index)}?download=1`,
  }));
}

export function toRefundView(refund: PaRefundRequest, rules: readonly Pick<DocumentRuleRow, "docType" | "label">[] = []): RefundView {
  const { documents, stagePlan: _stagePlan, workflowId: _workflowId, submittedByMemberId: _member, ...rest } = refund;
  void _stagePlan;
  void _workflowId;
  void _member;
  return { ...rest, documents: toDocumentViews(refund.id, documents, rules) };
}

/** "120 KB" / "1.4 MB" for a document line. */
export function formatFileSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}
