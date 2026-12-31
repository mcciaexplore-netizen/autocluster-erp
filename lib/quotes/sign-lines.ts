/** The sign-off lines at the foot of the quotation sheet (Settings > Quotations): who is printed as Created by, Checked by and Approved by. */
export const MAKER_TOKEN = "maker";
export const MAKER_LABEL = "The person who made the quotation";

/** APPROVERS (the default): only the people who really approved that version in the ERP. FIXED: whoever holds the role chosen for each line. */
export const SIGNOFF_MODES = ["APPROVERS", "FIXED"] as const;
export type SignoffMode = (typeof SIGNOFF_MODES)[number];
export const SIGNOFF_MODE_LABEL: Record<SignoffMode, string> = { APPROVERS: "Actual approvers", FIXED: "Fixed names" };
export const signoffMode = (v: string | null | undefined): SignoffMode => (v === "FIXED" ? "FIXED" : "APPROVERS");

export interface ApprovalStep {
  requestId: string;
  stage: string;
  action: string;
  userId: string | null;
}

/**
 * The three lines with the real people. Line 1 is the maker. Line 2 is whoever gave the first approval and line 3 whoever gave the final one, of the
 * request of THIS version (`approvedRequestId`: empty when it needed no approval or is not approved yet). A line nobody approved is left out. No
 * signature pictures: an uploaded picture belongs to a role, and the approver may be someone else.
 */
export function approverSigns(
  lines: readonly { position: number; label: string }[],
  maker: string,
  approvedRequestId: string | null,
  steps: readonly ApprovalStep[],
  nameOf: (userId: string) => string,
): { label: string; name: string; signature: null }[] {
  const at = (stage: string) => [...new Set(steps.filter((s) => s.requestId === approvedRequestId && s.stage === stage && s.action === "APPROVE" && s.userId).map((s) => nameOf(s.userId!)).filter(Boolean))].join(" / ");
  return lines
    .map((l) => ({ label: l.label, name: l.position === 1 ? maker : !approvedRequestId ? "" : at(l.position === 2 ? "FIRST" : "FINAL"), signature: null, position: l.position }))
    .filter((l) => l.position === 1 || l.name)
    .map(({ label, name, signature }) => ({ label, name, signature }));
}
