/**
 * The email templates. Ported from the original app's lib/email/templates.test.ts and refund-emails.test.ts
 * (same wording and escaping checks) plus what is new here: the header, footer, logo, sign-off and
 * "sign in" wording are the organisation's own, and nothing of the original organisation is left in them.
 */
import { describe, expect, it } from "vitest";
import {
  emailBrandFor,
  escapeHtml,
  LOGO_CID,
  renderAuthorityApprovalEmail,
  renderPaymentDoneEmail,
  renderPaymentEntryEmail,
  renderRefundAuthorityEmail,
  renderRefundRecommendedEmail,
  renderRefundRejectedEmail,
  renderRefundSentBackEmail,
  renderRefundSubmittedEmail,
  renderSentBackEmail,
  renderSubmissionConfirmationEmail,
  renderSubmissionRecommendedEmail,
  renderSubmissionRejectedEmail,
  renderVendorMsmeRequestEmail,
  renderVerifiedEmail,
} from "./templates";

const org = {
  name: "Acme Chamber",
  address: "12 Station Road\nPune 411 001",
  letterheadTitle: "Acme Chamber of Commerce, Industries & Agriculture" as string | null,
  settings: {} as Record<string, unknown>,
};
const logo = { width: 160, height: 38 };
const brand = emailBrandFor(org, logo);
const noLogoBrand = emailBrandFor(org, null);

const text = (html: string) =>
  html
    .replace(/<style[\s\S]*?<\/style>/g, "")
    .replace(/<[^>]+>/g, " ")
    .replace(/&amp;/g, "&")
    .replace(/&nbsp;/g, " ")
    .replace(/\s+/g, " ")
    .trim();

const sentBack = {
  displayNo: "ACME/2026-27/0002",
  documentLabel: "Payment Advice",
  submittedByName: "Priya Sharma",
  sentBackBy: "Admin",
  remarks: "Please fix the amount",
  payeeName: "Acme Supplies",
  amount: "850.00",
  editLink: "https://example.test/edit/token",
};

describe("email templates: the original's wording and escaping", () => {
  it("every template references the logo via a CID attachment, not a hotlinked URL", () => {
    const message = renderSentBackEmail(sentBack, brand);
    expect(message.html).toContain(`src="cid:${LOGO_CID}"`);
    expect(message.html).not.toMatch(/<img[^>]+src="https?:/);
  });

  it("renders a fully substituted authority recommendation email with the expected subject", () => {
    const message = renderAuthorityApprovalEmail(
      {
        displayNo: "ACME/2026-27/0001",
        documentLabel: "Payment Advice",
        authorityName: "Asha Rao",
        submittedByName: "Priya Sharma",
        payeeName: "Acme Supplies",
        amount: "1,250.00",
        natureOfExpenditure: "Event printing",
        billReference: "INV-101",
        paymentMode: "NEFT",
        formDate: "2026-07-30",
        approvalLink: "https://example.test/approval/token",
      },
      brand,
    );
    expect(message.subject).toBe("Recommendation Required: Payment Advice ACME/2026-27/0001");
    expect(message.html).toContain("Payment Advice Recommendation Request");
    expect(message.html).toContain("Review &amp; Recommend");
    expect(message.html).not.toContain("Review &amp; Approve");
    expect(message.html).toContain("Event printing");
    expect(message.html).toContain("30/07/2026");
    expect(message.html).not.toContain("2026-07-30");
    expect(message.html).not.toContain("This is a resubmission");
    expect(message.html).toContain('href="https://example.test/approval/token"');
    expect(message.html).not.toContain("{{");
  });

  it("marks an authority email for a resubmission and includes escaped prior remarks", () => {
    const message = renderAuthorityApprovalEmail(
      {
        displayNo: "ACME/2026-27/0001",
        documentLabel: "Payment Advice",
        authorityName: "Asha Rao",
        submittedByName: "Priya Sharma",
        payeeName: "Acme Supplies",
        amount: "1,250.00",
        natureOfExpenditure: "Event printing",
        billReference: "INV-101",
        paymentMode: "NEFT",
        formDate: "30/07/2026",
        approvalLink: "https://example.test/approval/token",
        revisionCount: 2,
        previousRemarks: "Correct GST <script>alert(1)</script>",
      },
      brand,
    );
    expect(message.subject).toBe("[Resubmission - Revision 2] Recommendation Required: Payment Advice ACME/2026-27/0001");
    expect(message.html).toContain("This is a resubmission (revision 2)");
    expect(message.html).toContain("Previous remarks: Correct GST &lt;script&gt;alert(1)&lt;/script&gt;");
    expect(message.html).not.toContain("<script>alert(1)</script>");
  });

  it("keeps text typed by a person literal: dollar patterns and {{tokens}} in remarks are not interpreted", () => {
    const message = renderAuthorityApprovalEmail(
      {
        displayNo: "ACME/2026-27/0001",
        documentLabel: "Payment Advice",
        authorityName: "Asha Rao",
        submittedByName: "Priya Sharma",
        payeeName: "Acme Supplies",
        amount: "1,250.00",
        natureOfExpenditure: "Event printing",
        billReference: "INV-101",
        paymentMode: "NEFT",
        formDate: "30/07/2026",
        approvalLink: "https://example.test/approval/token",
        revisionCount: 1,
        previousRemarks: "Costs $& more, see {{amount}} and $1",
      },
      brand,
    );
    expect(message.html).toContain("Previous remarks: Costs $&amp; more, see {{amount}} and $1");
  });

  it("uses 'Cash Payment Voucher' and the voucher number for Cash submissions", () => {
    const message = renderAuthorityApprovalEmail(
      {
        displayNo: "CASH/ACME/2026-27/0001",
        documentLabel: "Cash Payment Voucher",
        authorityName: "Asha Rao",
        submittedByName: "Priya Sharma",
        payeeName: "Acme Supplies",
        amount: "1,250.00",
        natureOfExpenditure: "Event printing",
        billReference: "INV-101",
        paymentMode: "CASH",
        formDate: "30/07/2026",
        approvalLink: "https://example.test/approval/token",
      },
      brand,
    );
    expect(message.subject).toBe("Recommendation Required: Cash Payment Voucher CASH/ACME/2026-27/0001");
    expect(message.html).toContain("Cash Payment Voucher Recommendation Request");
    expect(message.html).not.toContain("{{");
  });

  it("renders the sent-back subject and escapes free-text remarks", () => {
    const message = renderSentBackEmail({ ...sentBack, remarks: "Please correct <script>alert(1)</script> & resubmit" }, brand);
    expect(message.subject).toBe("Action Required: Payment Advice ACME/2026-27/0002 Sent Back");
    expect(message.html).toContain("&lt;script&gt;alert(1)&lt;/script&gt; &amp; resubmit");
    expect(message.html).not.toContain("<script>alert(1)</script>");
    expect(message.html).not.toContain("{{");
  });

  it("uses 'Cash Payment Voucher' in the sent-back subject and body for Cash submissions", () => {
    const message = renderSentBackEmail({ ...sentBack, displayNo: "CASH/ACME/2026-27/0002", documentLabel: "Cash Payment Voucher" }, brand);
    expect(message.subject).toBe("Action Required: Cash Payment Voucher CASH/ACME/2026-27/0002 Sent Back");
    expect(message.html).toContain("Your Cash Payment Voucher submission has been sent back");
  });

  it("renders the recommended and rejected emails", () => {
    const recommended = renderSubmissionRecommendedEmail(
      { displayNo: "ACME/2026-27/0004", documentLabel: "Payment Advice", submittedByName: "Priya Sharma", recommendedBy: "Ganesh Mate", payeeName: "Acme Supplies", amount: "1,250.00", formDate: "2026-07-30" },
      brand,
    );
    expect(recommended.subject).toBe("Payment Advice ACME/2026-27/0004 Recommended - Forwarded to Finance");
    expect(recommended.html).toContain("recommended by <strong>Ganesh Mate</strong>");
    expect(recommended.html).toContain("Awaiting Finance Review");
    expect(recommended.html).toContain("30/07/2026");
    const rejected = renderSubmissionRejectedEmail(
      { displayNo: "ACME/2026-27/0055", documentLabel: "Payment Advice", submittedByName: "Sonal", rejectedBy: "Finance Admin", remarks: "Accidental duplicate", payeeName: "Duplicate Vendor", amount: "1,000.00" },
      brand,
    );
    expect(rejected.subject).toBe("Payment Advice ACME/2026-27/0055 Rejected");
    expect(rejected.html).toMatch(/Accidental duplicate[\s\S]*will never be reused/);
    expect(rejected.html).toContain("permanently rejected by <strong>Finance Admin</strong>");
  });

  it("renders the submission subject and omits the Cash Voucher button without its link", () => {
    const message = renderSubmissionConfirmationEmail(
      { displayNo: "ACME/2026-27/0003", documentLabel: "Payment Advice", authorityName: "Asha Rao", submittedByName: "Priya Sharma", payeeName: "Acme Supplies", amount: "850.00", paymentMode: "NEFT", formDate: "30/07/2026", paymentAdvicePdfLink: "https://example.test/advice/id/pdf" },
      brand,
    );
    expect(message.subject).toBe("Payment Advice ACME/2026-27/0003 Submitted");
    expect(message.html).toContain("Download Payment Advice");
    expect(message.html).toContain('href="https://example.test/advice/id/pdf"');
    expect(message.html).not.toContain("Download Cash Payment Voucher");
    expect(message.html).not.toContain("{{");
  });

  it("includes the Cash Voucher button, and omits the Payment Advice button, for Cash submissions", () => {
    const message = renderSubmissionConfirmationEmail(
      {
        displayNo: "CASH/ACME/2026-27/0004",
        documentLabel: "Cash Payment Voucher",
        authorityName: "Asha Rao",
        submittedByName: "Priya Sharma",
        payeeName: "Acme Supplies",
        amount: "850.00",
        paymentMode: "CASH",
        formDate: "30/07/2026",
        cashVoucherPdfLink: "https://example.test/advice/id/cash-voucher-pdf",
      },
      brand,
    );
    expect(message.subject).toBe("Cash Payment Voucher CASH/ACME/2026-27/0004 Submitted");
    expect(message.html).toContain("Download Cash Payment Voucher");
    expect(message.html).toContain("https://example.test/advice/id/cash-voucher-pdf");
    expect(message.html).not.toContain("Download Payment Advice");
    expect(message.html).not.toContain("{{");
  });

  it("even a mislabelled Cash payload (paymentAdvicePdfLink present) omits the button: paymentMode decides, not link presence", () => {
    const message = renderSubmissionConfirmationEmail(
      {
        displayNo: "CASH/ACME/2026-27/0006",
        documentLabel: "Cash Payment Voucher",
        authorityName: "Asha Rao",
        submittedByName: "Priya Sharma",
        payeeName: "Acme Supplies",
        amount: "850.00",
        paymentMode: "CASH",
        formDate: "30/07/2026",
        paymentAdvicePdfLink: "https://example.test/advice/id/pdf",
        cashVoucherPdfLink: "https://example.test/advice/id/cash-voucher-pdf",
      },
      brand,
    );
    expect(message.html).not.toContain("Download Payment Advice</a>");
  });
});

describe("renderVerifiedEmail / renderPaymentDoneEmail", () => {
  const verified = { displayNo: "ACME/2026-27/0007", submittedByName: "Priya Sharma", verifiedBy: "Sunil Kumar", documentLabel: "Payment Advice", payeeName: "Acme Supplies", amount: "1,250.00", formDate: "30/07/2026" };

  it("renders the specified subject and eyebrow, substituting the document label", () => {
    const message = renderVerifiedEmail(verified, brand);
    expect(message.subject).toBe("Payment Advice ACME/2026-27/0007 Verified");
    expect(message.html).toContain(">Verified<");
    expect(message.html).toContain("Sunil Kumar");
    expect(message.html).toContain("It is now Ready for Payment");
    expect(message.html).not.toContain("{{");
  });

  it("uses 'Cash Payment Voucher {display_no}' for a Cash submission", () => {
    const message = renderVerifiedEmail({ ...verified, displayNo: "CASH/ACME/2026-27/0009", documentLabel: "Cash Payment Voucher" }, brand);
    expect(message.subject).toBe("Cash Payment Voucher CASH/ACME/2026-27/0009 Verified");
  });

  it("does not include a download button: this email is informational only", () => {
    expect(renderVerifiedEmail(verified, brand).html).not.toContain("<a href");
  });

  it("payment done: Payment Advice and Cash wording", () => {
    const neft = renderPaymentDoneEmail({ displayNo: "ACME/2026-27/0011", submittedByName: "Priya Sharma", documentLabel: "Payment Advice", payeeName: "Acme Supplies", amount: "1,250.00", formDate: "30/07/2026" }, brand);
    expect(neft.subject).toBe("Payment Advice ACME/2026-27/0011 - Payment Done");
    expect(neft.html).toContain("ACME/2026-27/0011 has been paid");
    const cash = renderPaymentDoneEmail({ displayNo: "CASH/ACME/2026-27/0012", submittedByName: "Priya Sharma", documentLabel: "Cash Payment Voucher", payeeName: "Acme Supplies", amount: "850.00", formDate: "30/07/2026" }, brand);
    expect(cash.subject).toBe("Cash Payment Voucher CASH/ACME/2026-27/0012 - Payment Done");
    expect(cash.html).toContain("CASH/ACME/2026-27/0012 has been paid");
  });
});

describe("renderPaymentEntryEmail", () => {
  const base = {
    displayNo: "ACME/2026-27/0050",
    submittedByName: "Priya Sharma",
    documentLabel: "Payment Advice",
    payeeName: "Acme Supplies",
    entryAmount: "400.00",
    remarks: "Basic Amount paid now",
    totalPaid: "400.00",
    payableAmount: "1,000.00",
    remaining: "600.00",
    formDate: "01/08/2026",
  };

  it("labels a partial payment clearly, states the remaining balance, and never mentions 'Payment Complete'", () => {
    const message = renderPaymentEntryEmail({ ...base, isFinal: false }, brand);
    expect(message.subject).toBe("Payment Advice ACME/2026-27/0050 - Partial Payment Recorded");
    expect(message.html).toContain("This is a partial payment; ₹ 600.00 remains to be paid.");
    expect(message.html).not.toContain("Payment Complete");
    expect(message.html).not.toContain("{{");
  });

  it("labels the final payment clearly and never claims a balance remains", () => {
    const message = renderPaymentEntryEmail({ ...base, entryAmount: "600.00", totalPaid: "1,000.00", remaining: "0.00", isFinal: true }, brand);
    expect(message.subject).toBe("Payment Advice ACME/2026-27/0050 - Payment Complete");
    expect(message.html).toContain("full payable amount has now been settled");
    expect(message.html).not.toContain("Partial Payment Recorded");
  });

  it("shows this entry's own amount and remarks, escaped", () => {
    const message = renderPaymentEntryEmail({ ...base, remarks: "<script>alert(1)</script>", isFinal: false }, brand);
    expect(message.html).toContain("₹ 400.00");
    expect(message.html).not.toContain("<script>alert(1)</script>");
    expect(message.html).toContain("&lt;script&gt;");
  });
});

describe("renderVendorMsmeRequestEmail", () => {
  const data = { vendorName: "Example Vendor Pvt Ltd", submitterName: "Jane Submitter", deadline: "08/10/2026" };

  it("renders the exact subject, with a colon rather than an em dash, and no em dashes anywhere", () => {
    const message = renderVendorMsmeRequestEmail(data, brand);
    expect(message.subject).toBe("MSME Status Declaration Required: Example Vendor Pvt Ltd");
    expect(message.subject).not.toContain("—");
    expect(message.html).not.toContain("—");
  });

  it("keeps the statutory wording verbatim", () => {
    const html = renderVendorMsmeRequestEmail(data, brand).html;
    expect(html).toContain("Dear Example Vendor Pvt Ltd,");
    expect(html).toContain("08/10/2026");
    expect(html).toContain("As per the Ministry of Corporate Affairs' Specified Companies (Furnishing of information about payment to micro and small enterprise suppliers) Order, 2019 (attached), companies must report payments to MSME suppliers delayed beyond 45 days.");
    expect(html).toContain("To comply, we need your MSME status on record. Please share one of the following within 7 days:");
    expect(html).toContain("If registered as Micro/Small/Medium: your Udyam Registration Certificate, or");
    expect(html).toContain("If not registered under MSME: a signed declaration on your letterhead (template attached)");
    expect(html).toContain("we'll record your status as non-MSME for reporting purposes.");
    expect(html).toContain("This is a statutory requirement. We appreciate a prompt response.");
  });

  it("closes with the submitter and the sending organisation's own name", () => {
    const html = renderVendorMsmeRequestEmail(data, brand).html;
    expect(html).toContain("Regards,<br>Jane Submitter<br>Acme Chamber of Commerce, Industries &amp; Agriculture</p>");
    const plain = renderVendorMsmeRequestEmail(data, emailBrandFor({ ...org, letterheadTitle: null }, null)).html;
    expect(plain).toContain("Regards,<br>Jane Submitter<br>Acme Chamber</p>");
  });

  it("escapes HTML in the vendor and submitter names", () => {
    const message = renderVendorMsmeRequestEmail({ ...data, vendorName: "<script>alert(1)</script>", submitterName: "<b>x</b>" }, brand);
    expect(message.html).not.toContain("<script>alert(1)</script>");
    expect(message.html).toContain("&lt;script&gt;");
    expect(message.html).toContain("&lt;b&gt;x&lt;/b&gt;");
  });
});

describe("refund emails (their own wording, accurate for a refund)", () => {
  const base = { displayNo: "REF/ACME/2026-27/0008", submittedByName: "Sandhya Acharya", payeeName: "Deccan Mechanical", amount: "4,720.00" };

  it("asks the authority to review, with a link that says sign-in is needed", () => {
    const { subject, html } = renderRefundAuthorityEmail({ ...base, authorityName: "Aniruddha Brahma", natureOfExpenditure: "Refund of participation fee", requestDate: "2026-11-24", reviewLink: "https://example.test/payment-desk/approvals/refund/abc" }, brand);
    expect(subject).toBe("Recommendation Required: Third Party Refund Request REF/ACME/2026-27/0008");
    const body = text(html);
    expect(body).toContain("Dear Aniruddha Brahma");
    expect(body).toContain("Recommending Authority for this third party refund request, submitted by Sandhya Acharya on 24/11/2026");
    expect(body).toContain("Payee Deccan Mechanical");
    expect(body).toContain("Amount ₹ 4,720.00");
    expect(body).toContain("Reason Refund of participation fee");
    expect(body).toContain("Sign in with your Acme Chamber account to continue.");
    expect(html).toContain('href="https://example.test/payment-desk/approvals/refund/abc"');
    expect(body).not.toContain("does not require a login");
    expect(body).not.toContain("Payment Mode");
    expect(body).not.toContain("Bill / Reference");
  });

  it("confirms to the submitter who it was routed to and where to find it", () => {
    const { subject, html } = renderRefundSubmittedEmail({ ...base, authorityName: "Aniruddha Brahma", requestDate: "2026-11-24", myRefundsLink: "https://example.test/payment-desk/refunds" }, brand);
    expect(subject).toBe("Third Party Refund Request REF/ACME/2026-27/0008 Submitted");
    const body = text(html);
    expect(body).toContain("routed to Aniruddha Brahma (Recommending Authority) for recommendation");
    expect(body).toContain("under My Third Party Refunds on your dashboard");
    expect(body).not.toContain("attach the corresponding documents");
    expect(body).not.toContain("business days");
  });

  it("tells the submitter it was recommended and forwarded to Finance", () => {
    const { subject, html } = renderRefundRecommendedEmail({ ...base, recommendedBy: "Aniruddha Brahma", requestDate: "2026-11-24" }, brand);
    expect(subject).toBe("Third Party Refund Request REF/ACME/2026-27/0008 Recommended - Forwarded to Finance");
    expect(text(html)).toContain("recommended by Aniruddha Brahma and forwarded to the Finance & Accounts team");
    expect(text(html)).toContain("Current Stage Awaiting Finance Review");
  });

  it("sends the remarks back with a link to edit and resubmit the same request", () => {
    const link = "https://example.test/payment-desk/refunds/71111111-1111-4111-8111-111111111111/edit";
    const { subject, html } = renderRefundSentBackEmail({ ...base, sentBackBy: "Aniruddha Brahma", remarks: "Amount does not match the invoice", editLink: link }, brand);
    expect(subject).toBe("Action Required: Third Party Refund Request REF/ACME/2026-27/0008 Sent Back");
    const body = text(html);
    expect(body).toContain("sent back by Aniruddha Brahma");
    expect(body).toContain("edit and resubmit the same request. It keeps its reference number and goes back to the same recommending authority.");
    expect(body).toContain("Remarks Amount does not match the invoice");
    expect(body).toContain("Edit and Resubmit");
    expect(html).toContain(`href="${link}"`);
    expect(body).not.toContain("submit a new third party refund request");
    expect(body).not.toContain("expires in 14 days");
  });

  it("tells the submitter it was rejected, that it is final, and why", () => {
    const { subject, html } = renderRefundRejectedEmail({ ...base, rejectedBy: "Aniruddha Brahma", remarks: "Not a refundable item" }, brand);
    expect(subject).toBe("Third Party Refund Request REF/ACME/2026-27/0008 Rejected");
    const body = text(html);
    expect(body).toContain("rejected by Aniruddha Brahma");
    expect(body).toContain("This is final: the request is closed and will not be processed or paid.");
    expect(body).toContain("Reason Not a refundable item");
    expect(body).toContain("will never be reused");
    expect(html).not.toContain("—");
  });

  it("escapes anything typed by a person before it goes into the HTML", () => {
    const { html } = renderRefundSentBackEmail({ ...base, submittedByName: "<b>Eve</b>", payeeName: "A & B <script>", sentBackBy: "X", remarks: '"><img src=x>', editLink: "https://x/refund?a=1&b=2" }, brand);
    expect(html).not.toContain("<script>");
    expect(html).not.toContain("<img src=x>");
    expect(html).toContain("&lt;b&gt;Eve&lt;/b&gt;");
    expect(html).toContain("A &amp; B &lt;script&gt;");
    expect(html).toContain("a=1&amp;b=2");
  });
});

describe("the organisation's own branding", () => {
  it("prints the letterhead title, the address and the logo (by CID, with the organisation's name as alt text)", () => {
    const { html } = renderSentBackEmail(sentBack, brand);
    expect(html).toContain('<img src="cid:org-logo" alt="Acme Chamber" width="160" height="38"');
    expect(html).toContain("Acme Chamber of Commerce, Industries &amp; Agriculture</div>");
    expect(html).toContain("12 Station Road<br>Pune 411 001");
    expect(html).toContain("margin-top:14px;");
  });

  it("uses the organisation's name when there is no letterhead title, and leaves out an empty address", () => {
    const { html } = renderSentBackEmail(sentBack, emailBrandFor({ ...org, letterheadTitle: "  ", address: "" }, logo));
    expect(html).toContain(">Acme Chamber</div>");
    expect(html).not.toContain("padding-top:4px");
  });

  it("without a logo there is no image at all (never a broken one) and no gap above the title", () => {
    const { html } = renderSentBackEmail(sentBack, noLogoBrand);
    expect(html).not.toContain("<img");
    expect(html).not.toContain("cid:");
    expect(html).not.toContain("margin-top:14px;");
    expect(html).toContain("Acme Chamber of Commerce, Industries &amp; Agriculture");
  });

  it("the footer names the organisation's Payment Desk", () => {
    const { html } = renderVerifiedEmail({ displayNo: "A/1", submittedByName: "P", verifiedBy: "V", documentLabel: "Payment Advice", payeeName: "X", amount: "1", formDate: "30/07/2026" }, brand);
    expect(html).toContain("This is an automated notification from the Acme Chamber Payment Desk.<br>Please do not reply directly to this email.");
  });

  it("nothing of the original organisation is left behind, in any email", () => {
    const all = [
      renderSentBackEmail(sentBack, brand).html,
      renderVendorMsmeRequestEmail({ vendorName: "V", submitterName: "S", deadline: "08/10/2026" }, brand).html,
      renderRefundAuthorityEmail({ displayNo: "R/1", submittedByName: "S", payeeName: "P", amount: "1", authorityName: "A", natureOfExpenditure: "N", requestDate: "2026-11-24", reviewLink: "https://x.test/r" }, brand).html,
    ].join("\n");
    expect(all).not.toMatch(/MCCIA|Mahratta|Senapati|Sunil Salunke|Payment Advice system/i);
  });

  it("escapes the organisation's own texts, and they can never be taken for template tokens", () => {
    const hostile = emailBrandFor({ ...org, name: "Evil <script>x</script> {{amount}}", letterheadTitle: null, address: "<b>1</b> {{payee_name}}" }, logo);
    const { html } = renderSentBackEmail(sentBack, hostile);
    expect(html).not.toContain("<script>x</script>");
    expect(html).toContain("Evil &lt;script&gt;x&lt;/script&gt; {{amount}}");
    expect(html).toContain("&lt;b&gt;1&lt;/b&gt; {{payee_name}}");
    expect(html).not.toContain("<b>1</b>");
  });

  it("the edit link's lifetime is the organisation's setting (the original's 14 days by default)", () => {
    expect(renderSentBackEmail(sentBack, brand).html).toContain("This link expires in 14 days and does not require a login.");
    expect(renderSentBackEmail(sentBack, emailBrandFor({ ...org, settings: { editLinkDays: 30 } }, logo)).html).toContain("This link expires in 30 days");
    expect(renderSentBackEmail(sentBack, emailBrandFor({ ...org, settings: { editLinkDays: 1 } }, logo)).html).toContain("This link expires in 1 day and");
  });

  it("emailBrandFor reads the heading from the letterhead title", () => {
    expect(brand).toMatchObject({ orgName: "Acme Chamber", title: "Acme Chamber of Commerce, Industries & Agriculture", address: "12 Station Road\nPune 411 001", logo, editLinkDays: 14 });
  });
});

describe("escapeHtml", () => {
  it("escapes the five HTML characters and accepts numbers", () => {
    expect(escapeHtml(`<a href="x">'&'</a>`)).toBe("&lt;a href=&quot;x&quot;&gt;&#39;&amp;&#39;&lt;/a&gt;");
    expect(escapeHtml(12.5)).toBe("12.5");
  });
});
