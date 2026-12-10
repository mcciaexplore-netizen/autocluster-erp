/**
 * Finance's vendor request handling: the pure parts (no database, no clock).
 *
 * Ported from the original Payment Advice application:
 *  - lib/advice/vendor-requests.ts: `findPossibleDuplicateVendors` (the lenient, warning-only duplicate
 *    check shown before a request is approved) and the MSME status rule used to create the vendor;
 *  - app/admin/vendor-requests/page.tsx: the MSME status labels, the Pending / Approved / Sent Back state
 *    of a request, the "no longer linked to its PA" rule and the two follow-up counts;
 *  - the wording of every refusal the approve / send back / review routes answered (kept word for word).
 *
 * The vendors compared against are always passed in (the signed-in organisation's own active vendors).
 */
import { scoreVendorsByName, type VendorNameCandidate } from "../vendor-name-matching";

/** The original's duplicate bar: a lenient warning, much lower than the strict auto-select gate of the invoice auto-fill. */
export const DUPLICATE_WARNING_THRESHOLD = 0.8;

/**
 * Lenient, warning-only duplicate check shown to Finance before they approve a vendor request. A false
 * positive just means an extra glance at a name Finance can dismiss. Never blocks approval.
 */
export function findPossibleDuplicateVendors<T extends VendorNameCandidate>(
  requestedName: string,
  activeVendors: T[],
  threshold: number = DUPLICATE_WARNING_THRESHOLD,
): { vendor: T; score: number }[] {
  return scoreVendorsByName(requestedName, activeVendors).filter((s) => s.score >= threshold);
}

export type MsmeStatus = "MICRO" | "SMALL" | "MEDIUM" | "NOT_REGISTERED" | "UNKNOWN";

export const MSME_STATUS_LABELS: Record<string, string> = {
  MICRO: "Micro",
  SMALL: "Small",
  MEDIUM: "Medium",
  NOT_REGISTERED: "Not Registered",
  UNKNOWN: "Not Sure",
};

/** The label of a request's MSME status; an empty or unknown value reads "Not Sure", as in the original. */
export function msmeStatusLabel(status: string | null | undefined): string {
  return MSME_STATUS_LABELS[status ?? "UNKNOWN"] ?? "Not Sure";
}

/** Micro, small and medium enterprises are MSMEs; everything else is not. */
export function isMsmeFromStatus(status: MsmeStatus | string | null | undefined): boolean {
  return status === "MICRO" || status === "SMALL" || status === "MEDIUM";
}

export function trimmedOrNull(value: string | null | undefined): string | null {
  const trimmed = value?.trim();
  return trimmed ? trimmed : null;
}

export type VendorRequestState = "Approved" | "Sent Back" | "Pending";

/** The state of a vendor request, derived from its timestamps: approved wins over sent back, otherwise pending. */
export function vendorRequestState(request: { approvedAt: Date | null; sentBackAt: Date | null }): VendorRequestState {
  if (request.approvedAt) return "Approved";
  if (request.sentBackAt) return "Sent Back";
  return "Pending";
}

/**
 * A pending request is "detached" when its Payment Advice no longer points at it: the submitter picked a
 * real vendor (or filed another request) on resubmission. It can then be neither approved nor sent back.
 */
export function isDetachedRequest(request: { id: string; approvedAt: Date | null; sentBackAt: Date | null }, adviceCurrentRequestId: string | null | undefined): boolean {
  return vendorRequestState(request) === "Pending" && (adviceCurrentRequestId ?? null) !== request.id;
}

/** A pending request with no MSME document on file still needs an MSME follow-up. */
export function needsMsmeFollowUp(request: { approvedAt: Date | null; sentBackAt: Date | null }, hasMsmeDocument: boolean): boolean {
  return vendorRequestState(request) === "Pending" && !hasMsmeDocument;
}

/** "₹ 1,234.50" (Indian digit grouping, two decimals): the amount format of the review cards. */
export function formatRupees(value: string | number): string {
  return `₹ ${Number(value).toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}

/** The words of every refusal, exactly as the original's routes answered them. */
export const VENDOR_REQUEST_MESSAGES = {
  requestNotFound: "Vendor request not found.",
  alreadyApproved: "Already approved.",
  alreadySentBack: "Already sent back.",
  sentBackMustResubmit: "This request was sent back - it must be resubmitted first.",
  detached:
    "This request is no longer linked to its Payment Advice - the submitter likely picked a different vendor on resubmission.",
  nameAndAddressRequired: "Vendor name and address are required.",
  exactDuplicate:
    "A vendor with this exact name already exists. Use the Historical Review tab on Vendor Addition Requests to link to it instead of approving a duplicate.",
  adviceNotFound: "Linked Payment Advice not found.",
  rejectedClosed: "A rejected submission is permanently closed.",
  submissionNotFound: "Submission not found.",
  onlyRegularAdvice: "Only regular Payment Advice submissions can be reviewed here.",
  alreadyLinked: "This submission is already linked to a vendor.",
  activeVendorNotFound: "Active vendor not found.",
  sameNameExists: "A vendor with this name already exists. Link to the existing vendor instead.",
  cannotApprove: "Your account cannot approve vendor requests.",
  cannotSendBack: "Your account cannot send back vendor requests.",
  cannotReview: "Your account cannot review vendor matches.",
  approveFailed: "Could not approve this vendor request. Please try again.",
  sendBackFailed: "Could not send this request back. Please try again.",
  reviewFailed: "Could not resolve this vendor. Please try again.",
  noMsmeConfirm: "This vendor has no MSME document attached. Approve anyway?",
} as const;

export const approvedBlockedByStatus = (documentLabel: string) => `An approved ${documentLabel} cannot be sent back.`;

/**
 * Where the MSME document of a vendor request of this organisation lives in private storage. The stored
 * value is what the upload recorded: a storage address or a path. Only a path under this organisation's
 * own folder (`pa/<orgId>/`) is ever read, so a request row can never be made to stream another
 * organisation's (or any other) file. Returns null when the value is not such a path.
 */
export function msmeBlobPathname(orgId: string, stored: string | null | undefined): string | null {
  const value = stored?.trim();
  if (!value) return null;
  let path = value;
  if (/^https?:\/\//i.test(value)) {
    try {
      path = decodeURIComponent(new URL(value).pathname);
    } catch {
      return null;
    }
  }
  path = path.replace(/^\/+/, "");
  if (!path.startsWith(`pa/${orgId}/`) || path.split("/").includes("..")) return null;
  return path;
}

/** The original's rule: JPEG and PNG by extension, anything else is served as a PDF. */
export function msmeContentType(stored: string): string {
  if (/\.jpe?g($|\?)/i.test(stored)) return "image/jpeg";
  if (/\.png($|\?)/i.test(stored)) return "image/png";
  return "application/pdf";
}

/** The sender's address as the first entry of x-forwarded-for, as every original route recorded it. */
export function clientIpFrom(forwardedFor: string | null | undefined): string | null {
  return forwardedFor?.split(",")[0]?.trim() || null;
}
