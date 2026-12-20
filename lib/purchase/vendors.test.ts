import { describe, expect, it } from "vitest";
import { capList, cleanLine, cleanText, LIMIT } from "./limits";
import { changedFields, cleanServices, cleanVendorInput, emptyVendorInput, GSTIN_PATTERN, listWords, PAN_PATTERN, readyForApproval, VENDOR_STATE_LABEL, VENDOR_STATUSES } from "./vendors";

const base = () => ({ ...emptyVendorInput(), name: "Demo Vendor" });

describe("limits", () => {
  it("cleanText keeps paragraphs, trims, and refuses a text that is too long", () => {
    expect(cleanText("  one\r\n\r\ntwo  \n", 50, "x")).toBe("one\n\ntwo");
    expect(() => cleanText("a".repeat(11), 10, "the note")).toThrow("Please keep the note under 10 characters.");
    expect(() => cleanText("a".repeat(2001), 2000, "the note")).toThrow("under 2,000 characters");
  });
  it("cleanLine squeezes every run of white space to one space", () => {
    expect(cleanLine("  a \n  b\t c ", 20, "x")).toBe("a b c");
    expect(() => cleanLine("abc", 2, "the name")).toThrow(/the name/);
  });
  it("capList keeps the first entries only", () => expect(capList([1, 2, 3], 2)).toEqual([1, 2]));
});

describe("cleanVendorInput", () => {
  it("makes empty text null and keeps what was typed", () => {
    const v = cleanVendorInput({ ...base(), phone: " 90001 01001 ", contactPerson: "" });
    expect(v).toMatchObject({ name: "Demo Vendor", phone: "90001 01001", contactPerson: null, address: null, employees: null, postAuditScore: null });
  });
  it("needs a name of two letters", () => {
    expect(() => cleanVendorInput({ ...base(), name: " " })).toThrow("Please write the vendor's name.");
    expect(() => cleanVendorInput({ ...base(), name: "A" })).toThrow("Please write the vendor's name.");
  });
  it("checks the email, PAN and GSTIN shapes and puts them in capitals", () => {
    expect(() => cleanVendorInput({ ...base(), email: "nobody" })).toThrow(/email/);
    expect(() => cleanVendorInput({ ...base(), pan: "ABCDE12345" })).toThrow(/PAN/);
    expect(() => cleanVendorInput({ ...base(), gstin: "27ABCDE1234F1Z" })).toThrow(/GSTIN/);
    expect(cleanVendorInput({ ...base(), pan: "abcde1234f", gstin: "27abcde1234f1z5" })).toMatchObject({ pan: "ABCDE1234F", gstin: "27ABCDE1234F1Z5" });
    expect(PAN_PATTERN.test("ABCDE1234F")).toBe(true);
    expect(GSTIN_PATTERN.test("27ABCDE1234F1Z5")).toBe(true);
  });
  it("employees are a whole number, the score is a number from 0 to 1000 with two decimals", () => {
    expect(cleanVendorInput({ ...base(), employees: "120", postAuditScore: "87.456" })).toMatchObject({ employees: 120, postAuditScore: "87.46" });
    expect(() => cleanVendorInput({ ...base(), employees: "1.5" })).toThrow(/whole number/);
    expect(() => cleanVendorInput({ ...base(), postAuditScore: "abc" })).toThrow(/score/);
    expect(() => cleanVendorInput({ ...base(), postAuditScore: "1001" })).toThrow(/0 to 1000/);
  });
  it("refuses a date that is not a date, and every text over its limit", () => {
    expect(() => cleanVendorInput({ ...base(), agreementSignedOn: "01/12/2026" })).toThrow(/date/);
    expect(cleanVendorInput({ ...base(), agreementSignedOn: "2026-12-01" }).agreementSignedOn).toBe("2026-12-01");
    expect(() => cleanVendorInput({ ...base(), machineryDetails: "m".repeat(LIMIT.text + 1) })).toThrow(/under 2,000/);
    expect(() => cleanVendorInput({ ...base(), termsOther: "t".repeat(LIMIT.line + 1) })).toThrow(/under 500/);
    expect(() => cleanVendorInput({ ...base(), address: "a".repeat(301) })).toThrow(/under 300/);
  });
});

describe("cleanServices", () => {
  it("drops empty and repeated labels (capital letters ignored) and keeps the item group a label came from", () => {
    expect(cleanServices([{ label: " Welding " }, { label: "welding" }, { label: "" }, { label: "Paint", categoryId: "abc" }])).toEqual([
      { label: "Welding", categoryId: null },
      { label: "Paint", categoryId: "abc" },
    ]);
    expect(cleanServices(null)).toEqual([]);
  });
  it("refuses more than the limit and a label that is too long", () => {
    expect(() => cleanServices(Array.from({ length: LIMIT.services + 1 }, (_, i) => ({ label: `S${i}` })))).toThrow(/up to 40/);
    expect(() => cleanServices([{ label: "x".repeat(LIMIT.label + 1) }])).toThrow(/under 120/);
  });
});

describe("readyForApproval", () => {
  it("needs a name, a service and a way to reach the vendor, in that order", () => {
    expect(readyForApproval({ name: "", services: [1], contact: "x" })).toMatch(/name/);
    expect(readyForApproval({ name: "A", services: [], contact: "x" })).toMatch(/service/);
    expect(readyForApproval({ name: "A", services: [1], contact: null })).toMatch(/phone number or an email/);
    expect(readyForApproval({ name: "A", services: [1], contact: "x" })).toBeNull();
  });
});

describe("History words", () => {
  it("lists what changed in the form's order", () => {
    const after = cleanVendorInput({ ...base(), mobile: "90001 02002", gstin: "27ABCDE1234F1Z5" });
    expect(changedFields({ name: "Demo Vendor", mobile: null, gstin: null }, after)).toEqual(["mobile", "GSTIN"]);
    expect(changedFields({ name: "Demo Vendor", mobile: "90001 02002", gstin: "27ABCDE1234F1Z5" }, after)).toEqual([]);
  });
  it("joins a list in plain words", () => {
    expect(listWords([])).toBe("");
    expect(listWords(["a"])).toBe("a");
    expect(listWords(["a", "b"])).toBe("a and b");
    expect(listWords(["a", "b", "c"])).toBe("a, b and c");
  });
  it("has a word for every status and for a vendor with no registration", () => {
    for (const st of VENDOR_STATUSES) expect(VENDOR_STATE_LABEL[st]).toBeTruthy();
    expect(VENDOR_STATE_LABEL.NONE).toBe("Not registered");
  });
});
