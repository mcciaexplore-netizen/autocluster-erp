import { describe, expect, it } from "vitest";
import { detailsMissingText, missingDetails } from "./details-missing";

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
