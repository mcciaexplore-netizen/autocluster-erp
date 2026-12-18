/**
 * The notify functions and the transport behind them, with the providers, the database and the logo
 * download replaced by mocks. Ported from the original app's lib/email/notify.test.ts (same behaviour
 * checks: preview by default, Gmail default provider, dormant-but-ready Resend, test-recipient override,
 * "no email on file" fallback, failures never thrown, EMAIL_SEND_FAILED rows, the MSME email's own rules),
 * plus what is new: per-organisation sender name, logo and header, and the EMAIL_PREVIEW audit rows.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  resendSend: vi.fn(),
  gmailSendMail: vi.fn(),
  createTransport: vi.fn(),
  writeAuditSafe: vi.fn(),
  loadOrgLogo: vi.fn(),
}));
vi.mock("resend", () => ({
  Resend: class {
    emails = { send: mocks.resendSend };
  },
}));
vi.mock("nodemailer", () => {
  mocks.createTransport.mockImplementation(() => ({ sendMail: mocks.gmailSendMail }));
  return { default: { createTransport: mocks.createTransport }, createTransport: mocks.createTransport };
});
vi.mock("@/db", () => ({ db: { fake: true } }));
vi.mock("@/db/payadv/audit-writer", () => ({ writeAuditSafe: mocks.writeAuditSafe }));
vi.mock("@/lib/payadv/logo", () => ({ loadOrgLogo: mocks.loadOrgLogo }));

import {
  notifyAuthorityApproval,
  notifyPaymentDone,
  notifyPaymentEntry,
  notifyRefundAuthority,
  notifyRefundRecommended,
  notifyRefundRejected,
  notifyRefundSentBack,
  notifyRefundSubmitted,
  notifySentBack,
  notifySubmissionConfirmation,
  notifySubmissionRecommended,
  notifySubmissionRejected,
  notifyVerified,
  sendVendorMsmeRequestEmail,
} from "./notify";
import type { PaEmailOrg } from "./types";

const org: PaEmailOrg = { id: "org-1", name: "Acme Chamber", address: "12 Station Road, Pune", letterheadTitle: "Acme Chamber of Commerce", logoUrl: null, settings: {} };
const otherOrg: PaEmailOrg = { id: "org-2", name: "Beta Guild", address: "", letterheadTitle: null, logoUrl: null, settings: { emailFromName: "Beta Finance Desk" } };

// A real 1085 x 258 PNG header: the email must show it at the original's 160 x 38.
const logoBytes = Buffer.alloc(40);
logoBytes.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a], 0);
logoBytes.writeUInt32BE(1085, 16);
logoBytes.writeUInt32BE(258, 20);
const logo = { data: logoBytes, format: "png" as const };

const submissionConfirmationData = {
  displayNo: "ACME/2026-27/0001",
  documentLabel: "Payment Advice",
  authorityName: "Asha Rao",
  submittedByName: "Priya Sharma",
  payeeName: "Acme Supplies",
  amount: "1,250.00",
  paymentMode: "NEFT",
  formDate: "30/07/2026",
  paymentAdvicePdfLink: "https://example.test/advice/id/pdf",
};
const sentBackData = { displayNo: "ACME/2026-27/0002", documentLabel: "Payment Advice", submittedByName: "Priya Sharma", sentBackBy: "Admin", remarks: "Please fix the amount", payeeName: "Acme Supplies", amount: "850.00", editLink: "https://example.test/edit/token" };
const submissionRecommendedData = { displayNo: "ACME/2026-27/0004", documentLabel: "Payment Advice", submittedByName: "Priya Sharma", recommendedBy: "Ganesh Mate", payeeName: "Acme Supplies", amount: "1,250.00", formDate: "30/07/2026" };
const submissionRejectedData = { displayNo: "ACME/2026-27/0055", documentLabel: "Payment Advice", submittedByName: "Sonal", rejectedBy: "Finance Admin", remarks: "Accidental duplicate", payeeName: "Duplicate Vendor", amount: "1,000.00" };
const verifiedData = { displayNo: "ACME/2026-27/0003", submittedByName: "Priya Sharma", verifiedBy: "Finance Person", documentLabel: "Payment Advice", payeeName: "Acme Supplies", amount: "850.00", formDate: "30/07/2026" };
const paymentDoneData = { displayNo: "ACME/2026-27/0009", submittedByName: "Priya Sharma", documentLabel: "Payment Advice", payeeName: "Acme Supplies", amount: "850.00", formDate: "30/07/2026" };
const paymentEntryData = { displayNo: "ACME/2026-27/0050", submittedByName: "Priya Sharma", documentLabel: "Payment Advice", payeeName: "Acme Supplies", entryAmount: "400.00", remarks: "Basic Amount paid now", isFinal: false, totalPaid: "400.00", payableAmount: "1,000.00", remaining: "600.00", formDate: "01/08/2026" };
const authorityApprovalData = { displayNo: "ACME/2026-27/0004", documentLabel: "Payment Advice", authorityName: "Ganesh Mate", submittedByName: "Priya Sharma", payeeName: "Acme Supplies", amount: "1,250.00", natureOfExpenditure: "Event printing", billReference: "INV-101", paymentMode: "NEFT", formDate: "30/07/2026", approvalLink: "https://example.test/pd/authority/token" };
const refundBase = { displayNo: "REF/ACME/2026-27/0008", submittedByName: "Sandhya Acharya", payeeName: "Deccan Mechanical", amount: "4,720.00" };

const auditCalls = () => mocks.writeAuditSafe.mock.calls.map((c) => c[1] as { orgId: string; action: string; requestId: string | null; refundId: string | null; vendorRequestId: string | null; actor: string; details: Record<string, unknown> });
const failedRows = () => auditCalls().filter((c) => c.action === "EMAIL_SEND_FAILED");
const previewRows = () => auditCalls().filter((c) => c.action === "EMAIL_PREVIEW");

describe("lib/payadv/email/notify.ts", () => {
  let infoSpy: ReturnType<typeof vi.spyOn>;
  let warnSpy: ReturnType<typeof vi.spyOn>;
  let errorSpy: ReturnType<typeof vi.spyOn>;

  beforeEach(() => {
    vi.clearAllMocks();
    vi.unstubAllEnvs();
    mocks.loadOrgLogo.mockResolvedValue(null);
    mocks.writeAuditSafe.mockResolvedValue(true);
    infoSpy = vi.spyOn(console, "info").mockImplementation(() => {});
    warnSpy = vi.spyOn(console, "warn").mockImplementation(() => {});
    errorSpy = vi.spyOn(console, "error").mockImplementation(() => {});
  });

  afterEach(() => {
    vi.unstubAllEnvs();
  });

  describe("preview mode (the default: must stay the default)", () => {
    it("makes zero calls to any provider when EMAIL_MODE is unset, and says so in the log", async () => {
      expect(await notifySubmissionConfirmation(org, submissionConfirmationData, "submitter@example.com")).toBe("preview");
      expect(mocks.gmailSendMail).not.toHaveBeenCalled();
      expect(mocks.resendSend).not.toHaveBeenCalled();
      expect(mocks.createTransport).not.toHaveBeenCalled();
      expect(infoSpy).toHaveBeenCalledWith(expect.stringContaining("[Email preview: submission confirmation]"), expect.anything());
    });

    it("makes zero calls for any EMAIL_MODE value other than exactly 'live'", async () => {
      for (const value of ["Live", "LIVE", "true", "1", " live", ""]) {
        vi.stubEnv("EMAIL_MODE", value);
        expect(await notifySentBack(org, sentBackData, "submitter@example.com")).toBe("preview");
      }
      expect(mocks.gmailSendMail).not.toHaveBeenCalled();
      expect(mocks.resendSend).not.toHaveBeenCalled();
    });

    it("every notify function stays in preview mode by default", async () => {
      const results = await Promise.all([
        notifyVerified(org, verifiedData, "s@example.com"),
        notifyAuthorityApproval(org, authorityApprovalData, "a@example.com"),
        notifySubmissionRecommended(org, submissionRecommendedData, "s@example.com"),
        notifySubmissionRejected(org, submissionRejectedData, "s@example.com"),
        notifyPaymentDone(org, paymentDoneData, "s@example.com"),
        notifyPaymentEntry(org, paymentEntryData, "s@example.com"),
        notifyRefundAuthority(org, { ...refundBase, authorityName: "A", natureOfExpenditure: "N", requestDate: "2026-11-24", reviewLink: "https://x.test/r" }, "a@example.com", "refund-1"),
        notifyRefundSubmitted(org, { ...refundBase, authorityName: "A", requestDate: "2026-11-24", myRefundsLink: "https://x.test/m" }, "s@example.com", "refund-1"),
        notifyRefundRecommended(org, { ...refundBase, recommendedBy: "A", requestDate: "2026-11-24" }, "s@example.com", "refund-1"),
        notifyRefundSentBack(org, { ...refundBase, sentBackBy: "A", remarks: "R", editLink: "https://x.test/e" }, "s@example.com", "refund-1"),
        notifyRefundRejected(org, { ...refundBase, rejectedBy: "A", remarks: "R" }, "s@example.com", "refund-1"),
      ]);
      expect(results).toEqual(Array(11).fill("preview"));
      expect(mocks.gmailSendMail).not.toHaveBeenCalled();
      expect(mocks.resendSend).not.toHaveBeenCalled();
    });

    it("the payment entry kind says partial or final", async () => {
      await notifyPaymentEntry(org, paymentEntryData, "submitter@example.com");
      expect(infoSpy).toHaveBeenCalledWith(expect.stringContaining("[Email preview: payment entry (partial)]"), expect.anything());
      await notifyPaymentEntry(org, { ...paymentEntryData, isFinal: true }, "submitter@example.com");
      expect(infoSpy).toHaveBeenCalledWith(expect.stringContaining("[Email preview: payment entry (final)]"), expect.anything());
    });

    it("records an EMAIL_PREVIEW row in the organisation's audit log: kind, recipient, subject, html, linked to the record", async () => {
      await notifySentBack(org, sentBackData, "submitter@example.com", { requestId: "req-1" });
      expect(mocks.writeAuditSafe).toHaveBeenCalledTimes(1);
      const [executor, entry] = mocks.writeAuditSafe.mock.calls[0];
      expect(executor).toEqual({ fake: true });
      expect(entry).toMatchObject({
        orgId: "org-1",
        requestId: "req-1",
        refundId: null,
        vendorRequestId: null,
        action: "EMAIL_PREVIEW",
        actor: "System",
        details: { kind: "sent back", to: "submitter@example.com", subject: "Action Required: Payment Advice ACME/2026-27/0002 Sent Back", hasLogo: false },
      });
      expect(entry.details.html).toContain("https://example.test/edit/token");
    });

    it("files a refund email against the refund, and a preview with no link against nothing", async () => {
      await notifyRefundRejected(org, { ...refundBase, rejectedBy: "A", remarks: "R" }, "s@example.com", "refund-9");
      await notifyVerified(org, verifiedData, "s@example.com");
      const [refundRow, plainRow] = previewRows();
      expect(refundRow).toMatchObject({ orgId: "org-1", refundId: "refund-9", requestId: null });
      expect(plainRow).toMatchObject({ orgId: "org-1", refundId: null, requestId: null, vendorRequestId: null });
    });

    it("each organisation's preview rows carry that organisation's id and its own branding", async () => {
      await notifyVerified(org, verifiedData, "s@example.com");
      await notifyVerified(otherOrg, verifiedData, "s@example.com");
      const [a, b] = previewRows();
      expect([a.orgId, b.orgId]).toEqual(["org-1", "org-2"]);
      expect(a.details.html).toContain("Acme Chamber Payment Desk");
      expect(b.details.html).toContain("Beta Guild Payment Desk");
      expect(a.details.html).not.toContain("Beta Guild");
    });

    it("never writes an EMAIL_SEND_FAILED row for a preview", async () => {
      await notifySentBack(org, sentBackData, "submitter@example.com", { requestId: "req-1" });
      expect(failedRows()).toHaveLength(0);
    });
  });

  describe("branding", () => {
    beforeEach(() => {
      vi.stubEnv("EMAIL_MODE", "live");
      vi.stubEnv("GMAIL_USER", "desk@gmail.test");
      vi.stubEnv("GMAIL_APP_PASSWORD", "branding-password");
      mocks.gmailSendMail.mockResolvedValue({ messageId: "<id@gmail.test>" });
    });

    it("an organisation with a logo: the image travels inline, referenced by CID, at the original's size", async () => {
      mocks.loadOrgLogo.mockResolvedValue(logo);
      await notifySubmissionConfirmation({ ...org, logoUrl: "https://logo.example.com/logo.png" }, submissionConfirmationData, "submitter@example.com");
      const sent = mocks.gmailSendMail.mock.calls[0][0];
      expect(sent.html).toContain('<img src="cid:org-logo" alt="Acme Chamber" width="160" height="38"');
      expect(sent.attachments).toEqual([expect.objectContaining({ filename: "logo.png", cid: "org-logo", contentType: "image/png", content: logoBytes })]);
      expect(mocks.loadOrgLogo).toHaveBeenCalledWith(expect.objectContaining({ id: "org-1" }));
    });

    it("an organisation without a logo: no image in the email and no attachment, never a broken image", async () => {
      await notifySubmissionConfirmation(org, submissionConfirmationData, "submitter@example.com");
      const sent = mocks.gmailSendMail.mock.calls[0][0];
      expect(sent.html).not.toContain("<img");
      expect(sent.html).not.toContain("cid:");
      expect(sent.attachments).toEqual([]);
      expect(sent.html).toContain("Acme Chamber of Commerce");
    });

    it("the sender's display name is the organisation's 'email from name', else its name; the address is the platform's", async () => {
      await notifySentBack(org, sentBackData, "submitter@example.com");
      await notifySentBack(otherOrg, sentBackData, "submitter@example.com");
      expect(mocks.gmailSendMail.mock.calls[0][0].from).toBe('"Acme Chamber" <desk@gmail.test>');
      expect(mocks.gmailSendMail.mock.calls[1][0].from).toBe('"Beta Finance Desk" <desk@gmail.test>');
    });

    it("an organisation name cannot break the From header", async () => {
      await notifySentBack({ ...org, name: 'Evil"\r\nBcc: x@evil.test <z>' }, sentBackData, "submitter@example.com");
      const from = mocks.gmailSendMail.mock.calls[0][0].from as string;
      expect(from).toBe('"Evil Bcc: x@evil.test z" <desk@gmail.test>');
      expect(from).not.toMatch(/[\r\n]/);
    });

    it("a failure while preparing an email (even the logo loader) never throws", async () => {
      mocks.loadOrgLogo.mockRejectedValue(new Error("boom"));
      await expect(notifySentBack(org, sentBackData, "submitter@example.com")).resolves.toBe("failed");
      expect(mocks.gmailSendMail).not.toHaveBeenCalled();
      expect(errorSpy).toHaveBeenCalled();
    });
  });

  // EMAIL_PROVIDER is unset in all of these: proves "gmail" really is the default provider.
  describe("live mode, Gmail SMTP (the default provider)", () => {
    beforeEach(() => {
      vi.stubEnv("EMAIL_MODE", "live");
      vi.stubEnv("GMAIL_USER", "desk@gmail.test");
      vi.stubEnv("GMAIL_APP_PASSWORD", "test-app-password");
      mocks.gmailSendMail.mockResolvedValue({ messageId: "<abc123@gmail.test>" });
    });

    it("creates the transport via nodemailer's built-in 'gmail' service, authenticated with GMAIL_USER / GMAIL_APP_PASSWORD", async () => {
      vi.stubEnv("GMAIL_APP_PASSWORD", "a-password-no-earlier-test-used");
      await notifySubmissionConfirmation(org, submissionConfirmationData, "submitter@example.com");
      expect(mocks.createTransport).toHaveBeenCalledWith({ service: "gmail", auth: { user: "desk@gmail.test", pass: "a-password-no-earlier-test-used" } });
    });

    it("never touches Resend while the default (gmail) provider is active", async () => {
      await notifySubmissionConfirmation(org, submissionConfirmationData, "submitter@example.com");
      expect(mocks.resendSend).not.toHaveBeenCalled();
    });

    it("sends from GMAIL_USER, to the real recipient, with the correct subject and HTML, and records no audit row", async () => {
      expect(await notifySubmissionConfirmation(org, submissionConfirmationData, "submitter@example.com", { requestId: "req-1" })).toBe("sent");
      expect(mocks.gmailSendMail).toHaveBeenCalledWith(
        expect.objectContaining({ from: '"Acme Chamber" <desk@gmail.test>', to: "submitter@example.com", subject: "Payment Advice ACME/2026-27/0001 Submitted", html: expect.stringContaining("Acme Supplies") }),
      );
      expect(mocks.writeAuditSafe).not.toHaveBeenCalled();
    });

    it("ignores EMAIL_FROM: Gmail SMTP always sends from GMAIL_USER", async () => {
      vi.stubEnv("EMAIL_FROM", "advices@example.test");
      await notifySentBack(org, sentBackData, "submitter@example.com");
      expect(mocks.gmailSendMail.mock.calls[0][0].from).toBe('"Acme Chamber" <desk@gmail.test>');
    });

    it("each notify function sends to the submitter with its own subject", async () => {
      await notifySentBack(org, sentBackData, "s@example.com");
      await notifyVerified(org, verifiedData, "s@example.com");
      await notifySubmissionRecommended(org, submissionRecommendedData, "s@example.com");
      await notifySubmissionRejected(org, submissionRejectedData, "s@example.com");
      await notifyPaymentDone(org, paymentDoneData, "s@example.com");
      await notifyPaymentEntry(org, paymentEntryData, "s@example.com");
      await notifyPaymentEntry(org, { ...paymentEntryData, isFinal: true, totalPaid: "1,000.00", remaining: "0.00" }, "s@example.com");
      await notifyAuthorityApproval(org, authorityApprovalData, "ganesh@example.com");
      expect(mocks.gmailSendMail.mock.calls.map((c) => [c[0].to, c[0].subject])).toEqual([
        ["s@example.com", "Action Required: Payment Advice ACME/2026-27/0002 Sent Back"],
        ["s@example.com", "Payment Advice ACME/2026-27/0003 Verified"],
        ["s@example.com", "Payment Advice ACME/2026-27/0004 Recommended - Forwarded to Finance"],
        ["s@example.com", "Payment Advice ACME/2026-27/0055 Rejected"],
        ["s@example.com", "Payment Advice ACME/2026-27/0009 - Payment Done"],
        ["s@example.com", "Payment Advice ACME/2026-27/0050 - Partial Payment Recorded"],
        ["s@example.com", "Payment Advice ACME/2026-27/0050 - Payment Complete"],
        ["ganesh@example.com", "Recommendation Required: Payment Advice ACME/2026-27/0004"],
      ]);
      expect(mocks.gmailSendMail.mock.calls[2][0].html).toContain("recommended by <strong>Ganesh Mate</strong>");
      expect(mocks.gmailSendMail.mock.calls[3][0].html).toMatch(/Accidental duplicate[\s\S]*will never be reused/);
    });

    it("sends to the real recipient with no subject prefix when EMAIL_TEST_OVERRIDE_RECIPIENT is unset", async () => {
      await notifySubmissionConfirmation(org, submissionConfirmationData, "submitter@example.com");
      const call = mocks.gmailSendMail.mock.calls[0][0];
      expect(call.to).toBe("submitter@example.com");
      expect(call.subject).not.toMatch(/^\[TEST/);
    });

    it("redirects every email to EMAIL_TEST_OVERRIDE_RECIPIENT and prefixes the subject when set", async () => {
      vi.stubEnv("EMAIL_TEST_OVERRIDE_RECIPIENT", "tester@example.com");
      await notifySubmissionConfirmation(org, submissionConfirmationData, "submitter@example.com");
      await notifyAuthorityApproval(org, authorityApprovalData, "ganesh@example.com");
      expect(mocks.gmailSendMail).toHaveBeenNthCalledWith(1, expect.objectContaining({ to: "tester@example.com", subject: "[TEST - would go to: submitter@example.com] Payment Advice ACME/2026-27/0001 Submitted" }));
      expect(mocks.gmailSendMail).toHaveBeenNthCalledWith(2, expect.objectContaining({ to: "tester@example.com", subject: expect.stringContaining("[TEST - would go to: ganesh@example.com] ") }));
    });

    it("notifyAuthorityApproval falls back to preview (no send, no failure row) when the authority has no email, with a clear warning", async () => {
      expect(await notifyAuthorityApproval(org, authorityApprovalData, null, { requestId: "req-1" })).toBe("preview");
      expect(mocks.gmailSendMail).not.toHaveBeenCalled();
      expect(warnSpy).toHaveBeenCalledWith(expect.stringContaining("No email on file for authority Ganesh Mate"));
      expect(infoSpy).toHaveBeenCalledWith(expect.stringContaining("[Email preview: authority recommendation]"), expect.anything());
      expect(failedRows()).toHaveLength(0);
      // The preview is still recorded, so a tester can open the link of an authority that has no email.
      expect(previewRows()).toEqual([expect.objectContaining({ orgId: "org-1", requestId: "req-1", details: expect.objectContaining({ to: null, html: expect.stringContaining("https://example.test/pd/authority/token") }) })]);
    });

    it("does not fall back to preview for notifyAuthorityApproval when an email IS on file", async () => {
      await notifyAuthorityApproval(org, authorityApprovalData, "ganesh@example.com");
      expect(warnSpy).not.toHaveBeenCalled();
      expect(mocks.gmailSendMail).toHaveBeenCalledTimes(1);
    });

    it("the refund authority email has the same 'no email on file' fallback", async () => {
      expect(await notifyRefundAuthority(org, { ...refundBase, authorityName: "Aniruddha", natureOfExpenditure: "N", requestDate: "2026-11-24", reviewLink: "https://x.test/r" }, null, "refund-1")).toBe("preview");
      expect(mocks.gmailSendMail).not.toHaveBeenCalled();
      expect(warnSpy).toHaveBeenCalledWith(expect.stringContaining("No email on file for Aniruddha"));
    });

    it("catches an SMTP send failure without throwing, and logs it (never the password)", async () => {
      mocks.gmailSendMail.mockRejectedValue(new Error("Invalid login: 535-5.7.8 Username and Password not accepted"));
      await expect(notifySubmissionConfirmation(org, submissionConfirmationData, "submitter@example.com")).resolves.toBe("failed");
      expect(errorSpy).toHaveBeenCalled();
      const logged = JSON.stringify([...errorSpy.mock.calls, ...infoSpy.mock.calls, ...warnSpy.mock.calls]);
      expect(logged).not.toContain("test-app-password");
    });

    it("a send failure still lets the caller carry on", async () => {
      mocks.gmailSendMail.mockRejectedValue(new Error("boom"));
      await expect(notifySentBack(org, sentBackData, "submitter@example.com")).resolves.toBe("failed");
    });

    it("writes a distinct EMAIL_SEND_FAILED audit row for the right organisation and record when a provider send fails", async () => {
      mocks.gmailSendMail.mockRejectedValue(new Error("Invalid login: 535-5.7.8 Username and Password not accepted"));
      await notifySubmissionConfirmation(org, submissionConfirmationData, "submitter@example.com", { requestId: "req-1" });
      expect(failedRows()).toEqual([
        expect.objectContaining({
          orgId: "org-1",
          requestId: "req-1",
          action: "EMAIL_SEND_FAILED",
          actor: "System",
          details: expect.objectContaining({ kind: "submission confirmation", provider: "gmail", error: expect.stringContaining("Username and Password not accepted") }),
        }),
      ]);
      expect(JSON.stringify(failedRows())).not.toContain("test-app-password");
    });

    it("a refund email that fails is filed against the refund", async () => {
      mocks.gmailSendMail.mockRejectedValue(new Error("boom"));
      await notifyRefundSubmitted(otherOrg, { ...refundBase, authorityName: "A", requestDate: "2026-11-24", myRefundsLink: "https://x.test/m" }, "s@example.com", "refund-7");
      expect(failedRows()).toEqual([expect.objectContaining({ orgId: "org-2", refundId: "refund-7", requestId: null, details: expect.objectContaining({ kind: "refund submitted" }) })]);
    });

    it("writes no audit row when no record link is given, even on a send failure", async () => {
      mocks.gmailSendMail.mockRejectedValue(new Error("boom"));
      await notifySubmissionConfirmation(org, submissionConfirmationData, "submitter@example.com");
      expect(mocks.writeAuditSafe).not.toHaveBeenCalled();
    });

    it("missing credentials are a failure like any other: no throw, and a row naming the missing variable", async () => {
      vi.stubEnv("GMAIL_USER", "");
      await expect(notifySentBack(org, sentBackData, "submitter@example.com", { requestId: "req-2" })).resolves.toBe("failed");
      expect(failedRows()[0].details.error).toContain("GMAIL_USER");
      expect(mocks.gmailSendMail).not.toHaveBeenCalled();
    });
  });

  // Proves the Resend code path is intact and selectable even though gmail is the default.
  describe("live mode, EMAIL_PROVIDER=resend", () => {
    beforeEach(() => {
      vi.stubEnv("EMAIL_MODE", "live");
      vi.stubEnv("EMAIL_PROVIDER", "resend");
      vi.stubEnv("RESEND_API_KEY", "test-key");
      mocks.resendSend.mockResolvedValue({ data: { id: "email_123" }, error: null });
    });

    it("never touches the Gmail transport", async () => {
      await notifySubmissionConfirmation(org, submissionConfirmationData, "submitter@example.com");
      expect(mocks.gmailSendMail).not.toHaveBeenCalled();
      expect(mocks.createTransport).not.toHaveBeenCalled();
    });

    it("calls Resend with the real recipient, subject, HTML and the default platform sender, named after the organisation", async () => {
      expect(await notifySubmissionConfirmation(org, submissionConfirmationData, "submitter@example.com")).toBe("sent");
      expect(mocks.resendSend).toHaveBeenCalledWith(
        expect.objectContaining({ from: '"Acme Chamber" <onboarding@resend.dev>', to: "submitter@example.com", subject: "Payment Advice ACME/2026-27/0001 Submitted", html: expect.stringContaining("Acme Supplies") }),
      );
    });

    it("uses EMAIL_FROM's address when set (its own display name is replaced by the organisation's)", async () => {
      vi.stubEnv("EMAIL_FROM", "advices@example.test");
      await notifySentBack(org, sentBackData, "submitter@example.com");
      vi.stubEnv("EMAIL_FROM", "Platform Name <desk@example.test>");
      await notifySentBack(otherOrg, sentBackData, "submitter@example.com");
      expect(mocks.resendSend.mock.calls[0][0].from).toBe('"Acme Chamber" <advices@example.test>');
      expect(mocks.resendSend.mock.calls[1][0].from).toBe('"Beta Finance Desk" <desk@example.test>');
    });

    it("attaches the logo inline via contentId, only when the organisation has one", async () => {
      mocks.loadOrgLogo.mockResolvedValue({ data: logoBytes, format: "jpg" as const });
      await notifySubmissionConfirmation(org, submissionConfirmationData, "submitter@example.com");
      expect(mocks.resendSend.mock.calls[0][0].attachments).toEqual([expect.objectContaining({ filename: "logo.jpg", contentId: "org-logo", contentType: "image/jpeg" })]);
      mocks.loadOrgLogo.mockResolvedValue(null);
      await notifySubmissionConfirmation(org, submissionConfirmationData, "submitter@example.com");
      expect(mocks.resendSend.mock.calls[1][0].attachments).toEqual([]);
    });

    it("redirects to EMAIL_TEST_OVERRIDE_RECIPIENT and prefixes the subject, same as gmail", async () => {
      vi.stubEnv("EMAIL_TEST_OVERRIDE_RECIPIENT", "tester@example.com");
      await notifySubmissionConfirmation(org, submissionConfirmationData, "submitter@example.com");
      expect(mocks.resendSend).toHaveBeenCalledWith(expect.objectContaining({ to: "tester@example.com", subject: "[TEST - would go to: submitter@example.com] Payment Advice ACME/2026-27/0001 Submitted" }));
    });

    it("catches a Resend API-level error (result.error, not a throw) and a network-level throw", async () => {
      mocks.resendSend.mockResolvedValue({ data: null, error: { message: "Invalid `to` field", statusCode: 422, name: "validation_error" } });
      await expect(notifySubmissionConfirmation(org, submissionConfirmationData, "not-an-email", { requestId: "req-1" })).resolves.toBe("failed");
      expect(failedRows()[0].details).toMatchObject({ provider: "resend", error: expect.stringContaining("Invalid `to` field") });
      mocks.resendSend.mockRejectedValue(new Error("network unreachable"));
      await expect(notifySubmissionConfirmation(org, submissionConfirmationData, "submitter@example.com")).resolves.toBe("failed");
      expect(errorSpy).toHaveBeenCalled();
    });

    it("never logs the API key", async () => {
      mocks.resendSend.mockRejectedValue(new Error("boom"));
      await notifySentBack(org, sentBackData, "submitter@example.com", { requestId: "req-1" });
      expect(JSON.stringify([...errorSpy.mock.calls, ...infoSpy.mock.calls, ...mocks.writeAuditSafe.mock.calls.map((c) => c[1])])).not.toContain("test-key");
    });
  });

  describe("sendVendorMsmeRequestEmail", () => {
    const vendorMsmeData = { vendorName: "Example Vendor Pvt Ltd", submitterName: "Jane Submitter", deadline: "08/10/2026" };
    const attachments = [
      { filename: "mca-notification.pdf", content: Buffer.from("pdf-bytes") },
      { filename: "declaration-template.docx", content: Buffer.from("docx-bytes") },
    ];
    const cc = ["submitter@example.com", "accounts@acme.test"];

    it("previews (no network call) when not in live mode, records an EMAIL_PREVIEW row, and treats it as success", async () => {
      const result = await sendVendorMsmeRequestEmail(org, vendorMsmeData, "vendor@example.com", cc, attachments, { vendorRequestId: "vr-1" });
      expect(mocks.gmailSendMail).not.toHaveBeenCalled();
      expect(mocks.resendSend).not.toHaveBeenCalled();
      expect(result.messageId).toBeUndefined();
      expect(infoSpy).toHaveBeenCalledWith(expect.stringContaining("[Email preview: vendor MSME request]"), expect.anything());
      expect(previewRows()).toEqual([
        expect.objectContaining({
          orgId: "org-1",
          vendorRequestId: "vr-1",
          details: expect.objectContaining({ kind: "vendor MSME request", to: "vendor@example.com", cc, subject: "MSME Status Declaration Required: Example Vendor Pvt Ltd" }),
        }),
      ]);
    });

    it("the closing signature names the sending organisation, and nobody is hard-coded as a copy", async () => {
      await sendVendorMsmeRequestEmail(org, vendorMsmeData, "vendor@example.com", [], []);
      const html = previewRows()[0].details.html as string;
      expect(html).toContain("Regards,<br>Jane Submitter<br>Acme Chamber of Commerce</p>");
      expect(previewRows()[0].details.cc).toEqual([]);
    });

    describe("live mode", () => {
      beforeEach(() => {
        vi.stubEnv("EMAIL_MODE", "live");
        vi.stubEnv("GMAIL_USER", "desk@gmail.test");
        vi.stubEnv("GMAIL_APP_PASSWORD", "test-app-password");
        mocks.gmailSendMail.mockResolvedValue({ messageId: "<msme-abc123@gmail.test>" });
      });

      it("sends to the vendor, CC'd to the caller's list, with both attachments (and the inline logo when the organisation has one)", async () => {
        mocks.loadOrgLogo.mockResolvedValue(logo);
        const result = await sendVendorMsmeRequestEmail(org, vendorMsmeData, "vendor@example.com", cc, attachments);
        expect(mocks.gmailSendMail).toHaveBeenCalledWith({
          from: '"Acme Chamber" <desk@gmail.test>',
          to: "vendor@example.com",
          cc,
          subject: "MSME Status Declaration Required: Example Vendor Pvt Ltd",
          html: expect.stringContaining("Example Vendor Pvt Ltd"),
          attachments: [expect.objectContaining({ filename: "logo.png", cid: "org-logo" }), ...attachments],
        });
        expect(result.messageId).toBe("<msme-abc123@gmail.test>");
        expect(mocks.writeAuditSafe).not.toHaveBeenCalled();
      });

      it("without a logo only the two attachments go", async () => {
        await sendVendorMsmeRequestEmail(org, vendorMsmeData, "vendor@example.com", cc, attachments);
        expect(mocks.gmailSendMail.mock.calls[0][0].attachments).toEqual(attachments);
      });

      it("drops the CC (does not redirect it) when EMAIL_TEST_OVERRIDE_RECIPIENT is set", async () => {
        vi.stubEnv("EMAIL_TEST_OVERRIDE_RECIPIENT", "tester@example.com");
        await sendVendorMsmeRequestEmail(org, vendorMsmeData, "vendor@example.com", cc, attachments);
        expect(mocks.gmailSendMail).toHaveBeenCalledWith(expect.objectContaining({ to: "tester@example.com", cc: undefined, subject: expect.stringContaining("[TEST - would go to: vendor@example.com] ") }));
      });

      it("rethrows a provider failure: unlike every notify function, this is the primary action", async () => {
        mocks.gmailSendMail.mockRejectedValue(new Error("SMTP connection refused"));
        await expect(sendVendorMsmeRequestEmail(org, vendorMsmeData, "vendor@example.com", [], attachments)).rejects.toThrow("SMTP connection refused");
      });
    });
  });
});
