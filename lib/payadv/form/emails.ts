import "server-only";
import { notifyAuthorityApproval, notifySubmissionConfirmation } from "@/lib/payadv/email/notify";
import { authorityLinkPath, requestPdfPath } from "@/lib/payadv/links";
import { absoluteLink } from "@/lib/payadv/server-links";
import type { RequestMail } from "@/db/payadv/request-writer";

/**
 * The emails after a request is saved (ported from the original's submit and edit routes). They are sent AFTER the
 * commit and never fail the submission: a mail problem is logged by the email layer and the person still gets
 * their confirmation page. The wording and the layout of the emails are the email layer's.
 */
const formatAmount = (amount: number) => amount.toLocaleString("en-IN", { minimumFractionDigits: 2 });

async function authorityEmail(mail: RequestMail): Promise<void> {
  await notifyAuthorityApproval(
    mail.org,
    {
      displayNo: mail.displayNo,
      documentLabel: mail.documentLabel,
      authorityName: mail.authorityName,
      submittedByName: mail.submittedByName,
      payeeName: mail.payeeName,
      amount: formatAmount(mail.amount),
      natureOfExpenditure: mail.natureOfExpenditure,
      billReference: mail.billNo,
      paymentMode: mail.paymentMode,
      formDate: mail.formDate,
      approvalLink: await absoluteLink(authorityLinkPath(mail.authorityToken)),
      // A correction tells the authority this is a revised request, and why it was sent back.
      ...(mail.revisionCount > 0 ? { revisionCount: mail.revisionCount, previousRemarks: mail.previousRemarks } : {}),
    },
    mail.authorityEmail,
    { requestId: mail.requestId },
  );
}

/** A new request: the confirmation to the submitter, then the request to the recommending authority. */
export async function sendSubmissionEmails(mail: RequestMail): Promise<void> {
  try {
    const pdfLink = await absoluteLink(requestPdfPath(mail.requestId));
    await notifySubmissionConfirmation(
      mail.org,
      {
        displayNo: mail.displayNo,
        documentLabel: mail.documentLabel,
        authorityName: mail.authorityName,
        submittedByName: mail.submittedByName,
        payeeName: mail.payeeName,
        amount: formatAmount(mail.amount),
        paymentMode: mail.paymentMode,
        formDate: mail.formDate,
        paymentAdvicePdfLink: mail.paymentMode === "CASH" ? undefined : pdfLink,
        cashVoucherPdfLink: mail.paymentMode === "CASH" ? pdfLink : undefined,
      },
      mail.submittedByEmail,
      { requestId: mail.requestId },
    );
  } catch (error) {
    console.error("[Payment Desk] confirmation email failed", error);
  }
  try {
    await authorityEmail(mail);
  } catch (error) {
    console.error("[Payment Desk] authority email failed", error);
  }
}

/** A correction: only the authority is told again (as in the original), with the revision number and the send-back remarks. */
export async function sendResubmissionEmail(mail: RequestMail): Promise<void> {
  try {
    await authorityEmail(mail);
  } catch (error) {
    console.error("[Payment Desk] authority email failed", error);
  }
}
