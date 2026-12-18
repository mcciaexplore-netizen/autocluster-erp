import { describe, expect, it } from "vitest";
import {
  MODE_LABEL,
  REIMBURSEMENT_STAGE_TABS,
  REIMBURSEMENTS_NAME,
  defaultPaymentModeForPerms,
  formatAmount,
  parseReimbursementFilters,
  parseReimbursementTab,
  reimbursementTabs,
  reimbursementsHeading,
  reimbursementsQuery,
  sentBackRowFlag,
} from "./reimbursements";

describe("the stage tabs (the original's list, without Advance Payment)", () => {
  it("are the nine stages in the original's order with its wording, then All", () => {
    expect(reimbursementTabs(0).map((t) => t.label)).toEqual([
      "Waiting on Authority",
      "Awaiting Finance Review",
      "Received & In Process",
      "Verified - Ready for Payment",
      "Partial Payment Done",
      "Fully Payment Settled",
      "Payment Done (Cash)",
      "Sent Back",
      "Rejected",
      "All",
    ]);
    expect(reimbursementTabs(0).some((t) => /advance/i.test(t.label))).toBe(false);
  });

  it("adds a 'Waiting on level N' tab for each extra approval level, before All", () => {
    const tabs = reimbursementTabs(2);
    expect(tabs.map((t) => t.tab).slice(-3)).toEqual(["approval_1", "approval_2", "all"]);
    expect(tabs.find((t) => t.tab === "approval_2")?.label).toBe("Waiting on level 2");
  });

  it("reads the tab from the address; anything unknown, or a level the organisation does not have, is All", () => {
    expect(parseReimbursementTab("sent_back", 0)).toBe("sent_back");
    expect(parseReimbursementTab(["rejected", "x"], 0)).toBe("rejected");
    expect(parseReimbursementTab("advance_payment", 0)).toBe("all");
    expect(parseReimbursementTab("nonsense", 0)).toBe("all");
    expect(parseReimbursementTab(undefined, 0)).toBe("all");
    expect(parseReimbursementTab("approval_1", 0)).toBe("all");
    expect(parseReimbursementTab("approval_1", 1)).toBe("approval_1");
    expect(REIMBURSEMENT_STAGE_TABS).toHaveLength(9);
  });
});

describe("the default Mode follows the role's payment permission", () => {
  it("starts a NEFT-only Finance person on Online, a Cash-only one on Cash, everyone else on All", () => {
    expect(defaultPaymentModeForPerms(new Set(["finance.view", "finance.pay_neft"]))).toBe("NEFT");
    expect(defaultPaymentModeForPerms(["finance.view", "finance.pay_cash"])).toBe("CASH");
    expect(defaultPaymentModeForPerms(new Set(["finance.pay_neft", "finance.pay_cash"]))).toBeUndefined();
    expect(defaultPaymentModeForPerms(new Set(["finance.view"]))).toBeUndefined();
  });
});

describe("the filters", () => {
  it("applies the default Mode only when the address says nothing about it; an empty value means All", () => {
    expect(parseReimbursementFilters({}, "CASH").paymentMode).toBe("CASH");
    expect(parseReimbursementFilters({ paymentMode: "" }, "CASH").paymentMode).toBeUndefined();
    expect(parseReimbursementFilters({ paymentMode: "NEFT" }, "CASH").paymentMode).toBe("NEFT");
    expect(parseReimbursementFilters({ paymentMode: "BITCOIN" }, "CASH").paymentMode).toBeUndefined();
  });

  it("keeps good values and ignores bad ones (a status that is not one, a malformed date)", () => {
    const f = parseReimbursementFilters({ status: "SENT_BACK", dateFrom: "2026-04-01", dateTo: "01/04/2026", department: " Admin ", q: "  ", payee: ["x", "y"] });
    expect(f).toMatchObject({ status: "SENT_BACK", dateFrom: "2026-04-01", dateTo: undefined, department: "Admin", q: undefined, payee: "x" });
    expect(parseReimbursementFilters({ status: "DONE" }).status).toBeUndefined();
  });
});

describe("links and wording", () => {
  it("builds the original's query string: keeps what is there, drops empty values", () => {
    expect(reimbursementsQuery({ tab: "all", q: "abc", page: "3" }, { tab: "sent_back", page: undefined })).toBe("?tab=sent_back&q=abc");
    expect(reimbursementsQuery({ paymentMode: "" }, { page: "2" })).toBe("?paymentMode=&page=2");
    expect(reimbursementsQuery({ q: ["a", "b"] }, {})).toBe("?q=a");
  });

  it("labels the modes Cash and Online and formats amounts the Indian way", () => {
    expect(MODE_LABEL).toEqual({ CASH: "Cash", NEFT: "Online" });
    expect(formatAmount("1234567.5")).toBe("12,34,567.50");
  });

  it("heads the page 'Staff Reimbursements' unless the organisation renamed the request type", () => {
    expect(reimbursementsHeading("Staff Reimbursement")).toBe(REIMBURSEMENTS_NAME);
    expect(reimbursementsHeading(undefined)).toBe("Staff Reimbursements");
    expect(reimbursementsHeading(" Expense Claims ")).toBe("Expense Claims");
  });
});

describe("the Sent Back tab's row highlight", () => {
  const now = new Date("2026-12-20T00:00:00Z");
  const day = 24 * 60 * 60 * 1000;
  it("is red when the edit link has expired, amber when sent back too long, none otherwise", () => {
    expect(sentBackRowFlag(null, null, now, 7)).toBeNull();
    expect(sentBackRowFlag(new Date(now.getTime() - 2 * day), new Date(now.getTime() + 12 * day), now, 7)).toBeNull();
    expect(sentBackRowFlag(new Date(now.getTime() - 9 * day), new Date(now.getTime() + 5 * day), now, 7)).toBe("stale");
    expect(sentBackRowFlag(new Date(now.getTime() - 9 * day), new Date(now.getTime() - 1 * day), now, 7)).toBe("expired");
    expect(sentBackRowFlag(new Date(now.getTime() - 1 * day), null, now, 7)).toBe("expired");
  });
});
