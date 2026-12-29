import { describe, expect, it } from "vitest";
import { answerSummary, cleanEnquiryInput, cleanReplyInput, draftQuestion, MAX_VENDORS } from "./enquiries";

const today = "2026-12-28";
const ids = (n: number) => Array.from({ length: n }, (_, i) => `v${i}`);

describe("a vendor enquiry", () => {
  it("starts from the items of the enquiry", () => {
    expect(draftQuestion([{ description: "Salt spray test of coated panels", quantity: "12" }, { description: "Hardness test", quantity: null }])).toBe(
      "Can you do the following work? Please tell us if it is feasible, the price and the time you need.\n\n1. Salt spray test of coated panels (quantity: 12)\n2. Hardness test",
    );
    expect(draftQuestion([])).toBe("Can you do this work? Please tell us if it is feasible, the price and the time you need.");
  });

  it("needs words, at least one vendor, not too many vendors, and a date that is not in the past", () => {
    const ok = { question: "Can you do 12 panels?", replyBy: null, vendorIds: ["a"] };
    expect(cleanEnquiryInput(ok, today)).toEqual({ question: "Can you do 12 panels?", replyBy: null, vendorIds: ["a"], fileIds: [] });
    expect(() => cleanEnquiryInput({ ...ok, question: " hi " }, today)).toThrow(/few words/);
    expect(() => cleanEnquiryInput({ ...ok, question: "x".repeat(4001) }, today)).toThrow(/4000/);
    expect(() => cleanEnquiryInput({ ...ok, vendorIds: [] }, today)).toThrow(/at least one vendor/);
    expect(() => cleanEnquiryInput({ ...ok, vendorIds: ids(MAX_VENDORS + 1) }, today)).toThrow(/12 vendors or fewer/);
    expect(cleanEnquiryInput({ ...ok, vendorIds: ["a", "a", "b"] }, today).vendorIds).toEqual(["a", "b"]);
    expect(() => cleanEnquiryInput({ ...ok, replyBy: "2026-12-27" }, today)).toThrow(/past/);
    expect(() => cleanEnquiryInput({ ...ok, replyBy: "28/12/2026" }, today)).toThrow(/answer by/);
    expect(cleanEnquiryInput({ ...ok, replyBy: "2026-12-28" }, today).replyBy).toBe("2026-12-28");
  });

  it("a reply says whether the vendor can do it; the price, days and date are optional and checked", () => {
    const yes = { feasible: "YES", price: "", leadDays: "", validTill: "", remark: "", fileId: null };
    expect(cleanReplyInput(yes, today)).toEqual({ feasible: "YES", pricePaise: null, leadDays: null, validTill: null, remark: "", fileId: null });
    expect(cleanReplyInput({ ...yes, price: "25,000.50", leadDays: "14", validTill: "2027-01-31", remark: " holds for a month ", fileId: "f1" }, today)).toEqual({
      feasible: "YES",
      pricePaise: 2500050,
      leadDays: 14,
      validTill: "2027-01-31",
      remark: "holds for a month",
      fileId: "f1",
    });
    expect(() => cleanReplyInput({ ...yes, feasible: "" }, today)).toThrow(/can do the work/);
    expect(() => cleanReplyInput({ ...yes, feasible: "MAYBE" }, today)).toThrow(/can do the work/);
    expect(() => cleanReplyInput({ ...yes, price: "abc" }, today)).toThrow(/in rupees/);
    expect(() => cleanReplyInput({ ...yes, price: "0" }, today)).toThrow(/more than 0/);
    expect(() => cleanReplyInput({ ...yes, price: "1000000000" }, today)).toThrow(/in rupees/);
    expect(() => cleanReplyInput({ ...yes, leadDays: "1.5" }, today)).toThrow(/whole number/);
    expect(() => cleanReplyInput({ ...yes, leadDays: "4000" }, today)).toThrow(/whole number/);
    expect(() => cleanReplyInput({ ...yes, validTill: "2026-12-01" }, today)).toThrow(/past/);
    expect(() => cleanReplyInput({ ...yes, remark: "x".repeat(1001) }, today)).toThrow(/1000/);
  });

  it("a vendor that cannot do it has no price or days", () => {
    const no = { feasible: "NO", price: "", leadDays: "", validTill: "", remark: "needs a larger chamber", fileId: null };
    expect(cleanReplyInput(no, today).feasible).toBe("NO");
    expect(() => cleanReplyInput({ ...no, price: "100" }, today)).toThrow(/cannot do the work has no price/);
    expect(() => cleanReplyInput({ ...no, leadDays: "5" }, today)).toThrow(/cannot do the work has no price/);
  });

  it("counts how many were asked, answered and can do it", () => {
    expect(answerSummary([])).toEqual({ asked: 0, answered: 0, canDo: 0 });
    expect(
      answerSummary([
        { status: "REPLIED", feasible: "YES" },
        { status: "REPLIED", feasible: "NO" },
        { status: "REPLIED", feasible: "PARTLY" },
        { status: "SENT", feasible: null },
        { status: "TO_SEND", feasible: null },
      ]),
    ).toEqual({ asked: 5, answered: 3, canDo: 2 });
  });
});
