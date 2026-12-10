import { describe, expect, it } from "vitest";
import { checkVendorRows, type VendorImportExisting, type VendorRawRow } from "./vendors";

const existing: VendorImportExisting[] = [
  { id: "v1", companyName: "Acme Traders", gstin: "27AAAPL1234C1ZV" },
  { id: "v2", companyName: "Blue Supplies", gstin: null },
  { id: "v3", companyName: "Twin Co", gstin: null },
  { id: "v4", companyName: "Twin Co", gstin: null },
];
const check = (rows: VendorRawRow[]) => checkVendorRows(rows.map((raw, i) => ({ rowNo: i + 3, raw })), existing);
const problems = (rows: VendorRawRow[]) => check(rows).flatMap((r) => r.problems);

describe("checkVendorRows", () => {
  it("a good new vendor becomes an input (GSTIN upper-cased)", () => {
    const [r] = check([{ companyName: "New  Vendor Pvt Ltd", contactPhone: "9822012345", email: "a@b.org", gstin: "27aaapl1234c1zw", isMsme: "yes", active: "No" }]);
    expect(r.problems).toEqual([]);
    expect(r.action).toBe("add");
    expect(r.input).toEqual({ rowNo: 3, existingId: null, companyName: "New Vendor Pvt Ltd", contactPhone: "9822012345", email: "a@b.org", gstin: "27AAAPL1234C1ZW", isMsme: true, isActive: false });
  });

  it("applies the vendor form's rules to each cell", () => {
    const p = problems([{ companyName: "A", contactPhone: "123", email: "nope", gstin: "BAD", isMsme: "x" }, { contactPerson: "No Name" }]);
    expect(p[0]).toMatch(/phone “123”/);
    expect(p[1]).toMatch(/email “nope”/);
    expect(p[2]).toMatch(/GSTIN “BAD”/);
    expect(p[3]).toMatch(/MSME should be Yes or No/);
    expect(p[4]).toMatch(/Row 4: the company name is missing/);
  });

  it("a vendor already in the master is matched by GSTIN, else by name, and becomes an update", () => {
    expect(check([{ companyName: "Totally Different Name", gstin: "27AAAPL1234C1ZV" }])[0]).toMatchObject({ action: "update", input: { existingId: "v1" } });
    expect(check([{ companyName: "  blue   supplies ", address: "Pune" }])[0]).toMatchObject({ action: "update", input: { existingId: "v2", address: "Pune" } });
  });

  it("the same trade name with a different GSTIN is a different registration: a new vendor", () => {
    expect(check([{ companyName: "Acme Traders", gstin: "29AAAPL1234C1ZX" }])[0]).toMatchObject({ action: "add", input: { existingId: null } });
  });

  it("several vendors with the same name can't be told apart without a GSTIN", () => {
    expect(problems([{ companyName: "Twin Co" }])[0]).toMatch(/2 vendors in the master are called “Twin Co”/);
  });

  it("the same vendor twice in the file is a problem on the second row", () => {
    expect(problems([{ companyName: "Fresh One" }, { companyName: "FRESH  one" }])).toEqual(["Row 4: “FRESH one” is already on row 3. Each vendor should appear once."]);
    expect(problems([{ companyName: "G One", gstin: "27AAAPL1234C1ZW" }, { companyName: "G Two", gstin: "27AAAPL1234C1ZW" }])[0]).toMatch(/already on row 3/);
  });
});
