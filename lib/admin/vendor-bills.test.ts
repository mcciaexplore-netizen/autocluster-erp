import { describe, expect, it } from "vitest";
import { adviceStateText, billTotals, describeBillChange, vendorListsService, type BillFacts, type BillLine } from "./vendor-bills";

const L = (serviceId: string, serviceName: string, vendorId: string, vendorName: string, amountPaise: number): BillLine => ({ serviceId, serviceName, vendorId, vendorName, amountPaise });

describe("the totals of a period", () => {
  it("adds up per service and per vendor within it, services by name", () => {
    const t = billTotals([L("s2", "Security", "v1", "Demo Guards", 300_000), L("s1", "Housekeeping", "v2", "Demo Cleaners", 100_000), L("s1", "Housekeeping", "v3", "Demo Brooms", 50_000), L("s1", "Housekeeping", "v2", "Demo Cleaners", 25_000)]);
    expect(t.grandPaise).toBe(475_000);
    expect(t.byService.map((s) => [s.name, s.totalPaise])).toEqual([["Housekeeping", 175_000], ["Security", 300_000]]);
    expect(t.byService[0].vendors).toEqual([
      { vendorId: "v3", name: "Demo Brooms", totalPaise: 50_000 },
      { vendorId: "v2", name: "Demo Cleaners", totalPaise: 125_000 },
    ]);
  });
  it("no bills: nothing", () => {
    expect(billTotals([])).toEqual({ grandPaise: 0, byService: [] });
  });
});

describe("what a revision says", () => {
  const before: BillFacts = { vendorName: "Demo Cleaners", serviceName: "Housekeeping", month: "2026-11-01", billNo: "HK-11", billDate: "2026-12-01", amountPaise: 100_000, narration: "", fileId: null, adviceNo: "" };
  it("names only what changed, with old and new", () => {
    expect(describeBillChange(before, { ...before, amountPaise: 110_000, billNo: "HK-11A" })).toEqual(["bill number HK-11 to HK-11A", "amount ₹1,000.00 to ₹1,100.00"]);
    expect(describeBillChange(before, { ...before, month: "2026-10-01", vendorName: "Demo Brooms", serviceName: "Security" })).toEqual(["vendor Demo Cleaners to Demo Brooms", "service Housekeeping to Security", "month covered 2026-11 to 2026-10"]);
    expect(describeBillChange(before, { ...before, narration: "late", fileId: "f1", adviceNo: "PA/0001" })).toEqual(['narration added: "late"', "bill file attached", "linked to Payment Desk request PA/0001"]);
    expect(describeBillChange({ ...before, adviceNo: "PA/0001" }, { ...before, adviceNo: "PA/0002" })).toEqual(["Payment Desk request PA/0001 to PA/0002"]);
    expect(describeBillChange({ ...before, adviceNo: "PA/0001" }, before)).toEqual(["link to Payment Desk request PA/0001 removed"]);
  });
  it("nothing changed: nothing said", () => {
    expect(describeBillChange(before, { ...before })).toEqual([]);
  });
});

describe("the state of a Payment Desk request", () => {
  it("is put in plain words, and payment done wins", () => {
    expect(adviceStateText({ status: "SUBMITTED", paymentDoneAt: null })).toBe("Waiting for approval");
    expect(adviceStateText({ status: "APPROVED", paymentDoneAt: null })).toBe("Approved, payment not done yet");
    expect(adviceStateText({ status: "APPROVED", paymentDoneAt: "2026-12-12T09:00:00.000Z" })).toBe("Paid on 12 Dec 2026");
    expect(adviceStateText({ status: "SENT_BACK", paymentDoneAt: null })).toBe("Sent back to the person who made it");
    expect(adviceStateText({ status: "REJECTED", paymentDoneAt: null })).toBe("Rejected");
    expect(adviceStateText({ status: "ODD", paymentDoneAt: null })).toBe("ODD");
  });
});

describe("the old and the new narration and file are kept (Issue #190)", () => {
  const before: BillFacts = { vendorName: "Demo Cleaners", serviceName: "Housekeeping", month: "2026-11-01", billNo: "HK-11", billDate: "2026-12-01", amountPaise: 100_000, narration: "First", fileId: "f1", adviceNo: "" };
  it("says what the narration was and what it is now", () => {
    expect(describeBillChange(before, { ...before, narration: "Second" })).toEqual(['narration changed from "First" to "Second"']);
    expect(describeBillChange(before, { ...before, narration: "" })).toEqual(['narration removed (it was "First")']);
    expect(describeBillChange(before, { ...before, fileId: "f2" })).toEqual(["bill file replaced (the old file stays in History)"]);
    expect(describeBillChange(before, { ...before, fileId: null })).toEqual(["bill file removed (the old file stays in History)"]);
  });
});

describe("Paid on is the day in India, written like the other dates (Issue #190)", () => {
  it("a payment marked at 2 am on 10 December shows 10 Dec, not the day before in UTC", () => {
    expect(adviceStateText({ status: "APPROVED", paymentDoneAt: "2026-12-09T20:30:00.000Z" })).toBe("Paid on 10 Dec 2026");
    expect(adviceStateText({ status: "APPROVED", paymentDoneAt: "2026-12-10T18:29:59.000Z" })).toBe("Paid on 10 Dec 2026");
    expect(adviceStateText({ status: "APPROVED", paymentDoneAt: "2026-12-10T18:30:00.000Z" })).toBe("Paid on 11 Dec 2026");
  });
});

describe("does Purchase list the vendor for the service", () => {
  it("ignores capitals and lets either word contain the other", () => {
    expect(vendorListsService(["Housekeeping and cleaning", "Pest control"], "housekeeping")).toBe(true);
    expect(vendorListsService(["Security"], "Security guards")).toBe(true);
    expect(vendorListsService(["Printing"], "Security")).toBe(false);
    expect(vendorListsService([], "Security")).toBe(false);
    expect(vendorListsService(["Security"], "  ")).toBe(false);
  });
  it("compares whole words: IT does not list Security, although security contains the letters it (Issue #190)", () => {
    expect(vendorListsService(["IT"], "Security")).toBe(false);
    expect(vendorListsService(["IT support"], "Security")).toBe(false);
    expect(vendorListsService(["Security"], "IT")).toBe(false);
    expect(vendorListsService(["IT", "Security guards"], "Security")).toBe(true);
    expect(vendorListsService(["House keeping"], "Housekeeping")).toBe(false);
    expect(vendorListsService(["Pest control, housekeeping"], "Housekeeping")).toBe(true);
  });
});
