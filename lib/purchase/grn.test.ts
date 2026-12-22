import { describe, expect, it } from "vitest";
import {
  cleanGrnInput,
  emergencyRule,
  emptyGrnInput,
  fullyReceived,
  grnEditable,
  grnValuePaise,
  isGrnStatus,
  isInspectionResult,
  lineValuePaise,
  readyToAccept,
  remainingQty,
  type GrnInput,
  type GrnLineInput,
  type GrnValues,
} from "./grn";

const TODAY = "2030-03-15";
const line = (o: Partial<GrnLineInput> = {}): GrnLineInput => ({ orderLineId: "ol1", itemId: null, description: "Demo bolt", unit: "nos", receivedQty: "10", acceptedQty: "", rejectedQty: "", rate: "12.5", batchNo: "", expiryDate: "", ...o });
const input = (o: Partial<GrnInput> = {}): GrnInput => ({ ...emptyGrnInput(TODAY), orderId: "o1", vendorId: "v1", deptCode: "ENV", lines: [line()], ...o });
const money = (p: number) => `Rs ${p / 100}`;

describe("statuses", () => {
  it("knows the seven statuses, the four inspection results, and that only Draft and Not approved can be changed", () => {
    expect(isGrnStatus("REVERSED")).toBe(true);
    expect(isGrnStatus("OPEN")).toBe(false);
    expect(isInspectionResult("PARTLY")).toBe(true);
    expect(isInspectionResult("MAYBE")).toBe(false);
    expect(grnEditable("DRAFT")).toBe(true);
    expect(grnEditable("REJECTED")).toBe(true);
    for (const s of ["ASKED", "ACCEPTED", "REVERSAL_ASKED", "REVERSED", "CANCELLED"]) expect(grnEditable(s)).toBe(false);
  });
});

describe("cleanGrnInput", () => {
  it("takes accepted as received less rejected when it is not written", () => {
    const v = cleanGrnInput(input({ lines: [line({ receivedQty: "10", rejectedQty: "3" })] }), TODAY);
    expect(v.lines[0]).toMatchObject({ receivedQty: "10", rejectedQty: "3", acceptedQty: "7" });
    expect(cleanGrnInput(input(), TODAY).lines[0]).toMatchObject({ rejectedQty: "0", acceptedQty: "10" });
  });
  it("checks the quantities in plain words, naming the line", () => {
    const bad = (l: Partial<GrnLineInput>, re: RegExp) => expect(() => cleanGrnInput(input({ lines: [line(), line(l)] }), TODAY)).toThrow(re);
    bad({ receivedQty: "0" }, /received on line 2/);
    bad({ receivedQty: "x" }, /quantity received on line 2/);
    bad({ receivedQty: "5", acceptedQty: "4", rejectedQty: "2" }, /On line 2, accepted and rejected together \(6\) are more than .* received \(5\)/);
    bad({ receivedQty: "5", rejectedQty: "7" }, /rejected quantity is more than/);
    bad({ rate: "abc" }, /rate on line 2/);
    bad({ receivedQty: "99999999999" }, /too large/);
  });
  it("drops a line nothing was written on", () => {
    expect(cleanGrnInput(input({ lines: [line(), line({ receivedQty: "", acceptedQty: "", rejectedQty: "" })] }), TODAY).lines).toHaveLength(1);
  });
  it("needs the vendor, the department and the day, and the day cannot be in the future", () => {
    expect(() => cleanGrnInput(input({ vendorId: "" }), TODAY)).toThrow(/choose the vendor/);
    expect(() => cleanGrnInput(input({ deptCode: "" }), TODAY)).toThrow(/choose the department/);
    expect(() => cleanGrnInput(input({ receivedOn: "" }), TODAY)).toThrow(/day the goods were received/);
    expect(() => cleanGrnInput(input({ receivedOn: "2030-03-16" }), TODAY)).toThrow(/cannot be in the future/);
    expect(() => cleanGrnInput(input({ challanDate: "2031-01-01" }), TODAY)).toThrow(/challan date cannot be in the future/);
    expect(() => cleanGrnInput(input({ billDate: "15/03/2030" }), TODAY)).toThrow(/from the calendar/);
    // An expiry date is in the future by nature.
    expect(cleanGrnInput(input({ lines: [line({ expiryDate: "2032-01-01", batchNo: "B1" })] }), TODAY).lines[0].expiryDate).toBe("2032-01-01");
  });
  it("only knows the four inspection results", () => {
    expect(cleanGrnInput(input({ inspectionResult: "" }), TODAY).inspectionResult).toBe("NOT_DONE");
    expect(() => cleanGrnInput(input({ inspectionResult: "MAYBE" }), TODAY)).toThrow(/from the list/);
  });
  it("keeps every typed text within its limit", () => {
    expect(() => cleanGrnInput(input({ challanNo: "c".repeat(61) }), TODAY)).toThrow();
    expect(() => cleanGrnInput(input({ inspectionRemark: "r".repeat(2001) }), TODAY)).toThrow();
    expect(() => cleanGrnInput(input({ note: "n".repeat(2001) }), TODAY)).toThrow();
    expect(() => cleanGrnInput(input({ lines: [line({ description: "d".repeat(301) })] }), TODAY)).toThrow();
    expect(() => cleanGrnInput(input({ lines: Array.from({ length: 201 }, () => line()) }), TODAY)).toThrow(/up to 200 lines/);
  });
});

describe("values", () => {
  it("rounds each line's accepted value to whole paise, before tax", () => {
    expect(lineValuePaise({ acceptedQty: "3", rate: "33.333" })).toBe(10000);
    expect(lineValuePaise({ acceptedQty: "0", rate: "12.5" })).toBe(0);
    expect(grnValuePaise([{ acceptedQty: "10", rate: "12.5" }, { acceptedQty: "5", rate: "2" }])).toBe(13500);
    expect(grnValuePaise([])).toBe(0);
  });
});

describe("readyToAccept", () => {
  const good = (o: Partial<GrnValues> = {}): GrnValues => ({ ...cleanGrnInput(input({ challanNo: "C-1", challanDate: "2030-03-10", inspectionResult: "PASSED" }), TODAY), ...o });
  it("is ready with a challan, an inspection result and every quantity settled", () => {
    expect(readyToAccept(good())).toBeNull();
    // An invoice does as well as a challan.
    expect(readyToAccept(good({ challanNo: null, challanDate: null, billNo: "INV-9", billDate: "2030-03-11" }))).toBeNull();
  });
  it("says what is missing", () => {
    expect(readyToAccept(good({ lines: [] }))).toMatch(/at least one line/);
    expect(readyToAccept(good({ challanNo: null }))).toMatch(/challan number and date, or the invoice/);
    expect(readyToAccept(good({ challanDate: null }))).toMatch(/challan number and date, or the invoice/);
    expect(readyToAccept(good({ inspectionResult: "NOT_DONE" }))).toMatch(/inspection result/);
  });
  it("wants every quantity settled as accepted or rejected", () => {
    const v = good();
    expect(readyToAccept({ ...v, lines: [{ ...v.lines[0], acceptedQty: "6", rejectedQty: "0" }] })).toMatch(/Line 1: write what happened/);
  });
  it("a failed inspection accepts nothing; a remark is needed unless everything passed untouched", () => {
    const v = good();
    expect(readyToAccept({ ...v, inspectionResult: "FAILED" })).toMatch(/failed inspection/);
    const failedAll = { ...v, inspectionResult: "FAILED" as const, lines: [{ ...v.lines[0], acceptedQty: "0", rejectedQty: "10" }] };
    expect(readyToAccept(failedAll)).toMatch(/remark/);
    expect(readyToAccept({ ...failedAll, inspectionRemark: "Cracked." })).toBeNull();
    expect(readyToAccept({ ...v, inspectionResult: "PARTLY" })).toMatch(/remark/);
    expect(readyToAccept({ ...v, lines: [{ ...v.lines[0], acceptedQty: "8", rejectedQty: "2" }] })).toMatch(/remark/);
    expect(readyToAccept({ ...v, inspectionResult: "PARTLY", inspectionRemark: "Two were bent.", lines: [{ ...v.lines[0], acceptedQty: "8", rejectedQty: "2" }] })).toBeNull();
  });
});

describe("emergencyRule", () => {
  it("allows up to and including the limit and refuses above it in plain words", () => {
    expect(emergencyRule(500_000, 500_000, money)).toBeNull();
    expect(emergencyRule(100, 500_000, money)).toBeNull();
    expect(emergencyRule(500_001, 500_000, money)).toMatch(/up to Rs 5000 .*this one is Rs 5000\.01.*purchase request and an order instead/);
  });
});

describe("orders received", () => {
  it("is fully received only when every line has at least what was ordered accepted", () => {
    expect(fullyReceived([{ ordered: "10", accepted: "10" }, { ordered: "5", accepted: "5.000" }])).toBe(true);
    expect(fullyReceived([{ ordered: "10", accepted: "10" }, { ordered: "5", accepted: "4" }])).toBe(false);
    expect(fullyReceived([{ ordered: "10", accepted: "12" }])).toBe(true);
    expect(fullyReceived([])).toBe(false);
  });
  it("what is still to come never goes below zero", () => {
    expect(remainingQty("10", "4")).toBe("6");
    expect(remainingQty("10.000", "10")).toBe("0");
    expect(remainingQty("10", "12")).toBe("0");
    expect(remainingQty("10", "")).toBe("10");
  });
});
