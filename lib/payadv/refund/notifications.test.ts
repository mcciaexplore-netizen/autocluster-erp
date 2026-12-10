import { beforeEach, describe, expect, it, vi } from "vitest";

const notify = vi.hoisted(() => ({
  notifyRefundAuthority: vi.fn(async (..._args: unknown[]) => "preview"),
  notifyRefundSubmitted: vi.fn(async (..._args: unknown[]) => "preview"),
  notifyRefundRecommended: vi.fn(async (..._args: unknown[]) => "preview"),
  notifyRefundSentBack: vi.fn(async (..._args: unknown[]) => "preview"),
  notifyRefundRejected: vi.fn(async (..._args: unknown[]) => "preview"),
}));
vi.mock("../email/notify", () => notify);
vi.mock("next/headers", () => ({ headers: async () => new Headers({ host: "desk.example.org" }) }));

import { sendRefundDecisionEmail, sendRefundSubmissionEmails } from "./notifications";

const org = { id: "org-1", name: "MCCIA", address: "Pune", letterheadTitle: null, logoUrl: null, settings: {} };
const refund = {
  id: "11111111-1111-4111-8111-111111111111",
  serialNo: "REF/MCCIA/2026-27/0007",
  requestDate: "2026-11-24",
  submittedByName: "Asha Rao",
  submittedByEmail: "asha@example.org",
  payeeName: "Acme Traders",
  natureOfExpenditure: "Refund of excess deposit",
  totalAmount: "4720.00",
};

beforeEach(() => {
  vi.clearAllMocks();
  delete process.env.APP_URL;
  delete process.env.NEXT_PUBLIC_APP_URL;
});

describe("sendRefundSubmissionEmails", () => {
  it("asks the authority to review (link to the review page) and confirms to the submitter", async () => {
    await sendRefundSubmissionEmails(org, refund, { name: "Aniruddha Brahma", email: "ab@example.org" });

    expect(notify.notifyRefundAuthority).toHaveBeenCalledTimes(1);
    expect(notify.notifyRefundAuthority).toHaveBeenCalledWith(
      org,
      {
        displayNo: "REF/MCCIA/2026-27/0007",
        authorityName: "Aniruddha Brahma",
        submittedByName: "Asha Rao",
        payeeName: "Acme Traders",
        amount: "4,720.00",
        natureOfExpenditure: "Refund of excess deposit",
        requestDate: "2026-11-24",
        reviewLink: `https://desk.example.org/payment-desk/approvals/refund/${refund.id}`,
      },
      "ab@example.org",
      refund.id,
    );
    expect(notify.notifyRefundSubmitted).toHaveBeenCalledWith(
      org,
      {
        displayNo: "REF/MCCIA/2026-27/0007",
        authorityName: "Aniruddha Brahma",
        submittedByName: "Asha Rao",
        payeeName: "Acme Traders",
        amount: "4,720.00",
        requestDate: "2026-11-24",
        myRefundsLink: "https://desk.example.org/payment-desk/refunds",
      },
      "asha@example.org",
      refund.id,
    );
  });

  it("an authority with no email on file still gets the call (the notifier previews it) with a null address", async () => {
    await sendRefundSubmissionEmails(org, refund, { name: "No Mail", email: null });
    expect(notify.notifyRefundAuthority.mock.calls[0]?.[2]).toBeNull();
    expect(notify.notifyRefundSubmitted).toHaveBeenCalledTimes(1);
  });

  it("uses the configured site address when there is one", async () => {
    process.env.APP_URL = "https://pay.example.org/";
    await sendRefundSubmissionEmails(org, refund, { name: "A", email: "a@x.org" });
    expect((notify.notifyRefundAuthority.mock.calls[0]?.[1] as { reviewLink: string }).reviewLink).toBe(`https://pay.example.org/payment-desk/approvals/refund/${refund.id}`);
  });

  it("never throws, even when sending blows up", async () => {
    notify.notifyRefundAuthority.mockRejectedValueOnce(new Error("smtp down"));
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    await expect(sendRefundSubmissionEmails(org, refund, { name: "A", email: "a@x.org" })).resolves.toBeUndefined();
    expect(log).toHaveBeenCalled();
    log.mockRestore();
  });
});

describe("sendRefundDecisionEmail", () => {
  it("recommended: tells the submitter who recommended it", async () => {
    await sendRefundDecisionEmail(org, refund, "RECOMMENDED", "Aniruddha Brahma", null);
    expect(notify.notifyRefundRecommended).toHaveBeenCalledWith(
      org,
      { displayNo: "REF/MCCIA/2026-27/0007", submittedByName: "Asha Rao", payeeName: "Acme Traders", amount: "4,720.00", recommendedBy: "Aniruddha Brahma", requestDate: "2026-11-24" },
      "asha@example.org",
      refund.id,
    );
    expect(notify.notifyRefundSentBack).not.toHaveBeenCalled();
    expect(notify.notifyRefundRejected).not.toHaveBeenCalled();
  });

  it("sent back: carries the remarks and the link to the submitter's edit page of the SAME refund", async () => {
    await sendRefundDecisionEmail(org, refund, "SENT_BACK", "Aniruddha Brahma", "Attach the cancelled cheque");
    expect(notify.notifyRefundSentBack).toHaveBeenCalledWith(
      org,
      {
        displayNo: "REF/MCCIA/2026-27/0007",
        submittedByName: "Asha Rao",
        payeeName: "Acme Traders",
        amount: "4,720.00",
        sentBackBy: "Aniruddha Brahma",
        remarks: "Attach the cancelled cheque",
        editLink: `https://desk.example.org/payment-desk/refunds/${refund.id}/edit`,
      },
      "asha@example.org",
      refund.id,
    );
  });

  it("rejected: carries the reason", async () => {
    await sendRefundDecisionEmail(org, refund, "REJECTED", "Aniruddha Brahma", "Not payable");
    expect(notify.notifyRefundRejected).toHaveBeenCalledWith(
      org,
      { displayNo: "REF/MCCIA/2026-27/0007", submittedByName: "Asha Rao", payeeName: "Acme Traders", amount: "4,720.00", rejectedBy: "Aniruddha Brahma", remarks: "Not payable" },
      "asha@example.org",
      refund.id,
    );
  });

  it("never throws", async () => {
    notify.notifyRefundRejected.mockRejectedValueOnce(new Error("boom"));
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    await expect(sendRefundDecisionEmail(org, refund, "REJECTED", "A", "r")).resolves.toBeUndefined();
    log.mockRestore();
  });
});
