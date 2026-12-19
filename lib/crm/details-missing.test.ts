import { describe, expect, it } from "vitest";
import { detailsMissingText, missingContactDetails, missingDetails } from "./details-missing";

describe("details missing (website and imported enquiries)", () => {
  it("a complete enquiry is not marked", () => {
    expect(missingDetails({ phone: "9822012345", email: "a@b.example", depts: ["RPT"] })).toEqual([]);
    expect(detailsMissingText([])).toBe("");
  });
  it("lists what is missing, in plain words", () => {
    expect(missingDetails({ phone: null, email: "a@b.example", depts: ["RPT"] })).toEqual(["mobile number"]);
    expect(missingDetails({ phone: "9822012345", email: null, depts: [] })).toEqual(["email address", "department"]);
    expect(missingDetails({ phone: "", email: "  ", depts: [] })).toEqual(["mobile number", "email address", "department"]);
  });
  it("says it as a sentence", () => {
    expect(detailsMissingText(["email address"])).toBe("Details missing: email address.");
    expect(detailsMissingText(["mobile number", "department"])).toBe("Details missing: mobile number and department.");
    expect(detailsMissingText(["mobile number", "email address", "department"])).toBe("Details missing: mobile number, email address and department.");
  });
});

describe("details missing on a contact person", () => {
  it("a contact with a mobile number and an email is not marked", () => {
    expect(missingContactDetails({ phones: [{ number: "9822012345", kind: "MOBILE" }], emails: [{ email: "a@b.example" }] })).toEqual([]);
  });
  it("says which of the two is missing", () => {
    expect(missingContactDetails({ phones: [{ number: "9822012345", kind: "MOBILE" }], emails: [] })).toEqual(["email address"]);
    expect(missingContactDetails({ phones: [], emails: [{ email: "a@b.example" }] })).toEqual(["mobile number"]);
    expect(missingContactDetails({ phones: [], emails: [] })).toEqual(["mobile number", "email address"]);
  });
  it("a landline alone is not a mobile number", () => {
    expect(missingContactDetails({ phones: [{ number: "02027112233", kind: "LANDLINE" }], emails: [{ email: "a@b.example" }] })).toEqual(["mobile number"]);
  });
});
