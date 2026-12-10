/**
 * The decision on a refund (pure), ported from the original's lib/advice/refund-review.ts: what the
 * authority may send (Recommend, Send back with remarks, or Reject with a reason), the wording of the
 * refusals, and the audit action each decision is written under.
 */
import { z } from "zod";
import type { RefundDecision } from "./status";

/** What the browser sends: Recommend, Send back or Reject. A reason is required for Send back and Reject. */
export const refundDecisionSchema = z
  .object({
    decision: z.enum(["RECOMMEND", "SEND_BACK", "REJECT"]),
    remarks: z.string().trim().max(1000).optional(),
  })
  .superRefine((value, context) => {
    if (value.decision === "RECOMMEND" || value.remarks) return;
    context.addIssue({
      code: "custom",
      path: ["remarks"],
      message: value.decision === "SEND_BACK" ? "Remarks are required to send a third party refund back." : "A reason is required to reject a third party refund.",
    });
  });

export type RefundDecisionInput = z.output<typeof refundDecisionSchema>;

/** The decision the API sends, as stored on the review row. */
export const REFUND_DECISION_FOR: Record<RefundDecisionInput["decision"], RefundDecision> = {
  RECOMMEND: "RECOMMENDED",
  SEND_BACK: "SENT_BACK",
  REJECT: "REJECTED",
};

/** The original's audit actions (a level's approval is written as REFUND_REQUEST_LEVEL_APPROVED). */
export const REFUND_AUDIT_ACTION = {
  SUBMITTED: "REFUND_REQUEST_SUBMITTED",
  RESUBMITTED: "REFUND_REQUEST_RESUBMITTED",
  RECOMMENDED: "REFUND_REQUEST_RECOMMENDED",
  SENT_BACK: "REFUND_REQUEST_SENT_BACK",
  REJECTED: "REFUND_REQUEST_REJECTED",
  LEVEL_APPROVED: "REFUND_REQUEST_LEVEL_APPROVED",
  PDF_GENERATED: "REFUND_REQUEST_PDF_GENERATED",
} as const;

/** The original's wording (messages the screens show as they are). */
export const NOT_WAITING_FOR_DECISION = "This third party refund request is not waiting for your decision.";
export const NOT_WAITING_FOR_CORRECTIONS = "This third party refund request is not waiting for your corrections.";
export const REFUND_NOT_FOUND = "Not found";
export const CHOOSE_AUTHORITY_MESSAGE = "Choose a recommending authority from the list.";
export const REFUNDS_NOT_ENABLED_MESSAGE = "Third party refund requests are not enabled yet.";

/** An amount for an email or a table: "4,720.00" (en-IN, two decimals), as the original formatted it. */
export function formatAmount(value: string | number): string {
  return Number(value).toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
}

/** "₹ 4,720.00" */
export const formatRupees = (value: string | number) => `₹ ${formatAmount(value)}`;

/** The total of a list of amounts, added in paise so 0.1 + 0.2 never shows as 0.30000000000000004: "4720.00". */
export function sumRupees(values: readonly (string | number)[]): string {
  const paise = values.reduce<number>((sum, value) => sum + Math.round(Number(value) * 100), 0);
  return (paise / 100).toFixed(2);
}
