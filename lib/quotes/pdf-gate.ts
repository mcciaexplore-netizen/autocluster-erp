/**
 * Who may get the PDF of a quotation (Issue #101). A quotation whose special discount (or rate) has not been approved is not a quotation
 * the customer may have yet: its PDF is refused, with a plain sentence saying why, on the download route, on the page and in the list.
 * One rule for all of them. Plain function: safe in the browser, the server and the tests.
 */
export const WAITING_STATES = ["TO_ASK", "WAITING", "REJECTED"] as const;

export interface PdfGateInput {
  /** The quotation's own approval state: NONE, TO_ASK, WAITING, APPROVED or REJECTED. */
  approvalState: string;
  /** A version asked for by its id (?version=): its kind (ORIGINAL, REVISION, AMENDMENT, SUPPLEMENTARY) and its own status. */
  version?: { kind: string; status: string } | null;
}

/** The sentence to show instead of the PDF; null when the PDF may be given. */
export function quotationPdfBlock(a: PdfGateInput): string | null {
  const v = a.version;
  // A revision or supplementary has its own approval: only an APPLIED one has been approved (or needed none).
  if (v && v.status !== "APPLIED") {
    return v.status === "TO_ASK" || v.status === "WAITING"
      ? "This revision is waiting for approval. Its PDF can be downloaded once it is approved."
      : "This revision was not approved, so its PDF cannot be downloaded.";
  }
  // The quotation itself (and its first issue, which is the same content): the approval of its rate or discount.
  if (v && v.kind !== "ORIGINAL") return null;
  if (a.approvalState === "TO_ASK") return "A rate or discount on this quotation needs approval first. The PDF can be downloaded once it is approved.";
  if (a.approvalState === "WAITING") return "This quotation is waiting for the approval of its rate or discount. The PDF can be downloaded once it is approved.";
  if (a.approvalState === "REJECTED") return "The approval of the rate or discount was not given, so the PDF cannot be downloaded. Change the rates, or ask for approval again.";
  return null;
}
