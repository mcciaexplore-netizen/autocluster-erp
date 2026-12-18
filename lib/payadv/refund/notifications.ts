/**
 * The emails of the refund module, sent AFTER the step that caused them has committed (the original's
 * `notifyRefundSubmission` and the email half of `decideRefund`). They are notifications, never gates: a
 * missing authority email or a failed send is logged and never fails the submission or the decision (the
 * notify functions themselves never throw, and everything here is wrapped as well).
 *
 * The data of every email is built here, once, so the submit, resubmit and decision routes cannot drift
 * apart: the same wording of amount ("4,720.00"), the same links (the authority's review page, the
 * submitter's list, the submitter's edit page), the same people.
 */
import { absoluteLink } from "../server-links";
import { myRefundsPath, refundEditPath, refundReviewPath } from "../links";
import {
  notifyRefundAuthority,
  notifyRefundRecommended,
  notifyRefundRejected,
  notifyRefundSentBack,
  notifyRefundSubmitted,
} from "../email/notify";
import type { PaEmailOrg } from "../email/types";
import { formatAmount } from "./decision";
import type { RefundAuthorityContact, RefundEmailFacts } from "./email-facts";
import type { RefundDecision } from "./status";

export type { RefundAuthorityContact, RefundEmailFacts } from "./email-facts";

/**
 * A refund was submitted (or resubmitted): the recommending authority is asked to review it (a link to the
 * review page, sign-in required) and the submitter gets a confirmation. Best effort.
 */
export async function sendRefundSubmissionEmails(org: PaEmailOrg, refund: RefundEmailFacts, authority: RefundAuthorityContact): Promise<void> {
  try {
    const amount = formatAmount(refund.totalAmount);
    await notifyRefundAuthority(
      org,
      {
        displayNo: refund.serialNo,
        authorityName: authority.name,
        submittedByName: refund.submittedByName,
        payeeName: refund.payeeName,
        amount,
        natureOfExpenditure: refund.natureOfExpenditure,
        requestDate: refund.requestDate,
        reviewLink: await absoluteLink(refundReviewPath(refund.id)),
      },
      authority.email,
      refund.id,
    );
    await notifyRefundSubmitted(
      org,
      {
        displayNo: refund.serialNo,
        authorityName: authority.name,
        submittedByName: refund.submittedByName,
        payeeName: refund.payeeName,
        amount,
        requestDate: refund.requestDate,
        myRefundsLink: await absoluteLink(myRefundsPath),
      },
      refund.submittedByEmail,
      refund.id,
    );
  } catch (error) {
    console.error("[Refund] saved, but the notification emails failed", error);
  }
}

/**
 * The submitter is told what was decided: recommended, sent back (with the remarks and the link to correct
 * and resubmit the same request) or rejected (with the reason). `by` is the authority, or the person who
 * decided an approval level. Best effort.
 */
export async function sendRefundDecisionEmail(
  org: PaEmailOrg,
  refund: Pick<RefundEmailFacts, "id" | "serialNo" | "requestDate" | "submittedByName" | "submittedByEmail" | "payeeName" | "totalAmount">,
  decision: RefundDecision,
  by: string,
  remarks: string | null,
): Promise<void> {
  try {
    const base = { displayNo: refund.serialNo, submittedByName: refund.submittedByName, payeeName: refund.payeeName, amount: formatAmount(refund.totalAmount) };
    if (decision === "RECOMMENDED") {
      await notifyRefundRecommended(org, { ...base, recommendedBy: by, requestDate: refund.requestDate }, refund.submittedByEmail, refund.id);
    } else if (decision === "SENT_BACK") {
      await notifyRefundSentBack(org, { ...base, sentBackBy: by, remarks: remarks ?? "", editLink: await absoluteLink(refundEditPath(refund.id)) }, refund.submittedByEmail, refund.id);
    } else {
      await notifyRefundRejected(org, { ...base, rejectedBy: by, remarks: remarks ?? "" }, refund.submittedByEmail, refund.id);
    }
  } catch (error) {
    console.error("[Refund] decision recorded but the email to the submitter failed", error);
  }
}
