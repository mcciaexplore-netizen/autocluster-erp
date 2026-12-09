import { describe, expect, it } from "vitest";
import { approveVendorRequestSchema, computeMsmeRequestDeadline, msmeRequestCcList, parseMsmeCc, vendorMsmeEmailSchema, vendorReviewActionSchema } from "./vendor-requests";

describe("vendorReviewActionSchema", () => {
  it("accepts an existing vendor link", () => {
    expect(vendorReviewActionSchema.parse({ action: "link", vendorId: "22222222-2222-4222-8222-222222222222" })).toEqual({
      action: "link",
      vendorId: "22222222-2222-4222-8222-222222222222",
    });
  });

  it("trims a new canonical vendor and treats a blank address as absent", () => {
    expect(vendorReviewActionSchema.parse({ action: "create", companyName: "  Vendor Name  ", address: "   " })).toEqual({
      action: "create",
      companyName: "Vendor Name",
      address: undefined,
    });
  });

  it("requires a canonical name", () => {
    expect(vendorReviewActionSchema.safeParse({ action: "create", companyName: " " }).success).toBe(false);
  });
});

describe("approveVendorRequestSchema", () => {
  it("needs a name and an address; GSTIN is optional", () => {
    expect(approveVendorRequestSchema.safeParse({ companyName: "A", address: "" }).success).toBe(false);
    expect(approveVendorRequestSchema.safeParse({ companyName: "", address: "Pune" }).success).toBe(false);
    expect(approveVendorRequestSchema.parse({ companyName: " A ", address: " Pune ", gstin: " " })).toEqual({ companyName: "A", address: "Pune", gstin: undefined });
  });
});

describe("vendorMsmeEmailSchema", () => {
  it("needs the vendor's and the submitter's names and valid emails", () => {
    const ok = { vendorName: "Acme", vendorEmail: "a@acme.example", submitterName: "Priya", submitterEmail: "p@example.com" };
    expect(vendorMsmeEmailSchema.safeParse(ok).success).toBe(true);
    expect(vendorMsmeEmailSchema.safeParse({ ...ok, vendorEmail: "x" }).success).toBe(false);
    expect(vendorMsmeEmailSchema.safeParse({ ...ok, vendorName: " " }).success).toBe(false);
  });
});

describe("computeMsmeRequestDeadline", () => {
  it("is 7 calendar days after the given date, formatted DD/MM/YYYY", () => {
    expect(computeMsmeRequestDeadline("2026-10-01")).toBe("08/10/2026");
  });

  it("is not hardcoded - varies with the input date", () => {
    expect(computeMsmeRequestDeadline("2026-01-01")).not.toBe(computeMsmeRequestDeadline("2026-06-15"));
  });

  it("crosses a month boundary correctly", () => {
    expect(computeMsmeRequestDeadline("2026-01-28")).toBe("04/02/2026");
  });
});

describe("the organisation's MSME copy list", () => {
  it("reads several addresses, dropping blanks, invalid entries and duplicates", () => {
    expect(parseMsmeCc("a@x.com, b@x.com; A@x.com  c@x.com, nope")).toEqual(["a@x.com", "b@x.com", "c@x.com"]);
    expect(parseMsmeCc("")).toEqual([]);
    expect(parseMsmeCc(null)).toEqual([]);
  });

  it("copies the submitter and the organisation's extras, each once", () => {
    expect(msmeRequestCcList("p@x.com", "boss@x.com, P@x.com")).toEqual(["p@x.com", "boss@x.com"]);
    expect(msmeRequestCcList("p@x.com", "")).toEqual(["p@x.com"]);
  });
});
