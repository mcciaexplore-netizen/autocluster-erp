/**
 * Can the Recommending Authority still act on this request? Port of the original `authorityActionError`
 * (lib/advice/authority-token.ts), shared by the emailed-link routes and the signed-in actions so the
 * double-action rules can't drift between them. Pure: `now` is the caller's clock.
 *
 * Returns a message to show as it is, or null when Recommend / Send back / Reject are still valid.
 */
export interface AuthorityActionState {
  status: string;
  authorityApprovedAt: Date | null;
  authorityRejectedAt: Date | null;
  authorityTokenExpiresAt: Date | null;
}

export interface AuthorityActionOptions {
  now: Date;
  /** The emailed link ("LINK") can expire; a signed-in authority is not bound by the link's lifetime ("LOGIN"). */
  via: "LINK" | "LOGIN";
  /** The request's own name ("Payment Advice", "Cash Payment Voucher"): the original always said "Payment Advice". */
  documentLabel?: string;
}

export const AUTHORITY_LINK_EXPIRED_MESSAGE = "This recommendation link has expired. Please contact Accounts.";

export function authorityActionError(request: AuthorityActionState, { now, via, documentLabel = "Payment Advice" }: AuthorityActionOptions): string | null {
  if (request.status === "REJECTED") return "This submission has been permanently rejected.";
  if (request.authorityApprovedAt) return `This ${documentLabel} has already been recommended.`;
  if (request.authorityRejectedAt) return `This ${documentLabel} has already been sent back to the submitter.`;
  // Sent back by Finance before the authority acted: nothing to recommend until the submitter resubmits.
  if (request.status === "SENT_BACK") return "This request has been sent back to the submitter. It can't be actioned until it is resubmitted.";
  if (request.status !== "SUBMITTED") return "This request is no longer waiting for the Recommending Authority.";
  if (via === "LINK" && request.authorityTokenExpiresAt && request.authorityTokenExpiresAt.getTime() < now.getTime()) return AUTHORITY_LINK_EXPIRED_MESSAGE;
  return null;
}

/** The message when the page the person had open is of an older submission round than the request now is. */
export const REVISION_CHANGED_MESSAGE = "This request was changed after you opened it. Please refresh the page and review it again.";
